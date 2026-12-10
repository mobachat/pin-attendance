import { NextResponse } from "next/server";
import { verifyStaff } from "@/lib/auth-server";
import { dispatchAbsenteeEmailsForClass } from "@/lib/absentee";

export const dynamic = "force-dynamic";

export async function POST(request, { params }) {
  const auth = await verifyStaff(request);
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const classId = params?.id;
  if (!classId) {
    return NextResponse.json({ error: "Class ID is required." }, { status: 400 });
  }

  let action = "end";
  try {
    const body = await request.json();
    if (body?.action === "send-absent-emails") {
      action = "send-absent-emails";
    }
  } catch {
    // Empty body defaults to action = 'end'
  }

  const { data: cls, error: fetchError } = await auth.supabase
    .from("classes")
    .select("*")
    .eq("id", classId)
    .single();

  if (fetchError || !cls) {
    return NextResponse.json({ error: "Class not found." }, { status: 404 });
  }

  if (auth.profile.role !== "admin" && cls.teacher_id !== auth.profile.id) {
    return NextResponse.json(
      { error: "You do not have permission to manage this class." },
      { status: 403 }
    );
  }

  const nowIso = new Date().toISOString();

  if (action === "end") {
    const { error: updateError } = await auth.supabase
      .from("classes")
      .update({ is_active: false, expires_at: nowIso })
      .eq("id", classId);

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }
    cls.is_active = false;
    cls.expires_at = nowIso;
  }

  let emailReport = null;
  if (cls.notify_absent || action === "send-absent-emails") {
    emailReport = await dispatchAbsenteeEmailsForClass(auth.supabase, cls);
  }

  return NextResponse.json({
    ok: true,
    classId: cls.id,
    emailReport,
  });
}