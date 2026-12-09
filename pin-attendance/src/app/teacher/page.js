"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";
import { generatePin, downloadCsv } from "@/lib/geo";

export default function TeacherDashboard() {
  const router = useRouter();
  const [profile, setProfile] = useState(null);
  const [classes, setClasses] = useState([]);
  const [selectedClass, setSelectedClass] = useState(null);
  const [attendees, setAttendees] = useState([]);
  const [loadingPage, setLoadingPage] = useState(true);
  const [loadingAttendees, setLoadingAttendees] = useState(false);

  // Create class form
  const [className, setClassName] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("60");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [locating, setLocating] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formMessage, setFormMessage] = useState(null);

  const loadClasses = useCallback(async (teacherId) => {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from("classes")
      .select("*, attendance(count)")
      .eq("teacher_id", teacherId)
      .order("created_at", { ascending: false });

    if (!error && data) {
      setClasses(data);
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

        if (!prof || (prof.role !== "teacher" && prof.role !== "admin")) {
          router.replace("/login");
          return;
        }

        setProfile(prof);
        await loadClasses(prof.id);
      } finally {
        setLoadingPage(false);
      }
    };

    init();
  }, [router, loadClasses]);

  const handleUseCurrentLocation = () => {
    setFormMessage(null);
    if (!navigator.geolocation) {
      setFormMessage({
        type: "error",
        text: "Geolocation is not supported by this browser.",
      });
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        setLocating(false);
      },
      () => {
        setLocating(false);
        setFormMessage({
          type: "error",
          text: "Could not get GPS location. Allow location permission or enter coordinates manually.",
        });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const handleCreateClass = async (e) => {
    e.preventDefault();
    setFormMessage(null);

    const parsedLat = parseFloat(lat);
    const parsedLng = parseFloat(lng);
    const parsedMinutes = parseInt(durationMinutes, 10);

    if (
      !className.trim() ||
      Number.isNaN(parsedLat) ||
      Number.isNaN(parsedLng) ||
      parsedLat < -90 ||
      parsedLat > 90 ||
      parsedLng < -180 ||
      parsedLng > 180
    ) {
      setFormMessage({
        type: "error",
        text: "Please enter a class name and valid latitude/longitude coordinates.",
      });
      return;
    }

    setCreating(true);
    try {
      const supabase = getSupabaseClient();
      const pin = generatePin();
      const expiresAt = new Date(
        Date.now() + parsedMinutes * 60 * 1000
      ).toISOString();

      const { data, error } = await supabase
        .from("classes")
        .insert({
          teacher_id: profile.id,
          class_name: className.trim(),
          pin,
          lat: parsedLat,
          lng: parsedLng,
          radius_meters: 100,
          is_active: true,
          expires_at: expiresAt,
        })
        .select()
        .single();

      if (error) {
        setFormMessage({ type: "error", text: error.message });
      } else {
        setClassName("");
        setFormMessage({
          type: "success",
          text: `Class created! Secret PIN: ${data.pin}`,
        });
        await loadClasses(profile.id);
      }
    } finally {
      setCreating(false);
    }
  };

  const handleEndClass = async (classId) => {
    const supabase = getSupabaseClient();
    await supabase
      .from("classes")
      .update({ is_active: false, expires_at: new Date().toISOString() })
      .eq("id", classId);

    await loadClasses(profile.id);
    if (selectedClass?.id === classId) {
      setSelectedClass((prev) => (prev ? { ...prev, is_active: false } : null));
    }
  };

  const handleViewAttendees = async (cls) => {
    setSelectedClass(cls);
    setLoadingAttendees(true);
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from("attendance")
      .select("*")
      .eq("class_id", cls.id)
      .order("marked_at", { ascending: true });

    setAttendees(data || []);
    setLoadingAttendees(false);
  };

  const handleDownloadCsv = async (cls) => {
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from("attendance")
      .select("*")
      .eq("class_id", cls.id)
      .order("marked_at", { ascending: true });

    const rows = (data || []).map((rec) => [
      rec.student_name,
      cls.class_name,
      cls.pin,
      rec.distance_meters,
      new Date(rec.marked_at).toLocaleString(),
    ]);

    const safeName = cls.class_name.replace(/[^a-z0-9]/gi, "_").toLowerCase();
    downloadCsv(
      `attendance_${safeName}_${cls.pin}.csv`,
      ["Student Name", "Class Name", "PIN", "Distance (m)", "Marked At"],
      rows
    );
  };

  const handleSignOut = async () => {
    const supabase = getSupabaseClient();
    await supabase.auth.signOut();
    router.replace("/login");
  };

  const isClassLive = (cls) =>
    cls.is_active && new Date(cls.expires_at).getTime() > Date.now();

  if (loadingPage) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500">
        Loading teacher dashboard...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Teacher Dashboard
          </h1>
          <p className="text-xs text-slate-500">
            Signed in as {profile?.full_name} ({profile?.email})
          </p>
        </div>
        <div className="flex items-center gap-3">
          {profile?.role === "admin" && (
            <button
              onClick={() => router.push("/admin")}
              className="text-sm font-medium text-blue-600 hover:underline"
            >
              Admin Panel
            </button>
          )}
          <button
            onClick={handleSignOut}
            className="text-sm font-medium text-slate-600 hover:text-red-600 border border-slate-300 rounded-lg px-3 py-1.5"
          >
            Sign Out
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Create Class Panel */}
        <section className="bg-white rounded-xl border border-slate-200 p-5 h-fit">
          <h2 className="text-lg font-semibold text-slate-900 mb-4">
            Start a New Class
          </h2>
          <form onSubmit={handleCreateClass} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Class / Batch Name
              </label>
              <input
                type="text"
                required
                placeholder="e.g., VARC Batch A - Room 2"
                value={className}
                onChange={(e) => setClassName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                PIN Validity Duration
              </label>
              <select
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="10">10 minutes</option>
                <option value="15">15 minutes</option>
                <option value="30">30 minutes</option>
                <option value="60">60 minutes</option>
                <option value="120">2 hours</option>
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-sm font-medium text-slate-700">
                  Class Location (100m Geofence)
                </label>
                <button
                  type="button"
                  onClick={handleUseCurrentLocation}
                  disabled={locating}
                  className="text-xs font-semibold text-blue-600 hover:text-blue-800"
                >
                  {locating ? "Locating..." : "Use My Current Location"}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Latitude"
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
                <input
                  type="text"
                  required
                  placeholder="Longitude"
                  value={lng}
                  onChange={(e) => setLng(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={creating}
              className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold py-2.5 rounded-lg text-sm transition-colors"
            >
              {creating ? "Creating..." : "Create Class & Generate PIN"}
            </button>
          </form>

          {formMessage && (
            <div
              className={`mt-4 rounded-lg p-3 text-sm border ${
                formMessage.type === "success"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800 font-medium"
                  : "bg-red-50 border-red-200 text-red-800"
              }`}
            >
              {formMessage.text}
            </div>
          )}
        </section>

        {/* Class List & Attendance Records */}
        <section className="lg:col-span-2 space-y-6">
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-slate-900">
                Your Classes
              </h2>
              <button
                onClick={() => loadClasses(profile.id)}
                className="text-xs font-medium text-blue-600 hover:underline"
              >
                Refresh
              </button>
            </div>

            {classes.length === 0 ? (
              <p className="text-sm text-slate-500">
                No classes created yet. Start your first class on the left.
              </p>
            ) : (
              <div className="space-y-3">
                {classes.map((cls) => {
                  const live = isClassLive(cls);
                  const count = cls.attendance?.[0]?.count ?? 0;

                  return (
                    <div
                      key={cls.id}
                      className="border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="font-semibold text-slate-900">
                            {cls.class_name}
                          </h3>
                          <span
                            className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                              live
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {live ? "ACTIVE" : "EXPIRED"}
                          </span>
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                          <span>
                            PIN:{" "}
                            <strong className="font-mono text-base text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                              {cls.pin}
                            </strong>
                          </span>
                          <span>Present: {count}</span>
                          <span>
                            Expires:{" "}
                            {new Date(cls.expires_at).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          onClick={() => handleViewAttendees(cls)}
                          className="text-xs font-medium px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50"
                        >
                          View ({count})
                        </button>
                        <button
                          onClick={() => handleDownloadCsv(cls)}
                          className="text-xs font-medium px-3 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800"
                        >
                          Download CSV
                        </button>
                        {live && (
                          <button
                            onClick={() => handleEndClass(cls.id)}
                            className="text-xs font-medium px-3 py-1.5 rounded-lg bg-red-600 text-white hover:bg-red-700"
                          >
                            End Class
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Selected Class Attendance Table */}
          {selectedClass && (
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-semibold text-slate-900">
                    Attendance: {selectedClass.class_name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    PIN: {selectedClass.pin} • Location:{" "}
                    {selectedClass.lat.toFixed(5)},{" "}
                    {selectedClass.lng.toFixed(5)}
                  </p>
                </div>
                <button
                  onClick={() => handleViewAttendees(selectedClass)}
                  className="text-xs font-medium text-blue-600 hover:underline"
                >
                  Refresh List
                </button>
              </div>

              {loadingAttendees ? (
                <p className="text-sm text-slate-500">Loading attendance...</p>
              ) : attendees.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No students have checked in yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3">#</th>
                        <th className="py-2 px-3">Student Name</th>
                        <th className="py-2 px-3">Distance</th>
                        <th className="py-2 px-3">Marked At</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {attendees.map((row, idx) => (
                        <tr key={row.id}>
                          <td className="py-2 px-3 text-slate-500">
                            {idx + 1}
                          </td>
                          <td className="py-2 px-3 font-medium text-slate-900">
                            {row.student_name}
                          </td>
                          <td className="py-2 px-3 text-slate-600">
                            {row.distance_meters} m
                          </td>
                          <td className="py-2 px-3 text-slate-600">
                            {new Date(row.marked_at).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}