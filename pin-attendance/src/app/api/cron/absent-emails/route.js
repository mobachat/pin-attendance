import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { dispatchAbsenteeEmailsForClass } from "@/lib/absentee";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured on the server." },
      { status: 503 }
    );
  }

  const authHeader = request.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  const { searchParams } = new URL(request.url);
  const querySecret = searchParams.get("secret");

  if (bearer !== secret && querySecret !== secret) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  const nowIso = new Date().toISOString();

  const { data: expiredClasses, error } = await supabase
    .from("classes")
    .select("*")
    .eq("notify_absent", true)
    .is("absent_notified_at", null)
    .lte("expires_at", nowIso)
    .order("expires_at", { ascending: true })
    .limit(10);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const results = [];
  for (const cls of expiredClasses || []) {
    if (cls.is_active) {
      await supabase
        .from("classes")
        .update({ is_active: false })
        .eq("id", cls.id);
    }

    const report = await dispatchAbsenteeEmailsForClass(supabase, cls);
    results.push({
      classId: cls.id,
      className: cls.class_name,
      ...report,
    });
  }

  return NextResponse.json({
    ok: true,
    processed: results.length,
    results,
  });
}