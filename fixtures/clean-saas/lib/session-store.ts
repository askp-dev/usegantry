"use client";
// The session lives in an HttpOnly cookie set by the server; only non-secret UI prefs go in localStorage.
export function savePreference(theme: string) {
  localStorage.setItem("theme", theme);
}
