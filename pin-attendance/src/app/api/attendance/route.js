import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getDistanceMeters } from "@/lib/geo";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const body = await request.json();
    const studentName = String(body.studentName || "").trim();
    const pin = String(body.pin || "").trim();
    const deviceToken = String(body.deviceToken || "").trim();
    const lat = Number(body.lat);
    const lng = Number(body.lng);

    if (!studentName || !pin || !deviceToken) {
      return NextResponse.json(
        { error: "Name, PIN, and device verification are required." },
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

    // 1. Find active, unexpired class matching the PIN
    const { data: activeClasses, error: classError } = await supabase
      .from("classes")
      .select("id, class_name, lat, lng, radius_meters, expires_at")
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

    // 2. Anti-proxy cookie check (blocks clearing localStorage to resubmit)
    const cookieName = `att_marked_${cls.id.replace(/-/g, "")}`;
    if (request.cookies.get(cookieName)?.value === "1") {
      return NextResponse.json(
        { error: "Attendance has already been submitted from this device." },
        { status: 409 }
      );
    }

    // 3. Server-side Haversine geofence verification (default 100 meters)
    const distanceMeters = getDistanceMeters(cls.lat, cls.lng, lat, lng);
    const maxRadius = cls.radius_meters || 100;

    if (distanceMeters > maxRadius) {
      return NextResponse.json(
        {
          error: `You are ${distanceMeters}m away from the class location. You must be within ${maxRadius}m to mark attendance.`,
        },
        { status: 403 }
      );
    }

    // 4. Insert attendance record (unique constraint blocks duplicate device_token)
    const { error: insertError } = await supabase.from("attendance").insert({
      class_id: cls.id,
      student_name: studentName,
      device_token: deviceToken,
      student_lat: lat,
      student_lng: lng,
      distance_meters: distanceMeters,
    });

    if (insertError) {
      if (insertError.code === "23505") {
        return NextResponse.json(
          { error: "Attendance has already been submitted from this device." },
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
      className: cls.class_name,
      distanceMeters,
    });

    response.cookies.set(cookieName, "1", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24, // 24 hours
    });

    return response;
  } catch {
    return NextResponse.json(
      { error: "Unexpected server error." },
      { status: 500 }
    );
  }
}