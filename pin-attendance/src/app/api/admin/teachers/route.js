import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

async function verifyAdmin(request) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

  if (!token) {
    return { error: "Missing authorization token.", status: 401 };
  }

  const supabase = getSupabaseAdmin();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser(token);

  if (userError || !user) {
    return { error: "Invalid session.", status: 401 };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!profile || profile.role !== "admin") {
    return { error: "Admin access required.", status: 403 };
  }

  return { supabase, adminId: user.id };
}

export async function GET(request) {
  const auth = await verifyAdmin(request);
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { data, error } = await auth.supabase
    .from("profiles")
    .select("id, full_name, email, role, created_at")
    .eq("role", "teacher")
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ teachers: data || [] });
}

export async function POST(request) {
  const auth = await verifyAdmin(request);
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = await request.json();
    const fullName = String(body.fullName || "").trim();
    const email = String(body.email || "")
      .trim()
      .toLowerCase();
    const password = String(body.password || "");

    if (!fullName || !email || password.length < 6) {
      return NextResponse.json(
        { error: "Full name, valid email, and password (min 6 chars) are required." },
        { status: 400 }
      );
    }

    const { data: created, error: createError } =
      await auth.supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });

    if (createError) {
      return NextResponse.json(
        { error: createError.message },
        { status: 400 }
      );
    }

    const { data: profile, error: profileError } = await auth.supabase
      .from("profiles")
      .insert({
        id: created.user.id,
        email,
        full_name: fullName,
        role: "teacher",
      })
      .select()
      .single();

    if (profileError) {
      await auth.supabase.auth.admin.deleteUser(created.user.id);
      return NextResponse.json(
        { error: profileError.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ teacher: profile }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 }
    );
  }
}

export async function DELETE(request) {
  const auth = await verifyAdmin(request);
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { searchParams } = new URL(request.url);
  const teacherId = searchParams.get("id");

  if (!teacherId) {
    return NextResponse.json(
      { error: "Teacher ID is required." },
      { status: 400 }
    );
  }

  if (teacherId === auth.adminId) {
    return NextResponse.json(
      { error: "You cannot delete your own admin account." },
      { status: 400 }
    );
  }

  const { data: target } = await auth.supabase
    .from("profiles")
    .select("role")
    .eq("id", teacherId)
    .single();

  if (!target || target.role !== "teacher") {
    return NextResponse.json(
      { error: "Teacher account not found." },
      { status: 404 }
    );
  }

  const { error } = await auth.supabase.auth.admin.deleteUser(teacherId);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}