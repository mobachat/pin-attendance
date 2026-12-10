import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getDistanceMeters } from "@/lib/geo";
import {
  normalizeEmail,
  isValidEmail,
  generateOtp,
  hashOtp,
} from "@/lib/crypto";
import { sendOtpEmail } from "@/lib/mailer";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const body = await request.json();
    const studentName = String(body.studentName || "").trim();
    const studentEmail = normalizeEmail(body.studentEmail);
    const pin = String(body.pin || "").trim();
    const deviceToken = String(body.deviceToken || "").trim();
    const lat = Number(body.lat);
    const lng = Number(body.lng);

    if (!studentName || !studentEmail || !pin || !deviceToken) {
      return NextResponse.json(
        { error: "Full name, email, PIN, and device token are required." },
        { status: 400 }
      );
    }

    if (!isValidEmail(studentEmail)) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    if (
      Number.isNaN(lat) ||
      Number.isNaN(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return NextResponse.json(
        { error: "Invalid GPS coordinates received." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const nowIso = new Date().toISOString();

    // 1. Find active, unexpired class matching PIN
    const { data: activeClasses, error: classError } = await supabase
      .from("classes")
      .select(
        "id, batch_id, class_name, lat, lng, radius_meters, otp_required, expires_at"
      )
      .eq("pin", pin)
      .eq("is_active", true)
      .gt("expires_at", nowIso)
      .order("created_at", { ascending: false })
      .limit(1);

    if (classError) {
      return NextResponse.json(
        { error: "Database error while checking PIN." },
        { status: 500 }
      );
    }

    const cls = activeClasses?.[0];
    if (!cls) {
      return NextResponse.json(
        { error: "Invalid or expired class PIN." },
        { status: 404 }
      );
    }

    // 2. Anti-proxy cookie check
    const cookieName = `att_marked_${cls.id.replace(/-/g, "")}`;
    if (request.cookies.get(cookieName)?.value === "1") {
      return NextResponse.json(
        { error: "Attendance has already been submitted from this device." },
        { status: 409 }
      );
    }

    // 3. Server-side geofence check (uses teacher's calibrated radius, default 20m)
    const distanceMeters = getDistanceMeters(cls.lat, cls.lng, lat, lng);
    const maxRadius = cls.radius_meters || 20;

    if (distanceMeters > maxRadius) {
      return NextResponse.json(
        {
          error: `You are ${distanceMeters}m away from the class location. You must be within ${maxRadius}m to mark attendance.`,
        },
        { status: 403 }
      );
    }

    // 4. Verify neither this email nor this device has already checked in
    const { data: existingRows } = await supabase
      .from("attendance")
      .select("id, student_email, device_token")
      .eq("class_id", cls.id)
      .or(`student_email.eq.${studentEmail},device_token.eq.${deviceToken}`)
      .limit(1);

    if (existingRows && existingRows.length > 0) {
      const dup = existingRows[0];
      const msg =
        dup.student_email === studentEmail
          ? "Attendance has already been marked for this email in this class."
          : "Attendance has already been submitted from this device.";
      return NextResponse.json({ error: msg }, { status: 409 });
    }

    // 5A. If class requires OTP, generate + email OTP instead of marking immediately
    if (cls.otp_required) {
      // Basic 30-second cooldown to prevent rapid OTP spam
      const thirtySecondsAgo = new Date(Date.now() - 30 * 1000).toISOString();
      const { data: recentOtps } = await supabase
        .from("attendance_otps")
        .select("id, created_at")
        .eq("class_id", cls.id)
        .eq("student_email", studentEmail)
        .is("used_at", null)
        .gt("created_at", thirtySecondsAgo)
        .limit(1);

      if (recentOtps && recentOtps.length > 0) {
        return NextResponse.json(
          {
            error:
              "An OTP was just sent to your email. Please wait 30 seconds before requesting another.",
          },
          { status: 429 }
        );
      }

      const otp = generateOtp();
      const otpHash = hashOtp(cls.id, studentEmail, otp);
      const otpExpiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

      const { error: otpInsertErr } = await supabase
        .from("attendance_otps")
        .insert({
          class_id: cls.id,
          student_email: studentEmail,
          student_name: studentName,
          device_token: deviceToken,
          student_lat: lat,
          student_lng: lng,
          distance_meters: distanceMeters,
          otp_hash: otpHash,
          expires_at: otpExpiresAt,
        });

      if (otpInsertErr) {
        return NextResponse.json(
          { error: "Could not initiate OTP verification. Please try again." },
          { status: 500 }
        );
      }

      try {
        await sendOtpEmail(supabase, {
          to: studentEmail,
          studentName,
          className: cls.class_name,
          otp,
        });
      } catch (mailErr) {
        return NextResponse.json(
          { error: `Could not send OTP email: ${mailErr.message}` },
          { status: 502 }
        );
      }

      return NextResponse.json({
        ok: true,
        requiresOtp: true,
        classId: cls.id,
        className: cls.class_name,
        studentEmail,
        distanceMeters,
      });
    }

    // 5B. Direct check-in (OTP not required)
    // Upsert canonical student record (always updates to latest name)
    const { error: studentErr } = await supabase.from("students").upsert(
      {
        email: studentEmail,
        full_name: studentName,
        updated_at: nowIso,
      },
      { onConflict: "email" }
    );

    if (studentErr) {
      return NextResponse.json(
        { error: "Could not save student profile." },
        { status: 500 }
      );
    }

    // Link student to batch roster if class belongs to a batch
    if (cls.batch_id) {
      await supabase.from("batch_students").upsert(
        {
          batch_id: cls.batch_id,
          student_email: studentEmail,
        },
        { onConflict: "batch_id,student_email", ignoreDuplicates: true }
      );
    }

    // Insert attendance record
    const { error: insertError } = await supabase.from("attendance").insert({
      class_id: cls.id,
      student_name: studentName,
      student_email: studentEmail,
      device_token: deviceToken,
      student_lat: lat,
      student_lng: lng,
      distance_meters: distanceMeters,
      otp_verified: false,
      entry_method: "pin",
    });

    if (insertError) {
      if (insertError.code === "23505") {
        return NextResponse.json(
          {
            error:
              "Attendance has already been submitted for this email or device.",
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: "Could not save attendance. Please try again." },
        { status: 500 }
      );
    }

    const response = NextResponse.json({
      ok: true,
      requiresOtp: false,
      className: cls.class_name,
      distanceMeters,
    });

    response.cookies.set(cookieName, "1", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24,
    });

    return response;
  } catch {
    return NextResponse.json(
      { error: "Unexpected server error." },
      { status: 500 }
    );
  }
}