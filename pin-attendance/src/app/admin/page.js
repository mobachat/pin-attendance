"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";
import { downloadCsv } from "@/lib/geo";

export default function AdminDashboard() {
  const router = useRouter();
  const [profile, setProfile] = useState(null);
  const [accessToken, setAccessToken] = useState("");
  const [teachers, setTeachers] = useState([]);
  const [classes, setClasses] = useState([]);
  const [loadingPage, setLoadingPage] = useState(true);

  // Add teacher form
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [creatingTeacher, setCreatingTeacher] = useState(false);
  const [teacherMessage, setTeacherMessage] = useState(null);

  const loadData = useCallback(async (token) => {
    const supabase = getSupabaseClient();

    const [teachersRes, classesRes] = await Promise.all([
      fetch("/api/admin/teachers", {
        headers: { Authorization: `Bearer ${token}` },
      }).then((r) => r.json()),
      supabase
        .from("classes")
        .select("*, profiles(full_name, email), attendance(count)")
        .order("created_at", { ascending: false }),
    ]);

    if (teachersRes?.teachers) {
      setTeachers(teachersRes.teachers);
    }
    if (!classesRes.error && classesRes.data) {
      setClasses(classesRes.data);
    }
  }, []);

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
        setAccessToken(session.access_token);
        await loadData(session.access_token);
      } finally {
        setLoadingPage(false);
      }
    };

    init();
  }, [router, loadData]);

  const handleCreateTeacher = async (e) => {
    e.preventDefault();
    setTeacherMessage(null);
    setCreatingTeacher(true);

    try {
      const res = await fetch("/api/admin/teachers", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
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
        await loadData(accessToken);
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
        `Delete teacher "${teacherName}"? This will also delete their classes and attendance records.`
      )
    ) {
      return;
    }

    const res = await fetch(`/api/admin/teachers?id=${teacherId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (res.ok) {
      await loadData(accessToken);
    }
  };

  const handleEndClass = async (classId) => {
    const supabase = getSupabaseClient();
    await supabase
      .from("classes")
      .update({ is_active: false, expires_at: new Date().toISOString() })
      .eq("id", classId);
    await loadData(accessToken);
  };

  const handleDeleteClass = async (classId) => {
    if (!window.confirm("Delete this class and all its attendance records?")) {
      return;
    }
    const supabase = getSupabaseClient();
    await supabase.from("classes").delete().eq("id", classId);
    await loadData(accessToken);
  };

  const handleExportClassCsv = async (cls) => {
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from("attendance")
      .select("*")
      .eq("class_id", cls.id)
      .order("marked_at", { ascending: true });

    const rows = (data || []).map((rec) => [
      rec.student_name,
      cls.class_name,
      cls.profiles?.full_name || "Unknown",
      cls.pin,
      rec.distance_meters,
      new Date(rec.marked_at).toLocaleString(),
    ]);

    const safeName = cls.class_name.replace(/[^a-z0-9]/gi, "_").toLowerCase();
    downloadCsv(
      `attendance_${safeName}_${cls.pin}.csv`,
      [
        "Student Name",
        "Class Name",
        "Teacher",
        "PIN",
        "Distance (m)",
        "Marked At",
      ],
      rows
    );
  };

  const handleExportAllCsv = async () => {
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from("attendance")
      .select("*, classes(class_name, pin, profiles(full_name))")
      .order("marked_at", { ascending: false });

    const rows = (data || []).map((rec) => [
      rec.student_name,
      rec.classes?.class_name || "",
      rec.classes?.profiles?.full_name || "",
      rec.classes?.pin || "",
      rec.distance_meters,
      new Date(rec.marked_at).toLocaleString(),
    ]);

    downloadCsv(
      `all_attendance_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        "Student Name",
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

      <main className="max-w-6xl mx-auto p-6 space-y-6">
        {/* Teachers Section */}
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
              <p className="text-sm text-slate-500">
                No teachers added yet.
              </p>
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
                        <td className="py-2.5 px-3 text-slate-600">
                          {t.email}
                        </td>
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

        {/* All Classes Section */}
        <section className="bg-white rounded-xl border border-slate-200 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 className="text-lg font-semibold text-slate-900">
              All Classes ({classes.length})
            </h2>
            <div className="flex items-center gap-3">
              <button
                onClick={() => loadData(accessToken)}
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

          {classes.length === 0 ? (
            <p className="text-sm text-slate-500">No classes found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Class</th>
                    <th className="py-2 px-3">Teacher</th>
                    <th className="py-2 px-3">PIN</th>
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

                    return (
                      <tr key={cls.id}>
                        <td className="py-2.5 px-3 font-medium text-slate-900">
                          {cls.class_name}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">
                          {cls.profiles?.full_name || "Unknown"}
                        </td>
                        <td className="py-2.5 px-3 font-mono">{cls.pin}</td>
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
                        </td>
                        <td className="py-2.5 px-3">{count}</td>
                        <td className="py-2.5 px-3 text-right space-x-2">
                          <button
                            onClick={() => handleExportClassCsv(cls)}
                            className="text-xs font-medium text-blue-600 hover:underline"
                          >
                            CSV
                          </button>
                          {live && (
                            <button
                              onClick={() => handleEndClass(cls.id)}
                              className="text-xs font-medium text-amber-700 hover:underline"
                            >
                              End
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