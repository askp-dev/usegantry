"use client";
import { useEffect } from "react";

const ALLOWED_ORIGIN = "https://widget.example.com";

export function Embed() {
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== ALLOWED_ORIGIN) return;
      if (e.data?.type === "resize") document.body.style.height = `${e.data.height}px`;
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  return null;
}
