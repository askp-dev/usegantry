import { vendorById } from "../../context/knowledge";
import type { RepoContext, RouteNode } from "../../context/types";
import { testScript } from "../../context/workflows";
import { defineRule, isWebhookRoute } from "../helpers";

const TEST_FILE = /(?:^|\/)(?:__tests__|tests?|e2e|cypress|playwright)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)test_[^/]+\.py$|_test\.py$|_test\.go$/;
const AUTH_URL = /\/(?:auth|login|logout|sign-?in|sign-?up|register|session|password|reset|otp|magic-?link|oauth|verify-email)\b/i;
const PAY_URL = /\/(?:checkout|billing|subscri\w*|payments?|invoices?|portal|stripe|paddle|lemon\w*)\b/i;
const CREDIT_URL = /\/(?:credits?|usage|quota|wallet|balance|top-?up)\b/i;

/** Why a route is on a critical path (auth, payment, webhook, credits), or undefined. */
function criticalKind(ctx: RepoContext, r: RouteNode): string | undefined {
  if (isWebhookRoute(ctx, r)) return "webhook";
  if (PAY_URL.test(r.urlPath) || r.externalSdksCalled.some((id) => /^(?:Payments|Subscription Billing)/.test(vendorById(id)?.category ?? ""))) return "payment";
  if (CREDIT_URL.test(r.urlPath)) return "credits";
  if (AUTH_URL.test(r.urlPath)) return "auth";
}

/** A test runner exists: a real `test` script, a runner config, or a language with a built-in one. */
function hasRunner(ctx: RepoContext): boolean {
  return (
    !!testScript(ctx) ||
    ctx.files.all.some((f) => /(?:^|\/)(?:vitest|jest|playwright|cypress)\.config\.[cm]?[jt]s$|(?:^|\/)pytest\.ini$|(?:^|\/)conftest\.py$/.test(f)) ||
    ctx.dependencies.has("pypi:pytest") ||
    ctx.hasFile("go.mod") ||
    ctx.hasFile("Cargo.toml")
  );
}

/** Strings that show a test touches the route: its module path (import) or its static URL prefix. */
function needles(r: RouteNode): string[] {
  const stem = r.file.replace(/\.[^./]+$/, "").replace(/^src\//, "");
  const out = [stem];
  if (r.file.endsWith(".py")) out.push(stem.replace(/\//g, "."));
  const url = r.urlPath.split(/\/[[:{<*]/)[0];
  if (url.split("/").filter(Boolean).length >= 2) for (const q of ['"', "'", "`"]) out.push(`${q}${url}`);
  return out;
}

export const ci03CriticalPathTests = defineRule(
  { id: "CI-03", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "Critical Paths Have No Tests", scope: "repo" },
  (ctx, emit) => {
    const critical = new Map<string, { r: RouteNode; kind: string }>();
    for (const r of ctx.routes) {
      const kind = criticalKind(ctx, r);
      if (kind && !critical.has(`${r.file}:${r.urlPath}`)) critical.set(`${r.file}:${r.urlPath}`, { r, kind });
    }
    if (!critical.size) return;
    const list = [...critical.values()];
    if (!hasRunner(ctx)) {
      const file = ctx.hasFile("package.json") ? "package.json" : list[0].r.file;
      emit({
        file,
        line: 1,
        evidence: `no test runner script; untested critical routes: ${list.map(({ r, kind }) => `${r.method} ${r.urlPath} (${kind})`).join(", ")}`,
        impact:
          "Auth, billing, webhook and credit code changes with nothing checking it, which is how a refactor quietly lets users skip payment or log in as someone else.",
        agentRemediationPrompt: `Add a test runner (\`"test": "vitest run"\` or \`"test": "bun test"\` in package.json) and write a test per critical route that imports its handler (e.g. \`import { POST } from "@/${list[0].r.file.replace(/\.[^.]+$/, "")}"\`) and asserts the failure cases: unauthenticated requests get 401, bad webhook signatures get 400, a replayed event is ignored, and credits never go negative.`,
      });
      return;
    }
    const tests = ctx.files.all.filter((f) => TEST_FILE.test(f) && !f.includes("node_modules/")).map((f) => ctx.getText(f));
    for (const { r, kind } of list) {
      if (tests.some((t) => needles(r).some((n) => t.includes(n)))) continue;
      emit({
        file: r.file,
        line: r.line,
        evidence: `${r.method} ${r.urlPath} (${kind}) has no test that imports the handler or calls its URL`,
        impact: `Nothing exercises this ${kind} route, so a regression in it (a dropped auth check, a skipped signature check, a double credit) ships unnoticed.`,
        agentRemediationPrompt: `Add a test (e.g. \`tests/${r.urlPath.split("/").filter(Boolean).pop() ?? "route"}.test.ts\`) that imports the handler from ${r.file} and covers the ${kind} failure cases: ${kind === "webhook" ? "invalid signature → 400, replayed event id → no second side effect" : kind === "auth" ? "wrong password → 401, missing session → 401, no user enumeration in the error" : kind === "payment" ? "unauthenticated → 401, price/amount taken from the server not the body" : "unauthenticated → 401, balance never goes negative under concurrent requests"}.`,
      });
    }
  },
);
