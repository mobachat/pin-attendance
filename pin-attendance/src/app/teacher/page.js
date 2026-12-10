"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";
import { generatePin, downloadCsv } from "@/lib/geo";

const RADIUS_PRESETS = [10, 20, 50, 100];

export default function TeacherDashboard() {
  const router = useRouter();
  const [profile, setProfile] = useState(null);
  const [batches, setBatches] = useState([]);
  const [classes, setClasses] = useState([]);
  const [loadingPage, setLoadingPage] = useState(true);

  // Navigation: null = Home, batchId or '__standalone__' = Batch detail
  const [activeBatchId, setActiveBatchId] = useState(null);
  const [selectedClassDetail, setSelectedClassDetail] = useState(null); // { class, present, absent, totalRoster }
  const [classDetailTab, setClassDetailTab] = useState("present"); // 'present' | 'absent' | 'add'
  const [classDetailSearch, setClassDetailSearch] = useState("");
  const [loadingClassDetail, setLoadingClassDetail] = useState(false);

  // Create Batch inline on Home
  const [newHomeBatchName, setNewHomeBatchName] = useState("");
  const [creatingBatch, setCreatingBatch] = useState(false);

  // Start New Class form
  const [formBatchSelection, setFormBatchSelection] = useState("__new__");
  const [formNewBatchName, setFormNewBatchName] = useState("");
  const [className, setClassName] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("60");
  const [radiusMeters, setRadiusMeters] = useState("20");
  const [otpRequired, setOtpRequired] = useState(false);
  const [notifyAbsent, setNotifyAbsent] = useState(false);
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [locating, setLocating] = useState(false);
  const [creatingClass, setCreatingClass] = useState(false);
  const [formMessage, setFormMessage] = useState(null);

  // Quick Manual Attendance (Teacher Home Page)
  const [manualBatchId, setManualBatchId] = useState("");
  const [manualClassId, setManualClassId] = useState("");
  const [manualRoster, setManualRoster] = useState(null); // { class, present, absent }
  const [loadingManual, setLoadingManual] = useState(false);
  const [manualSearch, setManualSearch] = useState("");
  const [showManualAddForm, setShowManualAddForm] = useState(false);
  const [addStudentName, setAddStudentName] = useState("");
  const [addStudentEmail, setAddStudentEmail] = useState("");
  const [addMarkPresent, setAddMarkPresent] = useState(true);
  const [savingManual, setSavingManual] = useState(false);
  const [manualNotice, setManualNotice] = useState(null);

  // Global status toast for ending class / sending absentee emails
  const [actionBanner, setActionBanner] = useState(null);
  const [busyClassId, setBusyClassId] = useState(null);

  // Institute-wide Student Search bar + Cross-Batch Student Record Modal
  const [globalSearchQuery, setGlobalSearchQuery] = useState("");
  const [globalSearchResults, setGlobalSearchResults] = useState([]);
  const [searchingGlobal, setSearchingGlobal] = useState(false);
  const [studentModal, setStudentModal] = useState(null); // response from /api/teacher/student
  const [loadingStudentModal, setLoadingStudentModal] = useState(false);
  const [modalBatchFilter, setModalBatchFilter] = useState("all");
  const [modalStatusFilter, setModalStatusFilter] = useState("all");

  const getAuthHeaders = useCallback(async () => {
    const supabase = getSupabaseClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) throw new Error("Session expired. Please sign in again.");
    return { Authorization: `Bearer ${session.access_token}` };
  }, []);

  const isClassLive = (cls) =>
    Boolean(cls?.is_active) && new Date(cls.expires_at).getTime() > Date.now();

  const loadTeacherData = useCallback(async (teacherId) => {
    const supabase = getSupabaseClient();
    const [batchesRes, classesRes] = await Promise.all([
      supabase
        .from("batches")
        .select("*, classes(count), batch_students(count)")
        .eq("teacher_id", teacherId)
        .order("created_at", { ascending: false }),
      supabase
        .from("classes")
        .select("*, batches(id, name), attendance(count)")
        .eq("teacher_id", teacherId)
        .order("created_at", { ascending: false }),
    ]);

    const loadedBatches = batchesRes.data || [];
    const loadedClasses = classesRes.data || [];

    setBatches(loadedBatches);
    setClasses(loadedClasses);

    // Default Start Class batch dropdown to first existing batch if available
    setFormBatchSelection((prev) => {
      if (prev && prev !== "__new__" && loadedBatches.some((b) => b.id === prev)) {
        return prev;
      }
      return loadedBatches.length > 0 ? loadedBatches[0].id : "__new__";
    });

    // Auto-pick active class (or latest class) for Home Quick Manual Attendance
    setManualClassId((prevClassId) => {
      if (prevClassId && loadedClasses.some((c) => c.id === prevClassId)) {
        return prevClassId;
      }
      const liveClass = loadedClasses.find(
        (c) => c.is_active && new Date(c.expires_at).getTime() > Date.now()
      );
      const chosen = liveClass || loadedClasses[0] || null;
      if (chosen) {
        setManualBatchId(chosen.batch_id || "__standalone__");
        return chosen.id;
      }
      return "";
    });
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
        await loadTeacherData(prof.id);
      } finally {
        setLoadingPage(false);
      }
    };

    init();
  }, [router, loadTeacherData]);

  // Fetch roster for Home Quick Manual Attendance whenever manualClassId changes
  const fetchManualRoster = useCallback(
    async (classId) => {
      if (!classId) {
        setManualRoster(null);
        return;
      }
      setLoadingManual(true);
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(
          `/api/teacher/manual-attendance?classId=${encodeURIComponent(classId)}`,
          { headers }
        );
        const data = await res.json();
        if (res.ok) {
          setManualRoster(data);
        } else {
          setManualRoster(null);
        }
      } catch {
        setManualRoster(null);
      } finally {
        setLoadingManual(false);
      }
    },
    [getAuthHeaders]
  );

  useEffect(() => {
    if (manualClassId && profile) {
      fetchManualRoster(manualClassId);
    }
  }, [manualClassId, profile, fetchManualRoster]);

  const fetchClassDetail = useCallback(
    async (classId) => {
      setLoadingClassDetail(true);
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(
          `/api/teacher/manual-attendance?classId=${encodeURIComponent(classId)}`,
          { headers }
        );
        const data = await res.json();
        if (res.ok) {
          setSelectedClassDetail(data);
        }
      } finally {
        setLoadingClassDetail(false);
      }
    },
    [getAuthHeaders]
  );

  // Create batch helper with case-insensitive duplicate guard
  const findOrCreateBatch = async (rawName) => {
    const trimmed = rawName.trim();
    if (!trimmed) throw new Error("Please enter a batch name.");

    const existing = batches.find(
      (b) => b.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      return { batch: existing, reused: true };
    }

    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from("batches")
      .insert({
        teacher_id: profile.id,
        name: trimmed,
      })
      .select()
      .single();

    if (error) throw new Error(error.message);
    return { batch: data, reused: false };
  };

  const handleCreateHomeBatch = async (e) => {
    e.preventDefault();
    if (!newHomeBatchName.trim()) return;

    setCreatingBatch(true);
    setActionBanner(null);
    try {
      const { batch, reused } = await findOrCreateBatch(newHomeBatchName);
      setNewHomeBatchName("");
      await loadTeacherData(profile.id);
      setFormBatchSelection(batch.id);
      setActionBanner({
        type: "success",
        text: reused
          ? `Batch "${batch.name}" already exists — selected it for you.`
          : `Batch "${batch.name}" created.`,
      });
    } catch (err) {
      setActionBanner({ type: "error", text: err.message });
    } finally {
      setCreatingBatch(false);
    }
  };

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
    const parsedRadius = Math.max(5, Math.min(5000, parseInt(radiusMeters, 10) || 20));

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

    setCreatingClass(true);
    try {
      let resolvedBatchId = formBatchSelection;
      let batchNote = "";

      if (formBatchSelection === "__new__") {
        const { batch, reused } = await findOrCreateBatch(formNewBatchName);
        resolvedBatchId = batch.id;
        setFormNewBatchName("");
        setFormBatchSelection(batch.id);
        if (reused) {
          batchNote = ` (attached to existing batch "${batch.name}")`;
        }
      }

      if (!resolvedBatchId || resolvedBatchId === "__new__") {
        throw new Error("Please select or create a batch.");
      }

      const supabase = getSupabaseClient();
      const pin = generatePin();
      const expiresAt = new Date(
        Date.now() + parsedMinutes * 60 * 1000
      ).toISOString();

      const { data, error } = await supabase
        .from("classes")
        .insert({
          teacher_id: profile.id,
          batch_id: resolvedBatchId,
          class_name: className.trim(),
          pin,
          lat: parsedLat,
          lng: parsedLng,
          radius_meters: parsedRadius,
          otp_required: otpRequired,
          notify_absent: notifyAbsent,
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
          text: `Class started${batchNote}! Secret PIN: ${data.pin} • Radius: ${parsedRadius}m${
            otpRequired ? " • OTP On" : ""
          }`,
        });
        await loadTeacherData(profile.id);
        setManualBatchId(resolvedBatchId);
        setManualClassId(data.id);
      }
    } catch (err) {
      setFormMessage({ type: "error", text: err.message || "Failed to create class." });
    } finally {
      setCreatingClass(false);
    }
  };

  const handleClassEndOrNotify = async (cls, action = "end") => {
    setBusyClassId(cls.id);
    setActionBanner(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/classes/${cls.id}/end`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();

      if (!res.ok) {
        setActionBanner({
          type: "error",
          text: data.error || "Action failed.",
        });
      } else {
        let msg =
          action === "end"
            ? `Class "${cls.class_name}" ended.`
            : `Absentee email dispatch finished for "${cls.class_name}".`;

        if (data.emailReport) {
          const r = data.emailReport;
          if (r.alreadySent) {
            msg += " Absentee emails were already sent earlier.";
          } else if (r.totalAbsent === 0) {
            msg += " No absent students in this batch.";
          } else if (r.failed > 0) {
            msg += ` Sent ${r.sent}/${r.totalAbsent} absentee emails (${r.failed} failed: ${
              r.errors?.[0] || "SMTP error"
            }).`;
          } else {
            msg += ` Sent ${r.sent} absentee email${r.sent === 1 ? "" : "s"}.`;
          }
        }

        setActionBanner({
          type: data.emailReport?.failed > 0 ? "error" : "success",
          text: msg,
        });

        await loadTeacherData(profile.id);
        if (selectedClassDetail?.class?.id === cls.id) {
          await fetchClassDetail(cls.id);
        }
        if (manualClassId === cls.id) {
          await fetchManualRoster(cls.id);
        }
      }
    } catch (err) {
      setActionBanner({ type: "error", text: err.message });
    } finally {
      setBusyClassId(null);
    }
  };

  // Toggle manual present/absent for an existing student
  const handleManualToggle = async ({
    classId,
    batchId,
    studentEmail,
    studentName,
    targetMode,
    entryMethod,
  }) => {
    if (
      targetMode === "mark_absent" &&
      entryMethod === "pin" &&
      !window.confirm(
        `${studentName} checked in via GPS/PIN. Are you sure you want to mark them Absent?`
      )
    ) {
      return;
    }

    setSavingManual(true);
    setManualNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/teacher/manual-attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          mode: targetMode,
          classId,
          batchId,
          studentEmail,
          studentName,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setManualNotice({ type: "error", text: data.error || "Update failed." });
      } else {
        setManualNotice({
          type: "success",
          text:
            targetMode === "mark_present"
              ? `Marked ${studentName} Present (Manual).`
              : `Marked ${studentName} Absent.`,
        });
        await Promise.all([
          loadTeacherData(profile.id),
          manualClassId === classId ? fetchManualRoster(classId) : Promise.resolve(),
          selectedClassDetail?.class?.id === classId
            ? fetchClassDetail(classId)
            : Promise.resolve(),
        ]);
      }
    } catch (err) {
      setManualNotice({ type: "error", text: err.message });
    } finally {
      setSavingManual(false);
    }
  };

  // Add a brand-new student to a batch/class (Present or Absent)
  const handleAddNewStudent = async (e, { classId, batchId }) => {
    e.preventDefault();
    setManualNotice(null);

    if (!addStudentName.trim() || !addStudentEmail.trim()) {
      setManualNotice({
        type: "error",
        text: "Enter both student full name and email.",
      });
      return;
    }

    setSavingManual(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/teacher/manual-attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          mode: "add_student",
          classId,
          batchId,
          studentName: addStudentName.trim(),
          studentEmail: addStudentEmail.trim(),
          markPresent: addMarkPresent,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setManualNotice({
          type: "error",
          text: data.error || "Could not add student.",
        });
      } else {
        setManualNotice({
          type: "success",
          text: addMarkPresent
            ? `Added ${addStudentName.trim()} and marked Present.`
            : `Added ${addStudentName.trim()} to batch roster as Absent.`,
        });
        setAddStudentName("");
        setAddStudentEmail("");
        setAddMarkPresent(true);
        await Promise.all([
          loadTeacherData(profile.id),
          manualClassId === classId ? fetchManualRoster(classId) : Promise.resolve(),
          selectedClassDetail?.class?.id === classId
            ? fetchClassDetail(classId)
            : Promise.resolve(),
        ]);
      }
    } catch (err) {
      setManualNotice({ type: "error", text: err.message });
    } finally {
      setSavingManual(false);
    }
  };

  // Download full Present + Absent CSV for a class
  const handleDownloadClassCsv = async (cls) => {
    try {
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
        rec.distance_meters !== null && rec.distance_meters !== undefined
          ? rec.distance_meters
          : "",
        rec.marked_at ? new Date(rec.marked_at).toLocaleString() : "",
        cls.batches?.name || "",
        cls.class_name,
        cls.pin,
      ]);

      const absentRows = (data.absent || []).map((rec) => [
        rec.full_name,
        rec.email || "",
        "Absent",
        "",
        "",
        "",
        cls.batches?.name || "",
        cls.class_name,
        cls.pin,
      ]);

      const safeName = cls.class_name.replace(/[^a-z0-9]/gi, "_").toLowerCase();
      downloadCsv(
        `attendance_${safeName}_${cls.pin}.csv`,
        [
          "Student Name",
          "Email",
          "Status",
          "Entry Method",
          "Distance (m)",
          "Marked At",
          "Batch",
          "Class Name",
          "PIN",
        ],
        [...presentRows, ...absentRows]
      );
    } catch {
      // Ignore network errors
    }
  };

  // Institute-wide student search & cross-batch modal
  const handleGlobalStudentSearch = async (query) => {
    setGlobalSearchQuery(query);
    if (query.trim().length < 2) {
      setGlobalSearchResults([]);
      return;
    }

    setSearchingGlobal(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/teacher/student?q=${encodeURIComponent(query.trim())}`,
        { headers }
      );
      const data = await res.json();
      if (res.ok) {
        setGlobalSearchResults(data.students || []);
      }
    } finally {
      setSearchingGlobal(false);
    }
  };

  const openStudentRecord = async (email) => {
    if (!email) return;
    setGlobalSearchResults([]);
    setModalBatchFilter("all");
    setModalStatusFilter("all");
    setLoadingStudentModal(true);
    setStudentModal({ loading: true, email });

    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/teacher/student?email=${encodeURIComponent(email)}`,
        { headers }
      );
      const data = await res.json();
      if (res.ok) {
        setStudentModal(data);
      } else {
        setStudentModal({ error: data.error || "Could not load student record." });
      }
    } catch (err) {
      setStudentModal({ error: err.message });
    } finally {
      setLoadingStudentModal(false);
    }
  };

  const handleSignOut = async () => {
    const supabase = getSupabaseClient();
    await supabase.auth.signOut();
    router.replace("/login");
  };

  // Derived lists
  const standaloneClasses = useMemo(
    () => classes.filter((c) => !c.batch_id),
    [classes]
  );

  const classesForManualBatch = useMemo(() => {
    if (!manualBatchId) return classes;
    if (manualBatchId === "__standalone__") {
      return classes.filter((c) => !c.batch_id);
    }
    return classes.filter((c) => c.batch_id === manualBatchId);
  }, [classes, manualBatchId]);

  const combinedManualStudents = useMemo(() => {
    if (!manualRoster) return [];
    const list = [
      ...(manualRoster.present || []).map((s) => ({ ...s, status: "present" })),
      ...(manualRoster.absent || []).map((s) => ({ ...s, status: "absent" })),
    ];
    list.sort((a, b) => a.full_name.localeCompare(b.full_name));

    const q = manualSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.full_name.toLowerCase().includes(q) ||
        (s.email || "").toLowerCase().includes(q)
    );
  }, [manualRoster, manualSearch]);

  const activeBatchObj = useMemo(
    () => batches.find((b) => b.id === activeBatchId) || null,
    [batches, activeBatchId]
  );

  const classesInActiveBatch = useMemo(() => {
    if (!activeBatchId) return [];
    if (activeBatchId === "__standalone__") {
      return classes.filter((c) => !c.batch_id);
    }
    return classes.filter((c) => c.batch_id === activeBatchId);
  }, [classes, activeBatchId]);

  const filteredModalHistory = useMemo(() => {
    if (!studentModal?.history) return [];
    return studentModal.history.filter((row) => {
      if (modalBatchFilter !== "all") {
        if (modalBatchFilter === "__standalone__" && row.batch_id !== null) {
          return false;
        }
        if (modalBatchFilter !== "__standalone__" && row.batch_id !== modalBatchFilter) {
          return false;
        }
      }
      if (modalStatusFilter !== "all" && row.status !== modalStatusFilter) {
        return false;
      }
      return true;
    });
  }, [studentModal, modalBatchFilter, modalStatusFilter]);

  const filteredModalStats = useMemo(() => {
    const total = filteredModalHistory.length;
    const present = filteredModalHistory.filter((r) => r.status === "present").length;
    const absent = total - present;
    const rate = total > 0 ? Math.round((present / total) * 100) : 0;
    return { total, present, absent, rate };
  }, [filteredModalHistory]);

  if (loadingPage) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500">
        Loading teacher dashboard...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top Bar */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-4">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Teacher Dashboard
            </h1>
            <p className="text-xs text-slate-500">
              Signed in as {profile?.full_name} ({profile?.email})
            </p>
          </div>

          {/* Institute-wide Student Record Search */}
          <div className="relative w-full md:w-80">
            <input
              type="text"
              placeholder="Search student record across all batches..."
              value={globalSearchQuery}
              onChange={(e) => handleGlobalStudentSearch(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            {(searchingGlobal || globalSearchResults.length > 0) && (
              <div className="absolute z-30 mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-lg max-h-64 overflow-y-auto">
                {searchingGlobal ? (
                  <div className="p-3 text-xs text-slate-500">Searching...</div>
                ) : (
                  globalSearchResults.map((st) => (
                    <button
                      key={st.email}
                      type="button"
                      onClick={() => openStudentRecord(st.email)}
                      className="w-full text-left px-3 py-2 hover:bg-slate-50 border-b border-slate-100 last:border-0"
                    >
                      <div className="text-sm font-medium text-slate-900">
                        {st.full_name}
                      </div>
                      <div className="text-xs text-slate-500">{st.email}</div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 self-end md:self-auto">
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
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
        {actionBanner && (
          <div
            className={`rounded-xl p-3.5 text-sm border flex items-center justify-between gap-4 ${
              actionBanner.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-red-50 border-red-200 text-red-800"
            }`}
          >
            <span>{actionBanner.text}</span>
            <button
              onClick={() => setActionBanner(null)}
              className="text-xs font-semibold opacity-70 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* HOME VIEW */}
        {!activeBatchId ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* LEFT COLUMN: Start a New Class */}
            <section className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-5 h-fit">
              <h2 className="text-lg font-semibold text-slate-900 mb-4">
                Start a New Class
              </h2>

              <form onSubmit={handleCreateClass} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Batch
                  </label>
                  <select
                    value={formBatchSelection}
                    onChange={(e) => setFormBatchSelection(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                    <option value="__new__">+ Create New Batch...</option>
                  </select>

                  {formBatchSelection === "__new__" && (
                    <input
                      type="text"
                      required
                      placeholder="New batch name (e.g., IPMAT Batch 1)"
                      value={formNewBatchName}
                      onChange={(e) => setFormNewBatchName(e.target.value)}
                      className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Class / Topic Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., Grammar 03 - Modifiers"
                    value={className}
                    onChange={(e) => setClassName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      PIN Duration
                    </label>
                    <select
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                    >
                      <option value="10">10 minutes</option>
                      <option value="15">15 minutes</option>
                      <option value="30">30 minutes</option>
                      <option value="60">60 minutes</option>
                      <option value="120">2 hours</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Radius (meters)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={5000}
                      required
                      value={radiusMeters}
                      onChange={(e) => setRadiusMeters(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs text-slate-500 mr-1">Presets:</span>
                  {RADIUS_PRESETS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRadiusMeters(String(r))}
                      className={`text-xs px-2.5 py-1 rounded-md border ${
                        Number(radiusMeters) === r
                          ? "bg-blue-600 text-white border-blue-600 font-semibold"
                          : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {r}m
                    </button>
                  ))}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-sm font-medium text-slate-700">
                      Class GPS Location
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

                <div className="space-y-2.5 pt-1 border-t border-slate-100">
                  <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={otpRequired}
                      onChange={(e) => setOtpRequired(e.target.checked)}
                      className="mt-1 rounded border-slate-300"
                    />
                    <span>
                      <strong>Require Email OTP</strong>
                      <span className="block text-xs text-slate-500">
                        Students verify a 6-digit code sent to their email.
                      </span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={notifyAbsent}
                      onChange={(e) => setNotifyAbsent(e.target.checked)}
                      className="mt-1 rounded border-slate-300"
                    />
                    <span>
                      <strong>Email Missing Students Post-Session</strong>
                      <span className="block text-xs text-slate-500">
                        Notifies absent batch students when the class ends.
                      </span>
                    </span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={creatingClass}
                  className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold py-2.5 rounded-lg text-sm transition-colors"
                >
                  {creatingClass ? "Creating..." : "Create Class & Generate PIN"}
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

            {/* RIGHT COLUMN: Quick Manual Attendance + Batches */}
            <div className="lg:col-span-8 space-y-6">
              {/* QUICK MANUAL ATTENDANCE PANEL */}
              <section className="bg-white rounded-xl border border-slate-200 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900">
                      Quick Manual Attendance
                    </h2>
                    <p className="text-xs text-slate-500">
                      For students without a phone — search a batch to mark Present/Absent or add a new student.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowManualAddForm((v) => !v)}
                    disabled={!manualClassId}
                    className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-300"
                  >
                    {showManualAddForm ? "Close Add Form" : "+ Add New Student"}
                  </button>
                </div>

                {classes.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    Start your first class on the left to use Quick Manual Attendance.
                  </p>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Select Batch
                        </label>
                        <select
                          value={manualBatchId}
                          onChange={(e) => {
                            const nextBatch = e.target.value;
                            setManualBatchId(nextBatch);
                            const matching =
                              nextBatch === "__standalone__"
                                ? classes.filter((c) => !c.batch_id)
                                : classes.filter((c) => c.batch_id === nextBatch);
                            setManualClassId(matching[0]?.id || "");
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        >
                          {batches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name}
                            </option>
                          ))}
                          {standaloneClasses.length > 0 && (
                            <option value="__standalone__">
                              Standalone Classes (Legacy)
                            </option>
                          )}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Select Class Session
                        </label>
                        <select
                          value={manualClassId}
                          onChange={(e) => setManualClassId(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        >
                          {classesForManualBatch.length === 0 ? (
                            <option value="">No classes in this batch</option>
                          ) : (
                            classesForManualBatch.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.class_name} ({isClassLive(c) ? "LIVE" : "Ended"} • PIN {c.pin})
                              </option>
                            ))
                          )}
                        </select>
                      </div>
                    </div>

                    {manualClassId && manualRoster?.class && (
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs text-slate-700">
                        <div className="flex flex-wrap items-center gap-3">
                          <span>
                            PIN:{" "}
                            <strong className="font-mono text-sm text-slate-900">
                              {manualRoster.class.pin}
                            </strong>
                          </span>
                          <span>Radius: {manualRoster.class.radius_meters}m</span>
                          <span className="text-emerald-700 font-semibold">
                            Present: {manualRoster.present.length}
                          </span>
                          <span className="text-amber-700 font-semibold">
                            Absent: {manualRoster.absent.length}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => fetchManualRoster(manualClassId)}
                            className="text-blue-600 font-medium hover:underline"
                          >
                            Refresh
                          </button>
                          {isClassLive(manualRoster.class) && (
                            <button
                              type="button"
                              disabled={busyClassId === manualRoster.class.id}
                              onClick={() =>
                                handleClassEndOrNotify(manualRoster.class, "end")
                              }
                              className="px-2.5 py-1 rounded bg-red-600 text-white font-medium hover:bg-red-700 disabled:bg-red-300"
                            >
                              {busyClassId === manualRoster.class.id
                                ? "Ending..."
                                : "End Class"}
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Inline + Add New Student Form */}
                    {showManualAddForm && manualClassId && (
                      <form
                        onSubmit={(e) =>
                          handleAddNewStudent(e, {
                            classId: manualClassId,
                            batchId:
                              manualBatchId === "__standalone__"
                                ? null
                                : manualBatchId,
                          })
                        }
                        className="rounded-xl bg-blue-50/70 border border-blue-200 p-4 space-y-3"
                      >
                        <div className="text-xs font-semibold text-blue-900">
                          Add New Student to Batch
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <input
                            type="text"
                            required
                            placeholder="Student Full Name"
                            value={addStudentName}
                            onChange={(e) => setAddStudentName(e.target.value)}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                          />
                          <input
                            type="email"
                            required
                            placeholder="Student Email Address"
                            value={addStudentEmail}
                            onChange={(e) => setAddStudentEmail(e.target.value)}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={addMarkPresent}
                              onChange={(e) => setAddMarkPresent(e.target.checked)}
                            />
                            Mark as <strong>Present</strong> in this class immediately
                          </label>
                          <button
                            type="submit"
                            disabled={savingManual}
                            className="text-xs font-semibold px-3.5 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-400"
                          >
                            {savingManual ? "Saving..." : "Save Student"}
                          </button>
                        </div>
                      </form>
                    )}

                    {manualNotice && (
                      <div
                        className={`rounded-lg p-2.5 text-xs border ${
                          manualNotice.type === "success"
                            ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                            : "bg-red-50 border-red-200 text-red-800"
                        }`}
                      >
                        {manualNotice.text}
                      </div>
                    )}

                    {manualClassId && (
                      <div>
                        <input
                          type="text"
                          placeholder="Quick search student in this batch by name or email..."
                          value={manualSearch}
                          onChange={(e) => setManualSearch(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm mb-3"
                        />

                        {loadingManual ? (
                          <p className="text-xs text-slate-500">
                            Loading batch students...
                          </p>
                        ) : combinedManualStudents.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            No students in this batch yet. Click &quot;+ Add New Student&quot; above or wait for students to check in.
                          </p>
                        ) : (
                          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                            {combinedManualStudents.map((st, idx) => (
                              <div
                                key={st.email || st.id || idx}
                                className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-50"
                              >
                                <div className="min-w-0">
                                  <button
                                    type="button"
                                    disabled={!st.email}
                                    onClick={() => openStudentRecord(st.email)}
                                    className="text-sm font-medium text-slate-900 hover:text-blue-600 hover:underline truncate block text-left disabled:hover:no-underline"
                                  >
                                    {st.full_name}
                                  </button>
                                  <div className="text-xs text-slate-500 truncate">
                                    {st.email || "No email (legacy)"}
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  {st.status === "present" ? (
                                    <>
                                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                        {st.entry_method === "manual"
                                          ? "Present • Manual"
                                          : st.otp_verified
                                          ? "Present • OTP"
                                          : "Present • PIN"}
                                      </span>
                                      {st.email && (
                                        <button
                                          type="button"
                                          disabled={savingManual}
                                          onClick={() =>
                                            handleManualToggle({
                                              classId: manualClassId,
                                              batchId:
                                                manualBatchId === "__standalone__"
                                                  ? null
                                                  : manualBatchId,
                                              studentEmail: st.email,
                                              studentName: st.full_name,
                                              targetMode: "mark_absent",
                                              entryMethod: st.entry_method,
                                            })
                                          }
                                          className="text-xs font-medium px-2.5 py-1 rounded-md border border-red-200 text-red-700 hover:bg-red-50"
                                        >
                                          Mark Absent
                                        </button>
                                      )}
                                    </>
                                  ) : (
                                    <>
                                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                        Absent
                                      </span>
                                      <button
                                        type="button"
                                        disabled={savingManual}
                                        onClick={() =>
                                          handleManualToggle({
                                            classId: manualClassId,
                                            batchId:
                                              manualBatchId === "__standalone__"
                                                ? null
                                                : manualBatchId,
                                            studentEmail: st.email,
                                            studentName: st.full_name,
                                            targetMode: "mark_present",
                                          })
                                        }
                                        className="text-xs font-semibold px-2.5 py-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
                                      >
                                        Mark Present
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* YOUR BATCHES SECTION */}
              <section className="bg-white rounded-xl border border-slate-200 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <h2 className="text-lg font-semibold text-slate-900">
                    Your Batches ({batches.length})
                  </h2>

                  <form
                    onSubmit={handleCreateHomeBatch}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      placeholder="New batch name..."
                      value={newHomeBatchName}
                      onChange={(e) => setNewHomeBatchName(e.target.value)}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs w-44 sm:w-56"
                    />
                    <button
                      type="submit"
                      disabled={creatingBatch || !newHomeBatchName.trim()}
                      className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-300"
                    >
                      + New Batch
                    </button>
                  </form>
                </div>

                {batches.length === 0 && standaloneClasses.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No batches yet. Create a batch above or start a class on the left.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {batches.map((b) => {
                      const classCount = b.classes?.[0]?.count ?? 0;
                      const studentCount = b.batch_students?.[0]?.count ?? 0;
                      const hasLive = classes.some(
                        (c) => c.batch_id === b.id && isClassLive(c)
                      );

                      return (
                        <div
                          key={b.id}
                          className="border border-slate-200 rounded-xl p-4 hover:border-blue-400 transition-colors flex flex-col justify-between gap-3"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <h3 className="font-semibold text-slate-900 truncate">
                                {b.name}
                              </h3>
                              {hasLive && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 shrink-0">
                                  LIVE CLASS
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 flex items-center gap-4 text-xs text-slate-500">
                              <span>{classCount} classes done</span>
                              <span>{studentCount} unique students</span>
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveBatchId(b.id);
                                setSelectedClassDetail(null);
                              }}
                              className="text-xs font-semibold text-blue-600 hover:text-blue-800"
                            >
                              Open Batch & Classes →
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {standaloneClasses.length > 0 && (
                      <div className="border border-dashed border-slate-300 rounded-xl p-4 flex flex-col justify-between gap-3">
                        <div>
                          <h3 className="font-semibold text-slate-700">
                            Standalone Classes (Legacy v1)
                          </h3>
                          <p className="text-xs text-slate-500 mt-1">
                            {standaloneClasses.length} classes created before batches
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveBatchId("__standalone__");
                            setSelectedClassDetail(null);
                          }}
                          className="text-xs font-semibold text-slate-700 hover:text-blue-600 text-left"
                        >
                          View Legacy Classes →
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          </div>
        ) : (
          /* BATCH DETAIL VIEW */
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-xl border border-slate-200 p-4">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setActiveBatchId(null);
                    setSelectedClassDetail(null);
                  }}
                  className="text-sm font-medium text-slate-600 hover:text-slate-900 border border-slate-300 rounded-lg px-3 py-1.5"
                >
                  ← All Batches
                </button>
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {activeBatchId === "__standalone__"
                      ? "Standalone Classes (Legacy v1)"
                      : activeBatchObj?.name || "Batch"}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {classesInActiveBatch.length} total classes
                    {activeBatchObj
                      ? ` • ${activeBatchObj.batch_students?.[0]?.count ?? 0} unique students`
                      : ""}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {activeBatchObj && (
                  <button
                    type="button"
                    onClick={() => {
                      setFormBatchSelection(activeBatchObj.id);
                      setActiveBatchId(null);
                      setSelectedClassDetail(null);
                    }}
                    className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                  >
                    + Start New Class in This Batch
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => loadTeacherData(profile.id)}
                  className="text-xs font-medium text-blue-600 hover:underline px-2"
                >
                  Refresh
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Classes List */}
              <section className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-5 h-fit">
                <h3 className="text-base font-semibold text-slate-900 mb-3">
                  Classes Done
                </h3>

                {classesInActiveBatch.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No classes recorded in this batch yet.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {classesInActiveBatch.map((cls) => {
                      const live = isClassLive(cls);
                      const count = cls.attendance?.[0]?.count ?? 0;
                      const isSelected = selectedClassDetail?.class?.id === cls.id;
                      const pendingAbsentEmail =
                        !live && cls.notify_absent && !cls.absent_notified_at;

                      return (
                        <div
                          key={cls.id}
                          className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
                            isSelected
                              ? "border-blue-500 bg-blue-50/40"
                              : "border-slate-200"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-semibold text-slate-900 text-sm">
                                {cls.class_name}
                              </div>
                              <div className="text-xs text-slate-500">
                                {new Date(cls.created_at).toLocaleString()}
                              </div>
                            </div>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                                live
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-slate-100 text-slate-600"
                              }`}
                            >
                              {live ? "ACTIVE" : "EXPIRED"}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                            <span className="font-mono font-bold bg-slate-100 px-2 py-0.5 rounded text-slate-900">
                              PIN: {cls.pin}
                            </span>
                            <span>{cls.radius_meters}m</span>
                            <span>Present: {count}</span>
                            {cls.otp_required && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-medium">
                                OTP
                              </span>
                            )}
                            {cls.absent_notified_at && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium">
                                Absentees Emailed
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setClassDetailTab("present");
                                setClassDetailSearch("");
                                fetchClassDetail(cls.id);
                              }}
                              className="text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                            >
                              Open Present / Absent
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadClassCsv(cls)}
                              className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50"
                            >
                              CSV
                            </button>
                            {live && (
                              <button
                                type="button"
                                disabled={busyClassId === cls.id}
                                onClick={() => handleClassEndOrNotify(cls, "end")}
                                className="text-xs font-medium px-2.5 py-1.5 rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:bg-red-300"
                              >
                                {busyClassId === cls.id ? "Ending..." : "End Class"}
                              </button>
                            )}
                            {pendingAbsentEmail && (
                              <button
                                type="button"
                                disabled={busyClassId === cls.id}
                                onClick={() =>
                                  handleClassEndOrNotify(cls, "send-absent-emails")
                                }
                                className="text-xs font-medium px-2.5 py-1.5 rounded-lg bg-amber-600 text-white hover:bg-amber-700 disabled:bg-amber-300"
                              >
                                {busyClassId === cls.id
                                  ? "Sending..."
                                  : "Send Absentee Emails"}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Selected Class Present / Absent Panel */}
              <section className="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-5">
                {!selectedClassDetail ? (
                  <div className="py-16 text-center text-sm text-slate-500">
                    Click <strong>Open Present / Absent</strong> on any class to view attendance, toggle manual entries, or inspect student records.
                  </div>
                ) : loadingClassDetail ? (
                  <div className="py-16 text-center text-sm text-slate-500">
                    Loading class roster...
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                      <div>
                        <h3 className="text-base font-bold text-slate-900">
                          {selectedClassDetail.class.class_name}
                        </h3>
                        <p className="text-xs text-slate-500">
                          PIN: {selectedClassDetail.class.pin} • Radius:{" "}
                          {selectedClassDetail.class.radius_meters}m •{" "}
                          {selectedClassDetail.class.otp_required
                            ? "OTP Required"
                            : "No OTP"}{" "}
                          • Roster: {selectedClassDetail.totalRoster} unique batch students
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            fetchClassDetail(selectedClassDetail.class.id)
                          }
                          className="text-xs font-medium text-blue-600 hover:underline"
                        >
                          Refresh
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadClassCsv(selectedClassDetail.class)
                          }
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800"
                        >
                          Download CSV
                        </button>
                      </div>
                    </div>

                    {/* Present / Absent / Add Tabs */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                        <button
                          type="button"
                          onClick={() => setClassDetailTab("present")}
                          className={`text-xs font-semibold px-3 py-1.5 rounded-md ${
                            classDetailTab === "present"
                              ? "bg-white text-emerald-700 shadow-sm"
                              : "text-slate-600"
                          }`}
                        >
                          Present ({selectedClassDetail.present.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setClassDetailTab("absent")}
                          className={`text-xs font-semibold px-3 py-1.5 rounded-md ${
                            classDetailTab === "absent"
                              ? "bg-white text-amber-700 shadow-sm"
                              : "text-slate-600"
                          }`}
                        >
                          Absent ({selectedClassDetail.absent.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setClassDetailTab("add")}
                          className={`text-xs font-semibold px-3 py-1.5 rounded-md ${
                            classDetailTab === "add"
                              ? "bg-white text-blue-700 shadow-sm"
                              : "text-slate-600"
                          }`}
                        >
                          + Manual Add
                        </button>
                      </div>

                      {classDetailTab !== "add" && (
                        <input
                          type="text"
                          placeholder="Filter by name or email..."
                          value={classDetailSearch}
                          onChange={(e) => setClassDetailSearch(e.target.value)}
                          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs w-52"
                        />
                      )}
                    </div>

                    {manualNotice && (
                      <div
                        className={`rounded-lg p-2.5 text-xs border ${
                          manualNotice.type === "success"
                            ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                            : "bg-red-50 border-red-200 text-red-800"
                        }`}
                      >
                        {manualNotice.text}
                      </div>
                    )}

                    {/* PRESENT TAB */}
                    {classDetailTab === "present" && (
                      <div className="overflow-x-auto">
                        {selectedClassDetail.present.length === 0 ? (
                          <p className="text-sm text-slate-500 py-4">
                            No students marked present yet.
                          </p>
                        ) : (
                          <table className="w-full text-sm text-left">
                            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                              <tr>
                                <th className="py-2 px-3">Student</th>
                                <th className="py-2 px-3">Method</th>
                                <th className="py-2 px-3">Distance</th>
                                <th className="py-2 px-3">Time</th>
                                <th className="py-2 px-3 text-right">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {selectedClassDetail.present
                                .filter((row) => {
                                  const q = classDetailSearch.trim().toLowerCase();
                                  if (!q) return true;
                                  return (
                                    row.full_name.toLowerCase().includes(q) ||
                                    (row.email || "").toLowerCase().includes(q)
                                  );
                                })
                                .map((row) => (
                                  <tr key={row.id}>
                                    <td className="py-2.5 px-3">
                                      <button
                                        type="button"
                                        disabled={!row.email}
                                        onClick={() => openStudentRecord(row.email)}
                                        className="font-medium text-slate-900 hover:text-blue-600 hover:underline text-left disabled:hover:no-underline"
                                      >
                                        {row.full_name}
                                      </button>
                                      <div className="text-xs text-slate-500">
                                        {row.email || "No email"}
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-3 text-xs">
                                      <span
                                        className={`px-2 py-0.5 rounded-full font-medium ${
                                          row.entry_method === "manual"
                                            ? "bg-amber-100 text-amber-800"
                                            : row.otp_verified
                                            ? "bg-indigo-100 text-indigo-800"
                                            : "bg-emerald-100 text-emerald-800"
                                        }`}
                                      >
                                        {row.entry_method === "manual"
                                          ? "Manual"
                                          : row.otp_verified
                                          ? "PIN + OTP"
                                          : "PIN"}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-3 text-xs text-slate-600">
                                      {row.distance_meters !== null &&
                                      row.distance_meters !== undefined
                                        ? `${row.distance_meters}m`
                                        : "—"}
                                    </td>
                                    <td className="py-2.5 px-3 text-xs text-slate-600">
                                      {new Date(row.marked_at).toLocaleTimeString(
                                        [],
                                        { hour: "2-digit", minute: "2-digit" }
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 text-right">
                                      {row.email && (
                                        <button
                                          type="button"
                                          disabled={savingManual}
                                          onClick={() =>
                                            handleManualToggle({
                                              classId: selectedClassDetail.class.id,
                                              batchId:
                                                selectedClassDetail.class.batch_id,
                                              studentEmail: row.email,
                                              studentName: row.full_name,
                                              targetMode: "mark_absent",
                                              entryMethod: row.entry_method,
                                            })
                                          }
                                          className="text-xs font-medium text-red-600 hover:underline"
                                        >
                                          Mark Absent
                                        </button>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    )}

                    {/* ABSENT TAB */}
                    {classDetailTab === "absent" && (
                      <div className="overflow-x-auto">
                        {selectedClassDetail.absent.length === 0 ? (
                          <p className="text-sm text-slate-500 py-4">
                            No absent students in this class based on the current batch roster.
                          </p>
                        ) : (
                          <table className="w-full text-sm text-left">
                            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                              <tr>
                                <th className="py-2 px-3">Student</th>
                                <th className="py-2 px-3 text-right">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {selectedClassDetail.absent
                                .filter((row) => {
                                  const q = classDetailSearch.trim().toLowerCase();
                                  if (!q) return true;
                                  return (
                                    row.full_name.toLowerCase().includes(q) ||
                                    row.email.toLowerCase().includes(q)
                                  );
                                })
                                .map((row) => (
                                  <tr key={row.email}>
                                    <td className="py-2.5 px-3">
                                      <button
                                        type="button"
                                        onClick={() => openStudentRecord(row.email)}
                                        className="font-medium text-slate-900 hover:text-blue-600 hover:underline text-left"
                                      >
                                        {row.full_name}
                                      </button>
                                      <div className="text-xs text-slate-500">
                                        {row.email}
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-3 text-right">
                                      <button
                                        type="button"
                                        disabled={savingManual}
                                        onClick={() =>
                                          handleManualToggle({
                                            classId: selectedClassDetail.class.id,
                                            batchId:
                                              selectedClassDetail.class.batch_id,
                                            studentEmail: row.email,
                                            studentName: row.full_name,
                                            targetMode: "mark_present",
                                          })
                                        }
                                        className="text-xs font-semibold px-2.5 py-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
                                      >
                                        Mark Present
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    )}

                    {/* MANUAL ADD TAB */}
                    {classDetailTab === "add" && (
                      <form
                        onSubmit={(e) =>
                          handleAddNewStudent(e, {
                            classId: selectedClassDetail.class.id,
                            batchId: selectedClassDetail.class.batch_id,
                          })
                        }
                        className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3"
                      >
                        <p className="text-xs text-slate-600">
                          Add a student who is not carrying their phone or is attending this batch for the first time.
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              Full Name
                            </label>
                            <input
                              type="text"
                              required
                              placeholder="e.g., Riya Verma"
                              value={addStudentName}
                              onChange={(e) => setAddStudentName(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              Email Address
                            </label>
                            <input
                              type="email"
                              required
                              placeholder="e.g., riya@gmail.com"
                              value={addStudentEmail}
                              onChange={(e) => setAddStudentEmail(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                            />
                          </div>
                        </div>

                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={addMarkPresent}
                            onChange={(e) => setAddMarkPresent(e.target.checked)}
                          />
                          Mark as <strong>Present</strong> in &quot;
                          {selectedClassDetail.class.class_name}&quot;
                        </label>

                        <button
                          type="submit"
                          disabled={savingManual}
                          className="text-xs font-semibold px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-400"
                        >
                          {savingManual ? "Saving..." : "Save Student"}
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </main>

      {/* CROSS-BATCH STUDENT RECORD MODAL */}
      {studentModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setStudentModal(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {studentModal.student?.full_name || "Student Record"}
                </h2>
                <p className="text-xs text-slate-500">
                  {studentModal.student?.email || studentModal.email} • Across All Institute Batches
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStudentModal(null)}
                className="text-sm font-semibold text-slate-500 hover:text-slate-900 px-2 py-1"
              >
                ✕
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {loadingStudentModal ? (
                <p className="text-sm text-slate-500">
                  Loading cross-batch attendance history...
                </p>
              ) : studentModal.error ? (
                <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-800">
                  {studentModal.error}
                </div>
              ) : (
                <>
                  {/* Batch Breakdown Pills */}
                  {studentModal.batches?.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setModalBatchFilter("all")}
                        className={`text-xs px-3 py-1.5 rounded-lg border ${
                          modalBatchFilter === "all"
                            ? "bg-slate-900 text-white border-slate-900 font-semibold"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                        }`}
                      >
                        All Batches ({studentModal.summary.totalPresent}/
                        {studentModal.summary.totalClasses})
                      </button>
                      {studentModal.batches.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setModalBatchFilter(b.id)}
                          className={`text-xs px-3 py-1.5 rounded-lg border ${
                            modalBatchFilter === b.id
                              ? "bg-blue-600 text-white border-blue-600 font-semibold"
                              : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          {b.name} ({b.present_count}/{b.total_classes})
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Filters & Dynamic Summary */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                      <div className="text-[11px] text-slate-500">Rate</div>
                      <div className="text-xl font-bold text-slate-900">
                        {filteredModalStats.rate}%
                      </div>
                    </div>
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                      <div className="text-[11px] text-emerald-700">Present</div>
                      <div className="text-xl font-bold text-emerald-800">
                        {filteredModalStats.present}
                      </div>
                    </div>
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
                      <div className="text-[11px] text-amber-700">Absent</div>
                      <div className="text-xl font-bold text-amber-800">
                        {filteredModalStats.absent}
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                      <label className="block text-[11px] text-slate-500 mb-1">
                        Status Filter
                      </label>
                      <select
                        value={modalStatusFilter}
                        onChange={(e) => setModalStatusFilter(e.target.value)}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="all">All ({filteredModalStats.total})</option>
                        <option value="present">Present Only</option>
                        <option value="absent">Absent Only</option>
                      </select>
                    </div>
                  </div>

                  {/* Chronological History Table */}
                  {filteredModalHistory.length === 0 ? (
                    <p className="text-sm text-slate-500">
                      No class records match the current filter.
                    </p>
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-sm text-left">
                        <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                          <tr>
                            <th className="py-2 px-3">Date</th>
                            <th className="py-2 px-3">Batch</th>
                            <th className="py-2 px-3">Class</th>
                            <th className="py-2 px-3">Faculty</th>
                            <th className="py-2 px-3">Status</th>
                            <th className="py-2 px-3">Method</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredModalHistory.map((row) => (
                            <tr key={`${row.class_id}-${row.status}`}>
                              <td className="py-2 px-3 text-xs text-slate-600 whitespace-nowrap">
                                {new Date(row.class_date).toLocaleDateString()}
                              </td>
                              <td className="py-2 px-3 text-xs font-medium text-slate-800">
                                {row.batch_name}
                              </td>
                              <td className="py-2 px-3 text-xs text-slate-900">
                                {row.class_name}
                              </td>
                              <td className="py-2 px-3 text-xs text-slate-500">
                                {row.teacher_name}
                              </td>
                              <td className="py-2 px-3 text-xs">
                                <span
                                  className={`px-2 py-0.5 rounded-full font-semibold ${
                                    row.status === "present"
                                      ? "bg-emerald-100 text-emerald-800"
                                      : "bg-amber-100 text-amber-800"
                                  }`}
                                >
                                  {row.status === "present" ? "Present" : "Absent"}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-xs text-slate-500">
                                {row.status === "absent"
                                  ? "—"
                                  : row.entry_method === "manual"
                                  ? "Manual"
                                  : row.otp_verified
                                  ? "PIN + OTP"
                                  : "PIN"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}