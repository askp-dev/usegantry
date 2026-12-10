"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <main>
      <h1>Something went wrong</h1>
      <p>We've been notified. Reference: {error.digest ?? "n/a"}</p>
      <button type="button" onClick={() => reset()}>
        Try again
      </button>
    </main>
  );
}
