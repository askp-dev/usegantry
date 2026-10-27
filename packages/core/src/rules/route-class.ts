/**
 * Route classifier (Sprint 20): tags each route as auth-flow / reset / admin / upload / public-read from its
 * path, handler name and body. SEC-15/16/17/18/20, OPS-05 and FIN-04 pick their routes from these tags;
 * Sprint 23's probes use them as targets. Go/Rust routes get the path/name tags via `classifyPath`.
 */
import { AUTH_ASSERTION_RE } from "../context/patterns";
import type { RepoContext, RouteNode } from "../context/types";
import { routeBody } from "./helpers";

export type RouteClass = "auth-flow" | "reset" | "admin" | "upload" | "public-read";

/** Login, signup, reset, OTP and magic-link endpoints (by path segment or handler name). */
const AUTH_FLOW_RE =
  /(?:^|[/_-])(?:log-?in|sign-?in|sign-?up|register|reset|forgot|otp|verify|magic|password|passwordless|2fa|mfa)(?:[/_\-.]|$)|^(?:login|signIn|signin|signUp|signup|register|resetPassword|forgotPassword|requestPasswordReset|sendMagicLink|verifyOtp|verifyEmail)\w*$/i;
const RESET_RE = /(?:^|[/_-])(?:reset|forgot|recover)(?:[/_\-.]|$)|^(?:reset|forgot|recover|requestPasswordReset)\w*$/i;
const ADMIN_PATH_RE = /(?:^|\/)(?:admin|internal|staff|backoffice|superuser)(?:\/|$)/i;
/** A body that receives an uploaded file (Web File, multer, busboy, FastAPI UploadFile). */
export const UPLOAD_BODY_RE =
  /\bas\s+File\b|\binstanceof\s+(?:File|Blob)\b|:\s*File\b|\bUploadFile\b|\breq\.files?\b|\bmulter\b|\bbusboy\b|\bformidable\b|\brequest\.files\b/;

/** Path / name tags shared by the TS and Go/Rust route paths. */
export function classifyPath(urlPath: string, name?: string): Set<RouteClass> {
  const out = new Set<RouteClass>();
  const segs = urlPath.replace(/^action:/, "");
  if (AUTH_FLOW_RE.test(segs) || (name && AUTH_FLOW_RE.test(name))) out.add("auth-flow");
  if (RESET_RE.test(segs) || (name && RESET_RE.test(name))) out.add("reset");
  if (ADMIN_PATH_RE.test(segs) || (name && /^admin[A-Z_]/.test(name))) out.add("admin");
  if (/(?:^|\/)uploads?(?:\/|$)/i.test(segs)) out.add("upload");
  return out;
}

const cache = new WeakMap<RouteNode, Set<RouteClass>>();

/** Tags for one route (cached). `public-read` = a GET with no auth assertion and no outside guard. */
export function routeClasses(ctx: RepoContext, r: RouteNode): Set<RouteClass> {
  let hit = cache.get(r);
  if (hit) return hit;
  const name = r.method === "SERVER_ACTION" ? r.handlerName : undefined;
  hit = classifyPath(r.urlPath, name);
  if (r.language !== "go" && r.language !== "rust") {
    const { ci, a, b } = routeBody(ctx, r);
    const body = ci.slice(a, b, "masked");
    if (UPLOAD_BODY_RE.test(body)) hit.add("upload");
    if (r.method === "GET" && !r.hasAuthGuard && !AUTH_ASSERTION_RE.test(body)) hit.add("public-read");
  }
  cache.set(r, hit);
  return hit;
}
