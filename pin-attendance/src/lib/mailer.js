import nodemailer from "nodemailer";
import { decryptSecret } from "@/lib/crypto";

function getTodayDateString() {
  return new Date().toISOString().slice(0, 10);
}

function buildTransporter(account) {
  const pass = decryptSecret(account.smtp_pass_encrypted);
  return nodemailer.createTransport({
    host: account.smtp_host,
    port: Number(account.smtp_port),
    secure: Boolean(account.smtp_secure),
    auth: {
      user: account.smtp_user,
      pass,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

async function getCandidateAccounts(supabase, requiredPurpose) {
  const { data, error } = await supabase
    .from("email_accounts")
    .select("*")
    .eq("is_active", true)
    .in("purpose", [requiredPurpose, "both"]);

  if (error) {
    throw new Error(`Could not load email accounts: ${error.message}`);
  }

  const today = getTodayDateString();
  const normalized = [];

  for (const acc of data || []) {
    let sentToday = acc.sent_today || 0;
    if (acc.last_reset_date !== today) {
      sentToday = 0;
      await supabase
        .from("email_accounts")
        .update({ sent_today: 0, last_reset_date: today })
        .eq("id", acc.id);
    }

    if (sentToday < (acc.daily_limit || 400)) {
      normalized.push({ ...acc, sent_today: sentToday, last_reset_date: today });
    }
  }

  // Prefer accounts dedicated to the requested purpose first, then 'both',
  // ordered by lowest sent_today for balanced load distribution.
  normalized.sort((a, b) => {
    const aDedicated = a.purpose === requiredPurpose ? 0 : 1;
    const bDedicated = b.purpose === requiredPurpose ? 0 : 1;
    if (aDedicated !== bDedicated) return aDedicated - bDedicated;
    return a.sent_today - b.sent_today;
  });

  return normalized;
}

export async function sendEmailViaPool(
  supabase,
  { purpose, to, subject, text, html }
) {
  const candidates = await getCandidateAccounts(supabase, purpose);

  if (candidates.length === 0) {
    throw new Error(
      `No active email account available for "${purpose}" (or daily limits reached). Configure one in the Admin Dashboard.`
    );
  }

  let lastError = null;

  for (const account of candidates) {
    try {
      const transporter = buildTransporter(account);
      await transporter.sendMail({
        from: `"${account.from_name}" <${account.from_email}>`,
        to,
        subject,
        text,
        html,
      });

      await supabase
        .from("email_accounts")
        .update({
          sent_today: (account.sent_today || 0) + 1,
          last_reset_date: account.last_reset_date,
        })
        .eq("id", account.id);

      return {
        ok: true,
        accountId: account.id,
        accountLabel: account.label,
        fromEmail: account.from_email,
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `All ${purpose} email accounts failed. Last error: ${
      lastError?.message || "Unknown SMTP error"
    }`
  );
}

export async function sendTestEmail(account, testTo) {
  const transporter = buildTransporter(account);
  await transporter.sendMail({
    from: `"${account.from_name}" <${account.from_email}>`,
    to: testTo,
    subject: `[PIN Attendance] SMTP Test — ${account.label}`,
    text: `Your SMTP email account "${account.label}" (${account.from_email}) with purpose "${account.purpose}" is working properly.`,
    html: `<p>Your SMTP email account <strong>${account.label}</strong> (${account.from_email}) tagged for <strong>${account.purpose}</strong> is working properly.</p>`,
  });
}

export async function sendOtpEmail(
  supabase,
  { to, studentName, className, otp }
) {
  const subject = `Your Attendance OTP: ${otp} (${className})`;
  const text = `Hi ${studentName},\n\nYour 6-digit OTP to mark attendance for "${className}" is: ${otp}\n\nThis code expires in 5 minutes. If you did not request this, you can ignore this email.`;
  const html = `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; color: #0f172a;">
      <h2 style="margin-bottom: 8px;">Attendance Verification OTP</h2>
      <p>Hi ${studentName},</p>
      <p>Use the code below to complete your attendance for <strong>${className}</strong>:</p>
      <div style="font-size: 32px; font-weight: bold; letter-spacing: 6px; background: #f1f5f9; padding: 14px 20px; border-radius: 8px; text-align: center; margin: 18px 0;">
        ${otp}
      </div>
      <p style="font-size: 13px; color: #475569;">This code expires in 5 minutes.</p>
    </div>
  `;

  return sendEmailViaPool(supabase, {
    purpose: "otp",
    to,
    subject,
    text,
    html,
  });
}

export async function sendAbsenteeEmail(
  supabase,
  { to, studentName, batchName, className, classDate }
) {
  const subject = `Missed Class Notice: ${className}${
    batchName ? ` (${batchName})` : ""
  }`;
  const text = `Hi ${studentName},\n\nYou were marked absent for "${className}"${
    batchName ? ` in batch "${batchName}"` : ""
  } on ${classDate}.\n\nPlease reach out to your faculty if you need help catching up on what was covered.`;
  const html = `
    <div style="font-family: sans-serif; max-width: 520px; margin: 0 auto; color: #0f172a;">
      <h2 style="margin-bottom: 8px;">Missed Class Notification</h2>
      <p>Hi ${studentName},</p>
      <p>You were marked <strong>absent</strong> for the following session:</p>
      <ul style="background: #f8fafc; padding: 14px 24px; border-radius: 8px; border: 1px solid #e2e8f0;">
        ${batchName ? `<li><strong>Batch:</strong> ${batchName}</li>` : ""}
        <li><strong>Class:</strong> ${className}</li>
        <li><strong>Date:</strong> ${classDate}</li>
      </ul>
      <p style="font-size: 13px; color: #475569;">Please connect with your faculty to stay on track with the batch.</p>
    </div>
  `;

  return sendEmailViaPool(supabase, {
    purpose: "absentee",
    to,
    subject,
    text,
    html,
  });
}