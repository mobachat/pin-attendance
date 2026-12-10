import { sendAbsenteeEmail } from "@/lib/mailer";

export async function getBatchRoster(supabase, batchId) {
  if (!batchId) return [];

  // 1. Registered batch_students
  const { data: rosterRows } = await supabase
    .from("batch_students")
    .select("student_email")
    .eq("batch_id", batchId);

  // 2. Also union any student_email that ever checked into a class of this batch
  const { data: batchClasses } = await supabase
    .from("classes")
    .select("id")
    .eq("batch_id", batchId);

  const classIds = (batchClasses || []).map((c) => c.id);
  const emailSet = new Set((rosterRows || []).map((r) => r.student_email));

  if (classIds.length > 0) {
    const { data: pastAtt } = await supabase
      .from("attendance")
      .select("student_email")
      .in("class_id", classIds)
      .not("student_email", "is", null);

    for (const row of pastAtt || []) {
      if (row.student_email) emailSet.add(row.student_email);
    }
  }

  const emails = Array.from(emailSet);
  if (emails.length === 0) return [];

  const { data: students } = await supabase
    .from("students")
    .select("email, full_name")
    .in("email", emails)
    .order("full_name", { ascending: true });

  return students || [];
}

export async function dispatchAbsenteeEmailsForClass(supabase, cls) {
  if (cls.absent_notified_at) {
    return {
      alreadySent: true,
      totalAbsent: 0,
      sent: 0,
      failed: 0,
      errors: [],
    };
  }

  if (!cls.batch_id) {
    await supabase
      .from("classes")
      .update({ absent_notified_at: new Date().toISOString() })
      .eq("id", cls.id);

    return {
      alreadySent: false,
      totalAbsent: 0,
      sent: 0,
      failed: 0,
      errors: [],
    };
  }

  const [{ data: batch }, roster, { data: presentRows }] = await Promise.all([
    supabase.from("batches").select("name").eq("id", cls.batch_id).single(),
    getBatchRoster(supabase, cls.batch_id),
    supabase
      .from("attendance")
      .select("student_email")
      .eq("class_id", cls.id)
      .not("student_email", "is", null),
  ]);

  const presentSet = new Set((presentRows || []).map((r) => r.student_email));
  const absentStudents = roster.filter((s) => !presentSet.has(s.email));

  if (absentStudents.length === 0) {
    await supabase
      .from("classes")
      .update({ absent_notified_at: new Date().toISOString() })
      .eq("id", cls.id);

    return {
      alreadySent: false,
      totalAbsent: 0,
      sent: 0,
      failed: 0,
      errors: [],
    };
  }

  const classDate = new Date(cls.created_at).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  let sent = 0;
  let failed = 0;
  const errors = [];

  for (const student of absentStudents) {
    try {
      await sendAbsenteeEmail(supabase, {
        to: student.email,
        studentName: student.full_name,
        batchName: batch?.name || "",
        className: cls.class_name,
        classDate,
      });
      sent += 1;
    } catch (err) {
      failed += 1;
      errors.push(`${student.email}: ${err.message}`);
      // Stop immediately if no SMTP account is configured at all
      if (err.message.includes("No active email account available")) {
        break;
      }
    }
  }

  // Mark notified only if at least one email went through
  if (sent > 0) {
    await supabase
      .from("classes")
      .update({ absent_notified_at: new Date().toISOString() })
      .eq("id", cls.id);
  }

  return {
    alreadySent: false,
    totalAbsent: absentStudents.length,
    sent,
    failed,
    errors,
  };
}