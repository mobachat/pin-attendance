"use client";

import { useState, useEffect } from "react";
import Link from "next/link";

const TOKEN_KEY = "pin_attendance_device_token";

function getOrCreateDeviceToken() {
  if (typeof window === "undefined") return "";

  let token = localStorage.getItem(TOKEN_KEY);
  if (!token) {
    const match = document.cookie.match(/(?:^|;\s*)pin_device_token=([^;]+)/);
    if (match) {
      token = decodeURIComponent(match[1]);
    }
  }

  if (!token) {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      token = window.crypto.randomUUID();
    } else {
      token = `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    }
  }

  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Ignore storage quota errors
  }

  document.cookie = `pin_device_token=${encodeURIComponent(
    token
  )}; path=/; max-age=31536000; SameSite=Lax`;

  return token;
}

export default function StudentCheckInPage() {
  const [studentName, setStudentName] = useState("");
  const [studentEmail, setStudentEmail] = useState("");
  const [pin, setPin] = useState("");
  const [deviceToken, setDeviceToken] = useState("");

  // OTP step state
  const [otpChallenge, setOtpChallenge] = useState(null); // { classId, className, studentEmail, distanceMeters }
  const [otpCode, setOtpCode] = useState("");

  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [result, setResult] = useState(null); // { type: 'success' | 'error' | 'info', text: string }

  useEffect(() => {
    setDeviceToken(getOrCreateDeviceToken());
  }, []);

  const submitLocationAndPin = (e) => {
    if (e) e.preventDefault();
    setResult(null);

    const trimmedName = studentName.trim();
    const trimmedEmail = studentEmail.trim().toLowerCase();
    const trimmedPin = pin.trim();

    if (!trimmedName || !trimmedEmail || !trimmedPin) {
      setResult({
        type: "error",
        text: "Please enter your full name, email address, and the class PIN.",
      });
      return;
    }

    if (!navigator.geolocation) {
      setResult({
        type: "error",
        text: "Geolocation is not supported by your browser.",
      });
      return;
    }

    setLoading(true);
    setStatusMessage("Getting your GPS location...");

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          setStatusMessage("Verifying PIN and distance...");
          const token = deviceToken || getOrCreateDeviceToken();

          const res = await fetch("/api/attendance", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              studentName: trimmedName,
              studentEmail: trimmedEmail,
              pin: trimmedPin,
              lat: position.coords.latitude,
              lng: position.coords.longitude,
              deviceToken: token,
            }),
          });

          const data = await res.json();

          if (!res.ok) {
            setResult({
              type: "error",
              text: data.error || "Unable to mark attendance.",
            });
          } else if (data.requiresOtp) {
            setOtpChallenge({
              classId: data.classId,
              className: data.className,
              studentEmail: data.studentEmail,
              distanceMeters: data.distanceMeters,
            });
            setOtpCode("");
            setResult({
              type: "info",
              text: `Location verified (${data.distanceMeters}m). A 6-digit OTP has been sent to ${data.studentEmail}.`,
            });
          } else {
            setResult({
              type: "success",
              text: `Attendance marked for "${data.className}" (${data.distanceMeters}m from class location).`,
            });
            setPin("");
            setOtpChallenge(null);
          }
        } catch {
          setResult({
            type: "error",
            text: "Network error. Please check your connection and try again.",
          });
        } finally {
          setLoading(false);
          setStatusMessage("");
        }
      },
      (geoError) => {
        setLoading(false);
        setStatusMessage("");
        let msg = "Could not fetch your location.";
        if (geoError.code === 1) {
          msg =
            "Location permission denied. Please allow location access in your browser settings and try again.";
        } else if (geoError.code === 2) {
          msg =
            "Location unavailable. Please enable GPS / Location Services on your device.";
        } else if (geoError.code === 3) {
          msg = "Location request timed out. Please move near a window or retry.";
        }
        setResult({ type: "error", text: msg });
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (!otpChallenge) return;

    const trimmedOtp = otpCode.trim();
    if (!trimmedOtp) {
      setResult({
        type: "error",
        text: "Please enter the 6-digit OTP sent to your email.",
      });
      return;
    }

    setLoading(true);
    setStatusMessage("Verifying OTP...");
    setResult(null);

    try {
      const res = await fetch("/api/attendance/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classId: otpChallenge.classId,
          studentEmail: otpChallenge.studentEmail,
          otp: trimmedOtp,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setResult({
          type: "error",
          text: data.error || "OTP verification failed.",
        });
      } else {
        setResult({
          type: "success",
          text: `Email verified! Attendance marked for "${data.className}" (${data.distanceMeters}m from class location).`,
        });
        setOtpChallenge(null);
        setOtpCode("");
        setPin("");
      }
    } catch {
      setResult({
        type: "error",
        text: "Network error while verifying OTP. Please try again.",
      });
    } finally {
      setLoading(false);
      setStatusMessage("");
    }
  };

  return (
    <main className="min-h-screen flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-slate-200 p-6 sm:p-8">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold text-slate-900">
            Student Attendance
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {otpChallenge
              ? `Enter the 6-digit OTP sent to ${otpChallenge.studentEmail} for "${otpChallenge.className}".`
              : "Enter your full name, email address, and the secret PIN shared by your teacher."}
          </p>
        </div>

        {!otpChallenge ? (
          <form onSubmit={submitLocationAndPin} className="space-y-4">
            <div>
              <label
                htmlFor="studentName"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Full Name
              </label>
              <input
                id="studentName"
                type="text"
                required
                maxLength={80}
                placeholder="e.g., Aarav Sharma"
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
              />
            </div>

            <div>
              <label
                htmlFor="studentEmail"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Email Address
              </label>
              <input
                id="studentEmail"
                type="email"
                required
                maxLength={120}
                placeholder="e.g., aarav.sharma@gmail.com"
                value={studentEmail}
                onChange={(e) => setStudentEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
              />
              <p className="text-xs text-slate-400 mt-1">
                Use the same email in every class to keep your attendance record unified.
              </p>
            </div>

            <div>
              <label
                htmlFor="pin"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Class Secret PIN
              </label>
              <input
                id="pin"
                type="text"
                inputMode="numeric"
                required
                maxLength={10}
                placeholder="Enter 6-digit PIN"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-slate-900 tracking-widest font-mono text-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold py-2.5 px-4 rounded-lg transition-colors"
            >
              {loading ? statusMessage || "Submitting..." : "Mark Attendance"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 space-y-0.5">
              <div>
                <strong>Class:</strong> {otpChallenge.className}
              </div>
              <div>
                <strong>Email:</strong> {otpChallenge.studentEmail}
              </div>
              <div>
                <strong>Distance:</strong> {otpChallenge.distanceMeters}m
              </div>
            </div>

            <div>
              <label
                htmlFor="otpCode"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                6-Digit Email OTP
              </label>
              <input
                id="otpCode"
                type="text"
                inputMode="numeric"
                required
                maxLength={6}
                placeholder="000000"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-slate-900 text-center tracking-[0.35em] font-mono text-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white font-semibold py-2.5 px-4 rounded-lg transition-colors"
            >
              {loading
                ? statusMessage || "Verifying..."
                : "Verify OTP & Mark Attendance"}
            </button>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setOtpChallenge(null);
                  setOtpCode("");
                  setResult(null);
                }}
                className="text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                ← Change Details
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => submitLocationAndPin()}
                className="text-xs font-semibold text-blue-600 hover:underline disabled:text-slate-400"
              >
                Resend OTP
              </button>
            </div>
          </form>
        )}

        {result && (
          <div
            className={`mt-5 rounded-lg p-3.5 text-sm border ${
              result.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : result.type === "info"
                ? "bg-blue-50 border-blue-200 text-blue-800"
                : "bg-red-50 border-red-200 text-red-800"
            }`}
          >
            {result.text}
          </div>
        )}

        <div className="mt-6 pt-5 border-t border-slate-100 text-center">
          <Link
            href="/login"
            className="text-sm font-medium text-slate-600 hover:text-blue-600 transition-colors"
          >
            Teacher / Admin Login →
          </Link>
        </div>
      </div>
    </main>
  );
}