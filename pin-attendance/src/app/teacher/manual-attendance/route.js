import { NextResponse } from "next/server";
import { verifyStaff } from "@/lib/auth-server";
import { getBatchRoster } from "@/lib/absentee";
import { normalizeEmail, isValidEmail } from "@/lib/crypto";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const auth = await verifyStaff(request);
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { searchParams } = new URL(request.url);
  const classId = searchParams.get("classId");

  if (!classId) {
    return NextResponse.json(
      { error: "classId query parameter is required." },
      { status: 400 }
    );
  }

  const { data: cls, error: clsErr } = await auth.supabase
    .from("classes")
    .select("*, batches(id, name)")
    .eq("id", classId)
    .single();

  if (clsErr || !cls) {
    return NextResponse.json({ error: "Class not found." }, { status: 404 });
  }

  if (auth.profile.role !== "admin" && cls.teacher_id !== auth.profile.id) {
    return NextResponse.json(
      { error: "You do not have access to this class." },
      { status: 403 }
    );
  }

  const [roster, { data: attendanceRows }] = await Promise.all([
    cls.batch_id ? getBatchRoster(auth.supabase, cls.batch_id) : Promise.resolve([]),
    auth.supabase
      .from("attendance")
      .select("*")
      .eq("class_id", cls.id)
      .order("marked_at", { ascending: true }),
  ]);

  const attendanceByEmail = new Map();
  const legacyNoEmail = [];

  for (const row of attendanceRows || []) {
    if (row.student_email) {
      attendanceByEmail.set(row.student_email, row);
    } else {
      legacyNoEmail.push(row);
    }
  }

  const present = [];
  const absent = [];
  const seenEmails = new Set();

  for (const student of roster) {
    seenEmails.add(student.email);
    const att = attendanceByEmail.get(student.email);
    if (att) {
      present.push({
        id: att.id,
        email: student.email,
        full_name: student.full_name,
        entry_method: att.entry_method || "pin",
        otp_verified: Boolean(att.otp_verified),
        distance_meters: att.distance_meters,
        marked_at: att.marked_at,
      });
    } else {
      absent.push({
        email: student.email,
        full_name: student.full_name,
      });
    }
  }

  // Include any present student with an email not yet in roster (edge case)
  for (const [email, att] of attendanceByEmail.entries()) {
    if (!seenEmails.has(email)) {
      present.push({
        id: att.id,
        email,
        full_name: att.student_name,
        entry_method: att.entry_method || "pin",
        otp_verified: Boolean(att.otp_verified),
        distance_meters: att.distance_meters,
        marked_at: att.marked_at,
      });
    }
  }

  // Include legacy v1 records that had no email
  for (const row of legacyNoEmail) {
    present.push({
      id: row.id,
      email: null,
      full_name: row.student_name,
      entry_method: row.entry_method || "pin",
      otp_verified: false,
      distance_meters: row.distance_meters,
      marked_at: row.marked_at,
    });
  }

  present.sort((a, b) => new Date(a.marked_at) - new Date(b.marked_at));
  absent.sort((a, b) => a.full_name.localeCompare(b.full_name));

  return NextResponse.json({
    class: cls,
    present,
    absent,
    totalRoster: present.length + absent.length,
  });
}

export async function POST(request) {
  const auth = await verifyStaff(request);
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = await request.json();
    const mode = body.mode; // 'mark_present' | 'mark_absent' | 'add_student'
    const classId = body.classId || null;
    const batchIdInput = body.batchId || null;
    const studentEmail = normalizeEmail(body.studentEmail);
    const studentName = String(body.studentName || "").trim();

    if (!isValidEmail(studentEmail)) {
      return NextResponse.json(
        { error: "A valid student email is required." },
        { status: 400 }
      );
    }

    let cls = null;
    let resolvedBatchId = batchIdInput;

    if (classId) {
      const { data } = await auth.supabase
        .from("classes")
        .select("id, batch_id, teacher_id")
        .eq("id", classId)
        .single();

      if (!data) {
        return NextResponse.json({ error: "Class not found." }, { status: 404 });
      }
      if (auth.profile.role !== "admin" && data.teacher_id !== auth.profile.id) {
        return NextResponse.json(
          { error: "Not authorized for this class." },
          { status: 403 }
        );
      }
      cls = data;
      resolvedBatchId = data.batch_id || resolvedBatchId;
    } else if (resolvedBatchId) {
      const { data: batch } = await auth.supabase
        .from("batches")
        .select("id, teacher_id")
        .eq("id", resolvedBatchId)
        .single();

      if (!batch) {
        return NextResponse.json({ error: "Batch not found." }, { status: 404 });
      }
      if (auth.profile.role !== "admin" && batch.teacher_id !== auth.profile.id) {
        return NextResponse.json(
          { error: "Not authorized for this batch." },
          { status: 403 }
        );
      }
    } else {
      return NextResponse.json(
        { error: "Either classId or batchId is required." },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();

    if (mode === "mark_absent") {
      if (!cls) {
        return NextResponse.json(
          { error: "classId is required to mark absent." },
          { status: 400 }
        );
      }

      // Ensure student stays in batch roster before deleting class attendance
      if (resolvedBatchId) {
        await auth.supabase.from("batch_students").upsert(
          { batch_id: resolvedBatchId, student_email: studentEmail },
          { onConflict: "batch_id,student_email", ignoreDuplicates: true }
        );
      }

      const { error: delErr } = await auth.supabase
        .from("attendance")
        .delete()
        .eq("class_id", cls.id)
        .eq("student_email", studentEmail);

      if (delErr) {
        return NextResponse.json({ error: delErr.message }, { status: 500 });
      }

      return NextResponse.json({ ok: true, status: "absent" });
    }

    if (mode === "mark_present" || mode === "add_student") {
      // Resolve student name: update to latest if provided, else read existing
      let finalName = studentName;
      if (!finalName) {
        const { data: existingStudent } = await auth.supabase
          .from("students")
          .select("full_name")
          .eq("email", studentEmail)
          .single();
        finalName = existingStudent?.full_name || "";
      }

      if (!finalName) {
        return NextResponse.json(
          { error: "Student full name is required for a new student." },
          { status: 400 }
        );
      }

      const { error: upsertStudentErr } = await auth.supabase
        .from("students")
        .upsert(
          {
            email: studentEmail,
            full_name: finalName,
            updated_at: nowIso,
          },
          { onConflict: "email" }
        );

      if (upsertStudentErr) {
        return NextResponse.json(
          { error: upsertStudentErr.message },
          { status: 500 }
        );
      }

      if (resolvedBatchId) {
        await auth.supabase.from("batch_students").upsert(
          { batch_id: resolvedBatchId, student_email: studentEmail },
          { onConflict: "batch_id,student_email", ignoreDuplicates: true }
        );
      }

      const shouldMarkPresent =
        mode === "mark_present" ||
        (mode === "add_student" && Boolean(body.markPresent) && Boolean(cls));

      if (shouldMarkPresent && cls) {
        const { data: existing } = await auth.supabase
          .from("attendance")
          .select("id")
          .eq("class_id", cls.id)
          .eq("student_email", studentEmail)
          .limit(1);

        if (!existing || existing.length === 0) {
          const { error: insertErr } = await auth.supabase
            .from("attendance")
            .insert({
              class_id: cls.id,
              student_name: finalName,
              student_email: studentEmail,
              device_token: null,
              student_lat: null,
              student_lng: null,
              distance_meters: null,
              otp_verified: false,
              entry_method: "manual",
              marked_by: auth.profile.id,
            });

          if (insertErr && insertErr.code !== "23505") {
            return NextResponse.json(
              { error: insertErr.message },
              { status: 500 }
            );
          }
        }

        return NextResponse.json({ ok: true, status: "present" });
      }

      return NextResponse.json({ ok: true, status: "added_absent" });
    }

    return NextResponse.json({ error: "Invalid mode." }, { status: 400 });
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 }
    );
  }
}