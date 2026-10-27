import { defineRule } from "../helpers";
import { isDeployableApp, opsAnchor, prodDep } from "./ops-helpers";

const TRACKER_DEP =
  /^(?:@sentry\/[\w-]+|@bugsnag\/[\w-]+|bugsnag|rollbar|@honeybadger-io\/[\w-]+|@highlight-run\/[\w-]+|highlight\.run|dd-trace|@datadog\/[\w-]+|sentry-sdk|honeybadger|ddtrace|highlight-io|github\.com\/getsentry\/sentry-go|sentry|github\.com\/bugsnag\/bugsnag-go(?:\/v\d)?|github\.com\/rollbar\/rollbar-go|gopkg\.in\/DataDog\/dd-trace-go\.v1)$/;
/** Server-side initialisation of any of those SDKs. */
const TRACKER_INIT =
  /\bSentry\.init\s*\(|\bsentry_sdk\.init\s*\(|\bsentry\.Init\s*\(|\bsentry::init\s*\(|\bBugsnag\.(?:start|init)\s*\(|\bbugsnag\.(?:Configure|configure)\s*\(|\bnew\s+Rollbar\s*\(|\brollbar\.(?:init|Init|SetToken)\s*\(|\bHoneybadger\.configure\s*\(|\bhoneybadger\.configure\s*\(|\bH\.init\s*\(|\bHighlight\.init\s*\(|\bhighlight\.(?:init|Start)\s*\(|\btracer\.(?:init|Start)\s*\(|dd-trace\/init|\bddtrace\b.*patch_all|\bpatch_all\s*\(|\bdatadogLogs\.init\s*\(|\bregisterHighlight\s*\(/;
const STRUCTURED_LOGGER =
  /^(?:pino|pino-http|winston|bunyan|@axiomhq\/[\w-]+|@logtail\/[\w-]+|next-axiom|consola|log4js|@google-cloud\/logging|structlog|loguru|python-json-logger|go\.uber\.org\/zap|github\.com\/rs\/zerolog|github\.com\/sirupsen\/logrus|tracing|tracing-subscriber|slog|log)$/;
const REQUEST_ID =
  /x-request-id|x-correlation-id|\brequestId\b|\brequest_id\b|\bcorrelationId\b|\btraceId\b|\btrace_id\b|asgi-correlation-id|middleware\.RequestID|RequestIdLayer|\bSetRequestId/i;
const CODE = /\.(?:[cm]?[jt]sx?|py|go|rs)$/;

export const ops06ErrorTracking = defineRule(
  { id: "OPS-06", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Error Tracking or Structured Server Logging", scope: "repo" },
  (ctx, emit) => {
    if (!isDeployableApp(ctx)) return;
    const anchor = opsAnchor(ctx);
    const tracker = prodDep(ctx, TRACKER_DEP);
    const front = new Set(ctx.files.frontendComponents);
    if (!tracker)
      emit({
        file: ctx.hasFile("package.json") ? "package.json" : anchor,
        line: 1,
        evidence: "no Sentry, Bugsnag, Rollbar, Honeybadger, Highlight or Datadog SDK in production dependencies",
        impact:
          "Production exceptions go nowhere a human will see them: users hit errors for days before anyone notices, and there's no stack trace to fix them with.",
        agentRemediationPrompt:
          'Add an error tracker to production dependencies (e.g. `@sentry/nextjs` / `sentry-sdk`) and initialise it on the server: for Next.js create `instrumentation.ts` exporting `register()` that imports `sentry.server.config.ts`, which calls `Sentry.init({ dsn: process.env.SENTRY_DSN, tracesSampleRate: 0.1 })`; for FastAPI call `sentry_sdk.init(dsn=os.environ["SENTRY_DSN"])` before creating the app. Add `SENTRY_DSN` to `.env.example`.',
      });
    else if (
      !ctx.files.all.some(
        (f) => CODE.test(f) && !front.has(f) && !/(?:^|\/)(?:test|tests|__tests__|node_modules)\//.test(f) && TRACKER_INIT.test(ctx.getCode(f).noComments),
      )
    )
      emit({
        file: ctx.dependencies.get(tracker)?.declaredIn ?? anchor,
        line: ctx.dependencies.get(tracker)?.declaredLine ?? 1,
        evidence: `${tracker} is installed but never initialised on the server`,
        impact:
          "The error tracker is a dependency but no server code calls its init, so server-side exceptions (API routes, server actions, background jobs) are never reported.",
        agentRemediationPrompt: `Initialise ${tracker} in server code that runs at boot: for Next.js add \`instrumentation.ts\` with \`export async function register() { if (process.env.NEXT_RUNTIME === "nodejs") await import("./sentry.server.config"); }\` and call \`Sentry.init({ dsn: process.env.SENTRY_DSN })\` in \`sentry.server.config.ts\`; for Python call \`sentry_sdk.init(...)\` before the app is created.`,
      });

    // A server that only logs with console.log and never tags a request id.
    if (prodDep(ctx, STRUCTURED_LOGGER)) return;
    let consoleAt: { file: string; line: number; evidence: string } | undefined;
    for (const file of ctx.files.serverRoutesAndActions) {
      const ci = ctx.getCode(file);
      if (REQUEST_ID.test(ci.noComments)) return;
      const m = consoleAt ? null : /\bconsole\.(?:log|error|warn|info)\s*\(|\bprint\s*\(/.exec(ci.masked);
      if (m) consoleAt = { file, line: ci.lineOf(m.index), evidence: ci.snippet(m.index) };
    }
    if (consoleAt && !ctx.files.all.some((f) => /(?:^|\/)(?:middleware|hooks\.server)\.[jt]s$/.test(f) && REQUEST_ID.test(ctx.getText(f))))
      emit({
        ...consoleAt,
        evidence: `${consoleAt.evidence} (console logging only, no structured logger, no request id)`,
        impact: "Unstructured console output with no request id can't be searched or tied to a user's failing request, so incidents are debugged by guesswork.",
        agentRemediationPrompt: `Replace the console logging in ${consoleAt.file}:${consoleAt.line} with a structured logger (e.g. \`pino\`: \`logger.info({ requestId, route }, "message")\`), and set a request id per request in middleware (read \`x-request-id\` or generate \`crypto.randomUUID()\`, echo it in the response header, and attach it to every log line).`,
      });
  },
);
