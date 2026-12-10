import { NextResponse } from "next/server";
import { verifyStaff } from "@/lib/auth-server";
import { encryptSecret, isValidEmail, normalizeEmail } from "@/lib/crypto";
import { sendTestEmail } from "@/lib/mailer";

export const dynamic = "force-dynamic";

const SAFE_COLUMNS =
  "id, label, purpose, from_name, from_email, smtp_host, smtp_port, smtp_secure, smtp_user, daily_limit, sent_today, last_reset_date, is_active, created_at";

const VALID_PURPOSES = ["otp", "absentee", "both"];

export async function GET(request) {
  const auth = await verifyStaff(request, { adminOnly: true });
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { data, error } = await auth.supabase
    .from("email_accounts")
    .select(SAFE_COLUMNS)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ accounts: data || [] });
}

export async function POST(request) {
  const auth = await verifyStaff(request, { adminOnly: true });
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = await request.json();

    // Test email action
    if (body.action === "test") {
      const accountId = body.accountId;
      const testTo = normalizeEmail(body.testTo || auth.profile.email);

      if (!accountId || !isValidEmail(testTo)) {
        return NextResponse.json(
          { error: "Account ID and a valid recipient email are required." },
          { status: 400 }
        );
      }

      const { data: account, error: fetchErr } = await auth.supabase
        .from("email_accounts")
        .select("*")
        .eq("id", accountId)
        .single();

      if (fetchErr || !account) {
        return NextResponse.json(
          { error: "Email account not found." },
          { status: 404 }
        );
      }

      try {
        await sendTestEmail(account, testTo);
        return NextResponse.json({
          ok: true,
          message: `Test email sent to ${testTo}.`,
        });
      } catch (mailErr) {
        return NextResponse.json(
          { error: `SMTP test failed: ${mailErr.message}` },
          { status: 502 }
        );
      }
    }

    // Create new SMTP email account
    const label = String(body.label || "").trim();
    const purpose = VALID_PURPOSES.includes(body.purpose)
      ? body.purpose
      : "both";
    const fromName = String(body.fromName || "").trim() || "PIN Attendance";
    const fromEmail = normalizeEmail(body.fromEmail);
    const smtpHost = String(body.smtpHost || "").trim();
    const smtpPort = Number(body.smtpPort || 587);
    const smtpSecure =
      typeof body.smtpSecure === "boolean"
        ? body.smtpSecure
        : smtpPort === 465;
    const smtpUser = String(body.smtpUser || "").trim();
    const smtpPass = String(body.smtpPass || "");
    const dailyLimit = Math.max(1, Number(body.dailyLimit || 400));

    if (
      !label ||
      !isValidEmail(fromEmail) ||
      !smtpHost ||
      !smtpUser ||
      !smtpPass ||
      Number.isNaN(smtpPort)
    ) {
      return NextResponse.json(
        { error: "All SMTP fields (label, email, host, port, user, password) are required." },
        { status: 400 }
      );
    }

    const encrypted = encryptSecret(smtpPass);

    const { data, error } = await auth.supabase
      .from("email_accounts")
      .insert({
        label,
        purpose,
        from_name: fromName,
        from_email: fromEmail,
        smtp_host: smtpHost,
        smtp_port: smtpPort,
        smtp_secure: smtpSecure,
        smtp_user: smtpUser,
        smtp_pass_encrypted: encrypted,
        daily_limit: dailyLimit,
        is_active: true,
      })
      .select(SAFE_COLUMNS)
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ account: data }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err.message || "Invalid request payload." },
      { status: 400 }
    );
  }
}

export async function PATCH(request) {
  const auth = await verifyStaff(request, { adminOnly: true });
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = await request.json();
    const id = body.id;
    if (!id) {
      return NextResponse.json(
        { error: "Account id is required." },
        { status: 400 }
      );
    }

    const updates = {};
    if (typeof body.is_active === "boolean") updates.is_active = body.is_active;
    if (VALID_PURPOSES.includes(body.purpose)) updates.purpose = body.purpose;
    if (body.daily_limit !== undefined) {
      updates.daily_limit = Math.max(1, Number(body.daily_limit));
    }
    if (body.label) updates.label = String(body.label).trim();
    if (body.smtpPass) updates.smtp_pass_encrypted = encryptSecret(body.smtpPass);

    const { data, error } = await auth.supabase
      .from("email_accounts")
      .update(updates)
      .eq("id", id)
      .select(SAFE_COLUMNS)
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ account: data });
  } catch {
    return NextResponse.json(
      { error: "Invalid update payload." },
      { status: 400 }
    );
  }
}

export async function DELETE(request) {
  const auth = await verifyStaff(request, { adminOnly: true });
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) {
    return NextResponse.json(
      { error: "Account id is required." },
      { status: 400 }
    );
  }

  const { error } = await auth.supabase
    .from("email_accounts")
    .delete()
    .eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}