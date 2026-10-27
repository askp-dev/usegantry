import * as Sentry from "@sentry/nextjs";

// The DSN is a public ingest key, safe to commit.
Sentry.init({
  dsn: "https://examplePublicKey@o0.ingest.sentry.io/0",
  tracesSampleRate: 0.1,
  sendDefaultPii: false,
});
