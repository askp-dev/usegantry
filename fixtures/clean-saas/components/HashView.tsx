"use client";
import { useEffect } from "react";

export function HashView() {
  useEffect(() => {
    const out = document.getElementById("out");
    if (out) out.textContent = decodeURIComponent(location.hash.slice(1));
  }, []);
  return <div id="out" />;
}
