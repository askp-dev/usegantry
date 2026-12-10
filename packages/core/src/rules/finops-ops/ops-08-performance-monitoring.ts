import { defineRule } from "../helpers";
import { isDeployableApp, opsAnchor, prodDep } from "./ops-helpers";

const APM_DEP =
  /^(?:@vercel\/speed-insights|@vercel\/otel|@opentelemetry\/sdk-node|@opentelemetry\/sdk-trace-(?:node|web|base)|@opentelemetry\/auto-instrumentations-node|dd-trace|newrelic|@newrelic\/[\w-]+|elastic-apm-node|@highlight-run\/next|opentelemetry-sdk|opentelemetry-instrumentation-fastapi|ddtrace|elastic-apm|go\.opentelemetry\.io\/otel\/sdk|gopkg\.in\/DataDog\/dd-trace-go\.v1|opentelemetry_sdk|opentelemetry-otlp)$/;
/** Sentry tracing with a positive sample rate (or a sampler function). */
const SENTRY_TRACES = /\b(?:tracesSampleRate|traces_sample_rate)\s*[:=]\s*(?:0?\.\d*[1-9]|[1-9]\d*(?:\.\d+)?)|\b(?:tracesSampler|traces_sampler)\s*[:=]/;
const VITALS = /\buseReportWebVitals\s*\(|\breportWebVitals\b|\bon(?:LCP|INP|CLS|FCP|TTFB)\s*\(/;
const CODE = /\.(?:[cm]?[jt]sx?|py|go|rs|svelte)$/;

export const ops08PerformanceMonitoring = defineRule(
  { id: "OPS-08", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Performance Monitoring", scope: "repo" },
  (ctx, emit) => {
    if (!isDeployableApp(ctx) || prodDep(ctx, APM_DEP)) return;
    const sentry = prodDep(ctx, /^(?:@sentry\/[\w-]+|sentry-sdk|github\.com\/getsentry\/sentry-go|sentry)$/);
    const webVitals = prodDep(ctx, /^web-vitals$/);
    const anyFile = (re: RegExp) => ctx.files.all.some((f) => CODE.test(f) && re.test(ctx.getCode(f).noComments));
    if ((sentry && anyFile(SENTRY_TRACES)) || ((webVitals || ctx.framework === "nextjs") && anyFile(VITALS))) return;
    emit({
      file: ctx.hasFile("package.json") ? "package.json" : opsAnchor(ctx),
      line: 1,
      evidence: sentry
        ? `${sentry} is installed but tracing is off (no tracesSampleRate > 0)`
        : "no @vercel/speed-insights, OpenTelemetry SDK, Datadog APM, Sentry tracing or web-vitals reporting",
      impact:
        "There's no way to see which pages or endpoints are slow in production, so latency regressions ship unnoticed and users leave before anyone measures it.",
      agentRemediationPrompt: sentry
        ? "Turn on Sentry performance tracing: set `tracesSampleRate: 0.1` (or `traces_sample_rate=0.1`) in every `Sentry.init` / `sentry_sdk.init` call."
        : "Add performance monitoring: on Vercel install `@vercel/speed-insights` and render `<SpeedInsights />` in the root layout; elsewhere register OpenTelemetry (`@vercel/otel` `registerOTel({ serviceName })` in `instrumentation.ts`, or `opentelemetry-instrumentation-fastapi`) or enable Sentry tracing with `tracesSampleRate: 0.1`.",
    });
  },
);
