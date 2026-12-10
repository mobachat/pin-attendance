import { NextResponse } from "next/server";
import { verifyStaff } from "@/lib/auth-server";
import { normalizeEmail } from "@/lib/crypto";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const auth = await verifyStaff(request);
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { searchParams } = new URL(request.url);
  const emailParam = searchParams.get("email");
  const queryParam = searchParams.get("q");

  // Search mode: find students across institute by name or email
  if (queryParam !== null && !emailParam) {
    const q = queryParam.trim();
    let req = auth.supabase
      .from("students")
      .select("email, full_name, updated_at")
      .order("full_name", { ascending: true })
      .limit(30);

    if (q) {
      req = req.or(`full_name.ilike.%${q}%,email.ilike.%${q}%`);
    }

    const { data, error } = await req;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ students: data || [] });
  }

  if (!emailParam) {
    return NextResponse.json(
      { error: "Provide either email or q parameter." },
      { status: 400 }
    );
  }

  const email = normalizeEmail(emailParam);

  // 1. Fetch canonical student profile
  const { data: student, error: studentErr } = await auth.supabase
    .from("students")
    .select("email, full_name, created_at, updated_at")
    .eq("email", email)
    .single();

  if (studentErr || !student) {
    return NextResponse.json({ error: "Student not found." }, { status: 404 });
  }

  // 2. Fetch all batches student belongs to (via batch_students + any attendance)
  const [{ data: enrollments }, { data: attendedRows }] = await Promise.all([
    auth.supabase
      .from("batch_students")
      .select("batch_id")
      .eq("student_email", email),
    auth.supabase
      .from("attendance")
      .select(
        "id, class_id, entry_method, otp_verified, distance_meters, marked_at, classes(id, batch_id, class_name, created_at, teacher_id, profiles(full_name))"
      )
      .eq("student_email", email),
  ]);

  const batchIdSet = new Set((enrollments || []).map((e) => e.batch_id));
  const attendanceByClassId = new Map();
  const unbatchedHistory = [];

  for (const row of attendedRows || []) {
    attendanceByClassId.set(row.class_id, row);
    if (row.classes?.batch_id) {
      batchIdSet.add(row.classes.batch_id);
    } else if (row.classes) {
      unbatchedHistory.push({
        class_id: row.class_id,
        class_name: row.classes.class_name,
        batch_id: null,
        batch_name: "Standalone (No Batch)",
        teacher_name: row.classes.profiles?.full_name || "Unknown",
        class_date: row.classes.created_at,
        status: "present",
        entry_method: row.entry_method || "pin",
        otp_verified: Boolean(row.otp_verified),
        distance_meters: row.distance_meters,
        marked_at: row.marked_at,
      });
    }
  }

  const batchIds = Array.from(batchIdSet);
  let batches = [];
  let history = [...unbatchedHistory];

  if (batchIds.length > 0) {
    const [{ data: batchRows }, { data: batchClasses }] = await Promise.all([
      auth.supabase
        .from("batches")
        .select("id, name, teacher_id, profiles(full_name)")
        .in("id", batchIds)
        .order("name", { ascending: true }),
      auth.supabase
        .from("classes")
        .select("id, batch_id, class_name, created_at, teacher_id, profiles(full_name)")
        .in("batch_id", batchIds)
        .order("created_at", { ascending: false }),
    ]);

    const batchMap = new Map();
    for (const b of batchRows || []) {
      batchMap.set(b.id, {
        id: b.id,
        name: b.name,
        teacher_name: b.profiles?.full_name || "Unknown",
        total_classes: 0,
        present_count: 0,
        absent_count: 0,
      });
    }

    for (const cls of batchClasses || []) {
      const bInfo = batchMap.get(cls.batch_id);
      const att = attendanceByClassId.get(cls.id);
      const isPresent = Boolean(att);

      if (bInfo) {
        bInfo.total_classes += 1;
        if (isPresent) bInfo.present_count += 1;
        else bInfo.absent_count += 1;
      }

      history.push({
        class_id: cls.id,
        class_name: cls.class_name,
        batch_id: cls.batch_id,
        batch_name: bInfo?.name || "Unknown Batch",
        teacher_name: cls.profiles?.full_name || bInfo?.teacher_name || "Unknown",
        class_date: cls.created_at,
        status: isPresent ? "present" : "absent",
        entry_method: att?.entry_method || null,
        otp_verified: Boolean(att?.otp_verified),
        distance_meters: att?.distance_meters ?? null,
        marked_at: att?.marked_at || null,
      });
    }

    batches = Array.from(batchMap.values());
  }

  history.sort((a, b) => new Date(b.class_date) - new Date(a.class_date));

  const totalPresent = history.filter((h) => h.status === "present").length;
  const totalAbsent = history.filter((h) => h.status === "absent").length;

  return NextResponse.json({
    student,
    batches,
    summary: {
      totalClasses: history.length,
      totalPresent,
      totalAbsent,
      attendanceRate:
        history.length > 0
          ? Math.round((totalPresent / history.length) * 100)
          : 0,
    },
    history,
  });
}