import { getSupabaseAdmin } from "@/lib/supabase";

export async function verifyStaff(request, { adminOnly = false } = {}) {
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
    return { error: "Invalid or expired session.", status: 401 };
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, email, full_name, role")
    .eq("id", user.id)
    .single();

  if (profileError || !profile) {
    return { error: "Account profile not found.", status: 403 };
  }

  if (adminOnly && profile.role !== "admin") {
    return { error: "Admin access required.", status: 403 };
  }

  if (!adminOnly && profile.role !== "teacher" && profile.role !== "admin") {
    return { error: "Staff access required.", status: 403 };
  }

  return { supabase, user, profile };
}