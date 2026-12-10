"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";
import { downloadCsv } from "@/lib/geo";

const SMTP_PRESETS = {
  gmail: { host: "smtp.gmail.com", port: "587", secure: false, limit: "400" },
  zoho: { host: "smtp.zoho.in", port: "465", secure: true, limit: "400" },
  outlook: { host: "smtp.office365.com", port: "587", secure: false, limit: "300" },
  custom: { host: "", port: "587", secure: false, limit: "400" },
};

export default function AdminDashboard() {
  const router = useRouter();
  const [profile, setProfile] = useState(null);
  const [teachers, setTeachers] = useState([]);
  const [classes, setClasses] = useState([]);
  const [emailAccounts, setEmailAccounts] = useState([]);
  const [loadingPage, setLoadingPage] = useState(true);

  // Add Teacher form
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [creatingTeacher, setCreatingTeacher] = useState(false);
  const [teacherMessage, setTeacherMessage] = useState(null);

  // Add SMTP Email Account form
  const [smtpPreset, setSmtpPreset] = useState("gmail");
  const [accLabel, setAccLabel] = useState("");
  const [accPurpose, setAccPurpose] = useState("both");
  const [accFromName, setAccFromName] = useState("PIN Attendance");
  const [accFromEmail, setAccFromEmail] = useState("");
  const [accHost, setAccHost] = useState(SMTP_PRESETS.gmail.host);
  const [accPort, setAccPort] = useState(SMTP_PRESETS.gmail.port);
  const [accSecure, setAccSecure] = useState(SMTP_PRESETS.gmail.secure);
  const [accUser, setAccUser] = useState("");
  const [accPass, setAccPass] = useState("");
  const [accLimit, setAccLimit] = useState(SMTP_PRESETS.gmail.limit);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [emailNotice, setEmailNotice] = useState(null);
  const [testingAccountId, setTestingAccountId] = useState(null);

  // Class action status
  const [classBanner, setClassBanner] = useState(null);
  const [busyClassId, setBusyClassId] = useState(null);

  const getAuthHeaders = useCallback(async () => {
    const supabase = getSupabaseClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) throw new Error("Session expired.");
    return { Authorization: `Bearer ${session.access_token}` };
  }, []);

  const loadData = useCallback(async () => {
    const supabase = getSupabaseClient();
    const headers = await getAuthHeaders();

    const [teachersRes, accountsRes, classesRes] = await Promise.all([
      fetch("/api/admin/teachers", { headers }).then((r) => r.json()),
      fetch("/api/admin/email-accounts", { headers }).then((r) => r.json()),
      supabase
        .from("classes")
        .select("*, profiles(full_name, email), batches(id, name), attendance(count)")
        .order("created_at", { ascending: false }),
    ]);

    if (teachersRes?.teachers) setTeachers(teachersRes.teachers);
    if (accountsRes?.accounts) setEmailAccounts(accountsRes.accounts);
    if (!classesRes.error && classesRes.data) setClasses(classesRes.data);
  }, [getAuthHeaders]);

  useEffect(() => {
    const init = async () => {
      try {
        const supabase = getSupabaseClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!session) {
          router.replace("/login");
          return;
        }

        const { data: prof } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", session.user.id)
          .single();

        if (!prof || prof.role !== "admin") {
          router.replace("/teacher");
          return;
        }

        setProfile(prof);
        await loadData();
      } finally {
        setLoadingPage(false);
      }
    };

    init();
  }, [router, loadData]);

  // Teachers CRUD
  const handleCreateTeacher = async (e) => {
    e.preventDefault();
    setTeacherMessage(null);
    setCreatingTeacher(true);

    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/admin/teachers", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim(),
          password,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setTeacherMessage({
          type: "error",
          text: data.error || "Failed to create teacher.",
        });
      } else {
        setFullName("");
        setEmail("");
        setPassword("");
        setTeacherMessage({
          type: "success",
          text: `Teacher account created for ${data.teacher.email}.`,
        });
        await loadData();
      }
    } catch {
      setTeacherMessage({ type: "error", text: "Network error." });
    } finally {
      setCreatingTeacher(false);
    }
  };

  const handleDeleteTeacher = async (teacherId, teacherName) => {
    if (
      !window.confirm(
        `Delete teacher "${teacherName}"? This will also delete their batches, classes, and attendance records.`
      )
    ) {
      return;
    }

    const headers = await getAuthHeaders();
    const res = await fetch(`/api/admin/teachers?id=${teacherId}`, {
      method: "DELETE",
      headers,
    });

    if (res.ok) {
      await loadData();
    }
  };

  // Email Accounts CRUD
  const applyPreset = (presetKey) => {
    setSmtpPreset(presetKey);
    const p = SMTP_PRESETS[presetKey];
    if (p) {
      setAccHost(p.host);
      setAccPort(p.port);
      setAccSecure(p.secure);
      setAccLimit(p.limit);
    }
  };

  const handleCreateEmailAccount = async (e) => {
    e.preventDefault();
    setEmailNotice(null);
    setCreatingAccount(true);

    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/admin/email-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          label: accLabel.trim(),
          purpose: accPurpose,
          fromName: accFromName.trim(),
          fromEmail: accFromEmail.trim(),
          smtpHost: accHost.trim(),
          smtpPort: Number(accPort),
          smtpSecure: accSecure,
          smtpUser: accUser.trim() || accFromEmail.trim(),
          smtpPass: accPass,
          dailyLimit: Number(accLimit || 400),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setEmailNotice({
          type: "error",
          text: data.error || "Could not add email account.",
        });
      } else {
        setAccLabel("");
        setAccFromEmail("");
        setAccUser("");
        setAccPass("");
        setEmailNotice({
          type: "success",
          text: `Saved SMTP account "${data.account.label}" (${data.account.purpose.toUpperCase()}).`,
        });
        await loadData();
      }
    } catch (err) {
      setEmailNotice({ type: "error", text: err.message });
    } finally {
      setCreatingAccount(false);
    }
  };

  const handleUpdateEmailAccount = async (id, patch) => {
    setEmailNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/admin/email-accounts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ id, ...patch }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEmailNotice({ type: "error", text: data.error || "Update failed." });
      } else {
        await loadData();
      }
    } catch (err) {
      setEmailNotice({ type: "error", text: err.message });
    }
  };

  const handleTestEmailAccount = async (acc) => {
    const recipient = window.prompt(
      `Send a test email from "${acc.label}" to:`,
      profile?.email || ""
    );
    if (!recipient) return;

    setTestingAccountId(acc.id);
    setEmailNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/admin/email-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          action: "test",
          accountId: acc.id,
          testTo: recipient.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEmailNotice({
          type: "error",
          text: data.error || "SMTP test failed.",
        });
      } else {
        setEmailNotice({ type: "success", text: data.message });
      }
    } catch (err) {
      setEmailNotice({ type: "error", text: err.message });
    } finally {
      setTestingAccountId(null);
    }
  };

  const handleDeleteEmailAccount = async (acc) => {
    if (!window.confirm(`Delete email account "${acc.label}" (${acc.from_email})?`)) {
      return;
    }

    const headers = await getAuthHeaders();
    const res = await fetch(`/api/admin/email-accounts?id=${acc.id}`, {
      method: "DELETE",
      headers,
    });
    if (res.ok) {
      await loadData();
    }
  };

  // Class Management
  const handleEndOrNotifyClass = async (cls, action = "end") => {
    setBusyClassId(cls.id);
    setClassBanner(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/classes/${cls.id}/end`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) {
        setClassBanner({ type: "error", text: data.error || "Action failed." });
      } else {
        let msg =
          action === "end"
            ? `Ended "${cls.class_name}".`
            : `Absentee emails processed for "${cls.class_name}".`;
        if (data.emailReport) {
          const r = data.emailReport;
          msg +=
            r.totalAbsent === 0
              ? " No missing students."
              : ` Sent ${r.sent}/${r.totalAbsent} absentee emails${
                  r.failed > 0 ? ` (${r.failed} failed)` : ""
                }.`;
        }
        setClassBanner({
          type: data.emailReport?.failed > 0 ? "error" : "success",
          text: msg,
        });
        await loadData();
      }
    } catch (err) {
      setClassBanner({ type: "error", text: err.message });
    } finally {
      setBusyClassId(null);
    }
  };

  const handleDeleteClass = async (classId) => {
    if (!window.confirm("Delete this class and all its attendance records?")) {
      return;
    }
    const supabase = getSupabaseClient();
    await supabase.from("classes").delete().eq("id", classId);
    await loadData();
  };

  const handleExportClassCsv = async (cls) => {
    const headers = await getAuthHeaders();
    const res = await fetch(
      `/api/teacher/manual-attendance?classId=${encodeURIComponent(cls.id)}`,
      { headers }
    );
    const data = await res.json();
    if (!res.ok) return;

    const presentRows = (data.present || []).map((rec) => [
      rec.full_name,
      rec.email || "",
      "Present",
      rec.entry_method === "manual"
        ? "Manual"
        : rec.otp_verified
        ? "PIN + OTP"
        : "PIN",
      cls.batches?.name || "",
      cls.class_name,
      cls.profiles?.full_name || "Unknown",
      cls.pin,
      rec.distance_meters ?? "",
      rec.marked_at ? new Date(rec.marked_at).toLocaleString() : "",
    ]);

    const absentRows = (data.absent || []).map((rec) => [
      rec.full_name,
      rec.email || "",
      "Absent",
      "",
      cls.batches?.name || "",
      cls.class_name,
      cls.profiles?.full_name || "Unknown",
      cls.pin,
      "",
      "",
    ]);

    const safeName = cls.class_name.replace(/[^a-z0-9]/gi, "_").toLowerCase();
    downloadCsv(
      `attendance_${safeName}_${cls.pin}.csv`,
      [
        "Student Name",
        "Student Email",
        "Status",
        "Entry Method",
        "Batch",
        "Class Name",
        "Teacher",
        "PIN",
        "Distance (m)",
        "Marked At",
      ],
      [...presentRows, ...absentRows]
    );
  };

  const handleExportAllCsv = async () => {
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from("attendance")
      .select("*, classes(class_name, pin, batches(name), profiles(full_name))")
      .order("marked_at", { ascending: false });

    const rows = (data || []).map((rec) => [
      rec.student_name,
      rec.student_email || "",
      rec.entry_method === "manual"
        ? "Manual"
        : rec.otp_verified
        ? "PIN + OTP"
        : "PIN",
      rec.classes?.batches?.name || "",
      rec.classes?.class_name || "",
      rec.classes?.profiles?.full_name || "",
      rec.classes?.pin || "",
      rec.distance_meters ?? "",
      new Date(rec.marked_at).toLocaleString(),
    ]);

    downloadCsv(
      `all_attendance_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        "Student Name",
        "Student Email",
        "Entry Method",
        "Batch",
        "Class Name",
        "Teacher",
        "PIN",
        "Distance (m)",
        "Marked At",
      ],
      rows
    );
  };

  const handleSignOut = async () => {
    const supabase = getSupabaseClient();
    await supabase.auth.signOut();
    router.replace("/login");
  };

  if (loadingPage) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500">
        Loading admin dashboard...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Admin Dashboard</h1>
          <p className="text-xs text-slate-500">
            Signed in as {profile?.full_name} ({profile?.email})
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => router.push("/teacher")}
            className="text-sm font-medium text-blue-600 hover:underline"
          >
            Teacher View
          </button>
          <button
            onClick={handleSignOut}
            className="text-sm font-medium text-slate-600 hover:text-red-600 border border-slate-300 rounded-lg px-3 py-1.5"
          >
            Sign Out
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-6 space-y-6">
        {/* SECTION 1: TEACHERS */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <section className="bg-white rounded-xl border border-slate-200 p-5">
            <h2 className="text-lg font-semibold text-slate-900 mb-4">
              Add Teacher Account
            </h2>
            <form onSubmit={handleCreateTeacher} className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Priya Nair"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Email
                </label>
                <input
                  type="email"
                  required
                  placeholder="teacher@school.edu"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Temporary Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="Min 6 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={creatingTeacher}
                className="w-full bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white font-semibold py-2.5 rounded-lg text-sm"
              >
                {creatingTeacher ? "Creating..." : "Create Teacher"}
              </button>
            </form>

            {teacherMessage && (
              <div
                className={`mt-4 rounded-lg p-3 text-sm border ${
                  teacherMessage.type === "success"
                    ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                    : "bg-red-50 border-red-200 text-red-800"
                }`}
              >
                {teacherMessage.text}
              </div>
            )}
          </section>

          <section className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5">
            <h2 className="text-lg font-semibold text-slate-900 mb-4">
              Registered Teachers ({teachers.length})
            </h2>

            {teachers.length === 0 ? (
              <p className="text-sm text-slate-500">No teachers added yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Name</th>
                      <th className="py-2 px-3">Email</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {teachers.map((t) => (
                      <tr key={t.id}>
                        <td className="py-2.5 px-3 font-medium text-slate-900">
                          {t.full_name}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">{t.email}</td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            onClick={() =>
                              handleDeleteTeacher(t.id, t.full_name)
                            }
                            className="text-xs font-medium text-red-600 hover:underline"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* SECTION 2: MULTIPLE EMAIL ACCOUNTS (SMTP) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-5">
            <h2 className="text-lg font-semibold text-slate-900 mb-1">
              Add Email Account (SMTP)
            </h2>
            <p className="text-xs text-slate-500 mb-4">
              Configure multiple sender accounts tagged for OTPs, Absentee Alerts, or Both. For Gmail, use an App Password.
            </p>

            <form onSubmit={handleCreateEmailAccount} className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Provider Preset
                  </label>
                  <select
                    value={smtpPreset}
                    onChange={(e) => applyPreset(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm bg-white"
                  >
                    <option value="gmail">Gmail (App Password)</option>
                    <option value="zoho">Zoho Mail</option>
                    <option value="outlook">Outlook / Office 365</option>
                    <option value="custom">Custom SMTP</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Account Purpose Tag
                  </label>
                  <select
                    value={accPurpose}
                    onChange={(e) => setAccPurpose(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm bg-white"
                  >
                    <option value="otp">OTP Only</option>
                    <option value="absentee">Absentee Alerts Only</option>
                    <option value="both">Both (OTP + Absentee)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Account Label
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., OTP Gmail #1"
                    value={accLabel}
                    onChange={(e) => setAccLabel(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Sender Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., Center Attendance"
                    value={accFromName}
                    onChange={(e) => setAccFromName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  From Email Address
                </label>
                <input
                  type="email"
                  required
                  placeholder="sender@gmail.com"
                  value={accFromEmail}
                  onChange={(e) => {
                    setAccFromEmail(e.target.value);
                    if (!accUser) setAccUser(e.target.value);
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    SMTP Host
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="smtp.gmail.com"
                    value={accHost}
                    onChange={(e) => setAccHost(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Port
                  </label>
                  <input
                    type="number"
                    required
                    value={accPort}
                    onChange={(e) => {
                      setAccPort(e.target.value);
                      setAccSecure(Number(e.target.value) === 465);
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    SMTP Username
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="sender@gmail.com"
                    value={accUser}
                    onChange={(e) => setAccUser(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    SMTP / App Password
                  </label>
                  <input
                    type="password"
                    required
                    placeholder="16-char App Password"
                    value={accPass}
                    onChange={(e) => setAccPass(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 items-center">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Daily Send Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={accLimit}
                    onChange={(e) => setAccLimit(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 mt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={accSecure}
                    onChange={(e) => setAccSecure(e.target.checked)}
                  />
                  Use SSL/TLS (port 465)
                </label>
              </div>

              <button
                type="submit"
                disabled={creatingAccount}
                className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold py-2.5 rounded-lg text-sm"
              >
                {creatingAccount ? "Saving..." : "Save Email Account"}
              </button>
            </form>
          </section>

          <section className="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Configured Email Accounts ({emailAccounts.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Accounts automatically rotate by lowest daily usage and fail over if one hits its limit.
                </p>
              </div>
              <button
                type="button"
                onClick={loadData}
                className="text-xs font-medium text-blue-600 hover:underline"
              >
                Refresh
              </button>
            </div>

            {emailNotice && (
              <div
                className={`mb-4 rounded-lg p-3 text-xs border ${
                  emailNotice.type === "success"
                    ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                    : "bg-red-50 border-red-200 text-red-800"
                }`}
              >
                {emailNotice.text}
              </div>
            )}

            {emailAccounts.length === 0 ? (
              <p className="text-sm text-slate-500">
                No email accounts configured yet. Add at least one account to enable OTP verification and absentee notifications.
              </p>
            ) : (
              <div className="space-y-3">
                {emailAccounts.map((acc) => (
                  <div
                    key={acc.id}
                    className="border border-slate-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-slate-900">
                          {acc.label}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            acc.is_active
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-200 text-slate-600"
                          }`}
                        >
                          {acc.is_active ? "ACTIVE" : "PAUSED"}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600">
                        {acc.from_email} • {acc.smtp_host}:{acc.smtp_port}
                      </div>
                      <div className="text-xs text-slate-500">
                        Sent today:{" "}
                        <strong>
                          {acc.sent_today}/{acc.daily_limit}
                        </strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={acc.purpose}
                        onChange={(e) =>
                          handleUpdateEmailAccount(acc.id, {
                            purpose: e.target.value,
                          })
                        }
                        className="rounded-lg border border-slate-300 px-2 py-1 text-xs bg-white"
                      >
                        <option value="otp">OTP Only</option>
                        <option value="absentee">Absentee Only</option>
                        <option value="both">Both</option>
                      </select>

                      <button
                        type="button"
                        disabled={testingAccountId === acc.id}
                        onClick={() => handleTestEmailAccount(acc)}
                        className="text-xs font-medium px-2.5 py-1 rounded-lg border border-blue-200 text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                      >
                        {testingAccountId === acc.id ? "Testing..." : "Test"}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateEmailAccount(acc.id, {
                            is_active: !acc.is_active,
                          })
                        }
                        className="text-xs font-medium px-2.5 py-1 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
                      >
                        {acc.is_active ? "Pause" : "Enable"}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteEmailAccount(acc)}
                        className="text-xs font-medium text-red-600 hover:underline px-1"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* SECTION 3: ALL CLASSES */}
        <section className="bg-white rounded-xl border border-slate-200 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 className="text-lg font-semibold text-slate-900">
              All Classes ({classes.length})
            </h2>
            <div className="flex items-center gap-3">
              <button
                onClick={loadData}
                className="text-xs font-medium text-blue-600 hover:underline"
              >
                Refresh
              </button>
              <button
                onClick={handleExportAllCsv}
                className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                Export All Attendance CSV
              </button>
            </div>
          </div>

          {classBanner && (
            <div
              className={`mb-4 rounded-lg p-3 text-xs border ${
                classBanner.type === "success"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "bg-red-50 border-red-200 text-red-800"
              }`}
            >
              {classBanner.text}
            </div>
          )}

          {classes.length === 0 ? (
            <p className="text-sm text-slate-500">No classes found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                  <tr>
                    <th className="py-2 px-3">Batch / Class</th>
                    <th className="py-2 px-3">Teacher</th>
                    <th className="py-2 px-3">PIN / Rules</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Present</th>
                    <th className="py-2 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {classes.map((cls) => {
                    const live =
                      cls.is_active &&
                      new Date(cls.expires_at).getTime() > Date.now();
                    const count = cls.attendance?.[0]?.count ?? 0;
                    const pendingAbsentEmail =
                      !live && cls.notify_absent && !cls.absent_notified_at;

                    return (
                      <tr key={cls.id}>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">
                            {cls.class_name}
                          </div>
                          <div className="text-xs text-slate-500">
                            {cls.batches?.name || "Standalone"}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 text-xs">
                          {cls.profiles?.full_name || "Unknown"}
                        </td>
                        <td className="py-2.5 px-3 text-xs">
                          <span className="font-mono font-semibold text-slate-900">
                            {cls.pin}
                          </span>
                          <span className="text-slate-500 ml-2">
                            {cls.radius_meters}m
                          </span>
                          {cls.otp_required && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold">
                              OTP
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                              live
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {live ? "ACTIVE" : "EXPIRED"}
                          </span>
                          {cls.absent_notified_at && (
                            <div className="text-[10px] text-emerald-700 mt-0.5">
                              Absentees emailed
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3">{count}</td>
                        <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                          <button
                            onClick={() => handleExportClassCsv(cls)}
                            className="text-xs font-medium text-blue-600 hover:underline"
                          >
                            CSV
                          </button>
                          {live && (
                            <button
                              disabled={busyClassId === cls.id}
                              onClick={() => handleEndOrNotifyClass(cls, "end")}
                              className="text-xs font-medium text-amber-700 hover:underline"
                            >
                              {busyClassId === cls.id ? "..." : "End"}
                            </button>
                          )}
                          {pendingAbsentEmail && (
                            <button
                              disabled={busyClassId === cls.id}
                              onClick={() =>
                                handleEndOrNotifyClass(cls, "send-absent-emails")
                              }
                              className="text-xs font-medium text-emerald-700 hover:underline"
                            >
                              {busyClassId === cls.id ? "..." : "Send Absentees"}
                            </button>
                          )}
                          <button
                            onClick={() => handleDeleteClass(cls.id)}
                            className="text-xs font-medium text-red-600 hover:underline"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}