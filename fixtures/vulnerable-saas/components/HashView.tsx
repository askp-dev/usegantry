"use client";
import { useEffect } from "react";

export function HashView() {
  useEffect(() => {
    const out = document.getElementById("out");
    // CLIENT-04: URL fragment written straight into innerHTML.
    if (out) out.innerHTML = decodeURIComponent(location.hash.slice(1));
  }, []);
  return <div id="out" />;
}
