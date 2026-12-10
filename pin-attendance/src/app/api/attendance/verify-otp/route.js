import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { normalizeEmail, verifyOtpHash } from "@/lib/crypto";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const body = await request.json();
    const classId = String(body.classId || "").trim();
    const studentEmail = normalizeEmail(body.studentEmail);
    const otp = String(body.otp || "").trim();

    if (!classId || !studentEmail || !otp) {
      return NextResponse.json(
        { error: "Class ID, email, and 6-digit OTP are required." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const nowIso = new Date().toISOString();

    // 1. Check class is still active/unexpired
    const { data: cls } = await supabase
      .from("classes")
      .select("id, batch_id, class_name, is_active, expires_at")
      .eq("id", classId)
      .single();

    if (
      !cls ||
      !cls.is_active ||
      new Date(cls.expires_at).getTime() <= Date.now()
    ) {
      return NextResponse.json(
        { error: "This class session has expired." },
        { status: 410 }
      );
    }

    // 2. Fetch latest unused OTP for this class + email
    const { data: otpRows } = await supabase
      .from("attendance_otps")
      .select("*")
      .eq("class_id", classId)
      .eq("student_email", studentEmail)
      .is("used_at", null)
      .order("created_at", { ascending: false })
      .limit(1);

    const record = otpRows?.[0];
    if (!record) {
      return NextResponse.json(
        { error: "No pending OTP found. Please request a new code." },
        { status: 404 }
      );
    }

    if (new Date(record.expires_at).getTime() <= Date.now()) {
      return NextResponse.json(
        { error: "OTP has expired. Please request a new code." },
        { status: 410 }
      );
    }

    if (record.attempts >= 5) {
      return NextResponse.json(
        { error: "Too many incorrect attempts. Please request a new OTP." },
        { status: 429 }
      );
    }

    // 3. Validate OTP hash
    const isMatch = verifyOtpHash(classId, studentEmail, otp, record.otp_hash);
    if (!isMatch) {
      const nextAttempts = (record.attempts || 0) + 1;
      await supabase
        .from("attendance_otps")
        .update({ attempts: nextAttempts })
        .eq("id", record.id);

      const remaining = Math.max(0, 5 - nextAttempts);
      return NextResponse.json(
        {
          error: `Incorrect OTP. ${remaining} attempt${
            remaining === 1 ? "" : "s"
          } remaining.`,
        },
        { status: 400 }
      );
    }

    // 4. Mark OTP used
    await supabase
      .from("attendance_otps")
      .update({ used_at: nowIso })
      .eq("id", record.id);

    // 5. Upsert canonical student record (latest name wins)
    const { error: studentErr } = await supabase.from("students").upsert(
      {
        email: studentEmail,
        full_name: record.student_name,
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

    // 6. Link student to batch roster
    if (cls.batch_id) {
      await supabase.from("batch_students").upsert(
        {
          batch_id: cls.batch_id,
          student_email: studentEmail,
        },
        { onConflict: "batch_id,student_email", ignoreDuplicates: true }
      );
    }

    // 7. Insert verified attendance record
    const { error: insertError } = await supabase.from("attendance").insert({
      class_id: cls.id,
      student_name: record.student_name,
      student_email: studentEmail,
      device_token: record.device_token,
      student_lat: record.student_lat,
      student_lng: record.student_lng,
      distance_meters: record.distance_meters,
      otp_verified: true,
      entry_method: "pin",
    });

    if (insertError) {
      if (insertError.code === "23505") {
        return NextResponse.json(
          {
            error:
              "Attendance has already been marked for this email or device.",
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: "Could not save verified attendance." },
        { status: 500 }
      );
    }

    const cookieName = `att_marked_${cls.id.replace(/-/g, "")}`;
    const response = NextResponse.json({
      ok: true,
      className: cls.class_name,
      distanceMeters: record.distance_meters,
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
      { error: "Unexpected server error during OTP verification." },
      { status: 500 }
    );
  }
}