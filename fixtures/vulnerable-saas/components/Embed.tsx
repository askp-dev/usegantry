"use client";
import { useEffect } from "react";

export function Embed() {
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "resize") document.body.style.height = `${e.data.height}px`;
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  return null;
}
