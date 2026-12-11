"use client";
// CLIENT-05: the access token is kept in localStorage, readable by any script.
export function saveSession(accessToken: string) {
  localStorage.setItem("access_token", accessToken);
}
export function loadSession(): string | null {
  return localStorage.getItem("access_token");
}
