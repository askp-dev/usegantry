import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildRepoContext } from "../src/context/builder";
import { CodeIndex } from "../src/context/code-index";
import type { RuleDefinition } from "../src/context/types";
import { client03PostMessageOrigin } from "../src/rules/client/client-03-postmessage-origin";
import { client04DomXss } from "../src/rules/client/client-04-dom-xss";
import { client05WebStorageToken } from "../src/rules/client/client-05-web-storage-token";
import { fin04UnboundedFileUpload } from "../src/rules/finops-ops/fin-04-unbounded-file-upload";
import { ops05AuditTrail } from "../src/rules/finops-ops/ops-05-audit-trail";
import { pay04ClientAmount } from "../src/rules/finops-ops/pay-04-client-amount";
import { iac03OverPrivilegedIam } from "../src/rules/infra/iac-03-over-privileged-iam";
import { priv07SecurityHeaders } from "../src/rules/privacy/priv-07-security-headers";
import { classifyPath } from "../src/rules/route-class";
import { sec03OrmIdor } from "../src/rules/security/sec-03-orm-idor";
import { sec12SqlXss } from "../src/rules/security/sec-12-sql-xss";
import { sec13Csrf } from "../src/rules/security/sec-13-csrf";
import { sec14InputValidation } from "../src/rules/security/sec-14-input-validation";
import { sec15AuthThrottling } from "../src/rules/security/sec-15-auth-throttling";
import { sec16UploadValidation } from "../src/rules/security/sec-16-upload-validation";
import { sec17MissingRoleCheck } from "../src/rules/security/sec-17-missing-role-check";
import { sec18UnauthRead } from "../src/rules/security/sec-18-unauth-read";
import { sec19SessionConfig } from "../src/rules/security/sec-19-session-config";
import { sec20ResetTokens } from "../src/rules/security/sec-20-reset-tokens";
import { sec21EmailVerification } from "../src/rules/security/sec-21-email-verification";
import { sec22TlsDisabled } from "../src/rules/security/sec-22-tls-disabled";
import { sec23BoplaOverfetch } from "../src/rules/security/sec-23-bopla-overfetch";
import { sec24JwtClaims } from "../src/rules/security/sec-24-jwt-claims";
import { sec25PasswordHash } from "../src/rules/security/sec-25-password-hash";
import { sec26TimingCompare } from "../src/rules/security/sec-26-timing-compare";
import { sec27WeakRandom } from "../src/rules/security/sec-27-weak-random";
import { sec28WeakCipher } from "../src/rules/security/sec-28-weak-cipher";
import { sec29FailOpenAuthz } from "../src/rules/security/sec-29-fail-open-authz";
import { sec30HostHeaderUrl } from "../src/rules/security/sec-30-host-header-url";
import { sec31CsvInjection } from "../src/rules/security/sec-31-csv-injection";
import { sec32Xxe } from "../src/rules/security/sec-32-xxe";
import { taintFlows } from "../src/rules/taint";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const pkg = (deps: Record<string, string> = {}) => JSON.stringify({ dependencies: { next: "15.1.0", "@prisma/client": "5.20.0", ...deps } });
function repo(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), "gantry-auth-"));
  dirs.push(d);
  for (const [rel, text] of Object.entries({ "package.json": pkg(), ...files })) {
    mkdirSync(dirname(join(d, rel)), { recursive: true });
    writeFileSync(join(d, rel), text);
  }
  return d;
}
const run = async (rule: RuleDefinition, files: Record<string, string>) => rule.run(await buildRepoContext(repo(files), { config: { offline: true } }));
const evid = async (rule: RuleDefinition, files: Record<string, string>) => (await run(rule, files)).map((f) => `${f.severity} ${f.evidence.split("\n")[0]}`);

const route = (body: string, imports = "") => `${imports}\nexport async function POST(req: Request) {\n${body}\n}\n`;

describe("shared helpers", () => {
  test("classifyPath tags auth, reset, admin and upload paths", () => {
    expect([...classifyPath("/api/auth/reset")].sort()).toEqual(["auth-flow", "reset"]);
    expect([...classifyPath("/api/admin/users")]).toEqual(["admin"]);
    expect([...classifyPath("/api/upload")]).toEqual(["upload"]);
    expect([...classifyPath("action:signUp", "signUp")]).toEqual(["auth-flow"]);
    expect(classifyPath("/api/posts").size).toBe(0);
  });

  test("taint takes sources as a parameter and stops at schema parses and DB reads", () => {
    const ci = new CodeIndex(
      `async function f(req) {\n const b = await req.json();\n const ok = Body.parse(await req.json());\n const u = await prisma.user.findUnique({ where: { id: b.id } });\n await prisma.post.create({ data: b });\n await prisma.post.create({ data: ok });\n await prisma.log.create({ data: u });\n const out = completion.text;\n el.innerHTML = out;\n}`,
      "a.ts",
    );
    const flows = taintFlows(ci, 0, ci.text.length);
    expect(flows.map((f) => `${f.sink}:${f.expr}`)).toEqual(["db:b"]);
    const ai = taintFlows(ci, 0, ci.text.length, { sources: /\bcompletion\.text\b/, sinks: ["html"] });
    expect(ai.map((f) => `${f.sink}:${f.expr}`)).toEqual(["html:out"]);
  });
});

describe("SEC-13 CSRF", () => {
  const authed = route(
    `  const s = await getSession();\n  if (!s) return new Response(null, { status: 401 });\n  await prisma.post.deleteMany({ where: { userId: s.id } });`,
  );
  test("hand-rolled session cookie without SameSite fires; Lax, an Origin check, bearer auth and server actions don't", async () => {
    const login = (opts: string) => route(`  (await cookies()).set("sid", "x"${opts});`, 'import { cookies } from "next/headers";');
    expect(await evid(sec13Csrf, { "app/api/login/route.ts": login(""), "app/api/posts/route.ts": authed })).toHaveLength(1);
    expect(
      await run(sec13Csrf, { "app/api/login/route.ts": login(', { sameSite: "lax", httpOnly: true, secure: true }'), "app/api/posts/route.ts": authed }),
    ).toEqual([]);
    const origin = route(
      `  if (req.headers.get("origin") !== process.env.APP_URL) return new Response(null, { status: 403 });\n${authed.split("\n").slice(2, -2).join("\n")}`,
    );
    expect(await run(sec13Csrf, { "app/api/login/route.ts": login(""), "app/api/posts/route.ts": origin })).toEqual([]);
    const bearer = route(
      `  const t = req.headers.get("authorization");\n  const s = await verifyToken(t);\n  await prisma.post.deleteMany({ where: { userId: s.id } });`,
    );
    expect(await run(sec13Csrf, { "app/api/login/route.ts": login(""), "app/api/posts/route.ts": bearer })).toEqual([]);
    const action = `"use server";\nexport async function del() {\n  const s = await getSession();\n  if (!s) throw new Error("x");\n  await prisma.post.deleteMany({ where: { userId: s.id } });\n}\n`;
    expect(await run(sec13Csrf, { "app/api/login/route.ts": login(""), "app/actions.ts": action })).toEqual([]);
  });
  test("express-session needs SameSite or a CSRF token; next-auth defaults to Lax", async () => {
    const express = { "package.json": pkg({ "express-session": "1.18.0" }), "app/api/posts/route.ts": authed };
    expect(await run(sec13Csrf, express)).toHaveLength(1);
    expect(await run(sec13Csrf, { ...express, "server.ts": 'app.use(session({ secret: s, cookie: { sameSite: "strict" } }));' })).toEqual([]);
    expect(await run(sec13Csrf, { ...express, "server.ts": "import { doubleCsrf } from 'csrf-csrf';" })).toEqual([]);
    expect(await run(sec13Csrf, { "package.json": pkg({ "next-auth": "4.24.0" }), "app/api/posts/route.ts": authed })).toEqual([]);
  });
});

describe("SEC-14 input validation", () => {
  test("raw body to a DB write is HIGH, to a redirect MEDIUM; zod-parsed input and FormData actions", async () => {
    expect(
      await evid(sec14InputValidation, { "app/api/a/route.ts": route("  const b = await req.json();\n  await prisma.post.create({ data: b });") }),
    ).toEqual(["HIGH POST /api/a: `b` reaches a database write unvalidated"]);
    expect(
      await run(sec14InputValidation, { "app/api/a/route.ts": route("  const b = Body.parse(await req.json());\n  await prisma.post.create({ data: b });") }),
    ).toEqual([]);
    const redirect = `export async function GET(req: Request) {\n  const to = new URL(req.url).searchParams.get("to");\n  redirect(to);\n}\n`;
    expect((await run(sec14InputValidation, { "app/api/a/route.ts": redirect })).map((f) => f.severity)).toEqual(["MEDIUM"]);
    const action = `"use server";\nexport async function save(formData: FormData) {\n  const title = formData.get("title");\n  await prisma.post.create({ data: { title } });\n}\n`;
    expect(await run(sec14InputValidation, { "app/actions.ts": action })).toHaveLength(1);
  });
});

describe("SEC-15 auth throttling", () => {
  const login = route(
    "  const { email, password } = await req.json();\n  const u = await prisma.user.findUnique({ where: { email } });\n  return Response.json({ ok: !!u });",
  );
  test("fires on login without a limiter; silent with one, in middleware, or with hosted auth", async () => {
    expect(await run(sec15AuthThrottling, { "app/api/login/route.ts": login })).toHaveLength(1);
    expect(await run(sec15AuthThrottling, { "app/api/login/route.ts": `import { ratelimit } from "@/lib/rl";\n${login}` })).toEqual([]);
    expect(await run(sec15AuthThrottling, { "app/api/login/route.ts": login, "middleware.ts": "export default withRateLimit(handler);" })).toEqual([]);
    const hosted = route(
      "  const { email, password } = await req.json();\n  return Response.json(await supabase.auth.signInWithPassword({ email, password }));",
    );
    expect(await run(sec15AuthThrottling, { "app/api/login/route.ts": hosted })).toEqual([]);
  });
});

describe("SEC-16 / FIN-04 uploads", () => {
  const up = (check: string, store = 'await s3.send(new PutObjectCommand({ Bucket: "b", Key: key, Body: buf }));') =>
    route(
      `  const form = await req.formData();\n  const file = form.get("f") as File;\n${check}\n  const buf = await file.arrayBuffer();\n  const key = crypto.randomUUID();\n  ${store}`,
    );
  test("allowlist or magic bytes clear SEC-16; a client-named S3 key is CRITICAL", async () => {
    expect((await run(sec16UploadValidation, { "app/api/up/route.ts": up("") })).map((f) => f.severity)).toEqual(["HIGH"]);
    expect(
      await run(sec16UploadValidation, { "app/api/up/route.ts": up("  if (!ALLOWED_TYPES.includes(file.type)) return new Response(null, { status: 415 });") }),
    ).toEqual([]);
    expect(await run(sec16UploadValidation, { "app/api/up/route.ts": up("  const t = await fileTypeFromBuffer(buf);") })).toEqual([]);
    const named = up("  const t = await fileTypeFromBuffer(buf);", 'await s3.send(new PutObjectCommand({ Bucket: "b", Key: `u/${file.name}`, Body: buf }));');
    expect((await run(sec16UploadValidation, { "app/api/up/route.ts": named })).map((f) => f.severity)).toEqual(["CRITICAL"]);
  });
  test("FIN-04: size check, multer limits, bodySizeLimit and presigned posts", async () => {
    expect(await run(fin04UnboundedFileUpload, { "app/api/up/route.ts": up("") })).toHaveLength(1);
    expect(
      await run(fin04UnboundedFileUpload, { "app/api/up/route.ts": up("  if (file.size > 5_000_000) return new Response(null, { status: 413 });") }),
    ).toEqual([]);
    expect(
      await evid(fin04UnboundedFileUpload, { "next.config.js": 'module.exports = { experimental: { serverActions: { bodySizeLimit: "50mb" } } };' }),
    ).toEqual(['HIGH bodySizeLimit: "50mb"']);
    expect(
      await run(fin04UnboundedFileUpload, { "next.config.js": 'module.exports = { experimental: { serverActions: { bodySizeLimit: "4mb" } } };' }),
    ).toEqual([]);
    const presign = (cond: string) => `export async function sign() {\n  return createPresignedPost(s3, { Bucket: "b", Key: k${cond} });\n}\n`;
    expect(await run(fin04UnboundedFileUpload, { "lib/upload.ts": presign("") })).toHaveLength(1);
    expect(await run(fin04UnboundedFileUpload, { "lib/upload.ts": presign(', Conditions: [["content-length-range", 0, 1048576]]') })).toEqual([]);
  });
});

describe("SEC-17 / OPS-05 privileged routes", () => {
  const admin = (check: string, audit = "") =>
    `export async function PATCH(req: Request) {\n  const s = await auth();\n  if (!s) return new Response(null, { status: 401 });\n${check}\n  const { id, role } = Body.parse(await req.json());\n  await prisma.user.update({ where: { id }, data: { role } });\n${audit}\n}\n`;
  test("signed-in is not enough; a role predicate or Clerk protect({ role }) is", async () => {
    expect(await run(sec17MissingRoleCheck, { "app/api/admin/users/route.ts": admin("") })).toHaveLength(1);
    expect(
      await run(sec17MissingRoleCheck, { "app/api/admin/users/route.ts": admin('  if (s.user.role !== "admin") return new Response(null, { status: 403 });') }),
    ).toEqual([]);
    expect(await run(sec17MissingRoleCheck, { "app/api/admin/users/route.ts": admin('  await auth.protect({ role: "org:admin" });') })).toEqual([]);
    // A privilege column written outside /admin is caught too.
    expect(await evid(sec17MissingRoleCheck, { "app/api/team/route.ts": admin("") })).toEqual([
      "CRITICAL PATCH /api/team writes the `role` column; it checks the user is signed in but never their role",
    ]);
  });
  test("OPS-05 clears with an audit write", async () => {
    expect(await run(ops05AuditTrail, { "app/api/admin/users/route.ts": admin("") })).toHaveLength(1);
    expect(
      await run(ops05AuditTrail, {
        "app/api/admin/users/route.ts": admin("", '  await prisma.auditLog.create({ data: { actorId: s.user.id, action: "role.change" } });'),
      }),
    ).toEqual([]);
  });
});

describe("SEC-18 unauthenticated reads", () => {
  const sql = "create table public.notes (id uuid primary key, owner_id uuid references auth.users(id), body text, is_public boolean);";
  const get = (q: string, auth = "") =>
    `export async function GET() {\n${auth}  const { data } = await supabase.from("notes").select("*")${q};\n  return Response.json(data);\n}\n`;
  test("owner-keyed table read with no auth fires; a public filter or a session clears it", async () => {
    const base = { "supabase/migrations/1_init.sql": sql };
    expect(await run(sec18UnauthRead, { ...base, "app/api/notes/route.ts": get("") })).toHaveLength(1);
    expect(await run(sec18UnauthRead, { ...base, "app/api/notes/route.ts": get('.eq("is_public", true)') })).toEqual([]);
    expect(await run(sec18UnauthRead, { ...base, "app/api/notes/route.ts": get("", "  const u = await requireUser();\n") })).toEqual([]);
  });
});

describe("SEC-19 session config", () => {
  test("unverified jwt.decode, alg none, literal and short secrets fire; verified tokens don't", async () => {
    const decoded = await evid(sec19SessionConfig, {
      "lib/auth.ts":
        'import jwt from "jsonwebtoken";\nexport const who = (t: string) => jwt.decode(t);\nexport const sign = (p: object) => jwt.sign(p, "hunter2hunter2");\n',
    });
    expect(decoded).toEqual(["HIGH JWT decoded without signature verification", "HIGH hardcoded signing secret (hun…[redacted 14 chars])"]);
    expect(
      await run(sec19SessionConfig, {
        "lib/auth.ts":
          'import jwt from "jsonwebtoken";\nexport const who = (t: string) => jwt.verify(t, process.env.JWT_SECRET!, { algorithms: ["HS256"] });\n',
      }),
    ).toEqual([]);
    expect(
      await evid(sec19SessionConfig, {
        "lib/auth.ts": 'import jwt from "jsonwebtoken";\nexport const who = (t: string) => jwt.verify(t, k, { algorithms: ["none"] });\n',
      }),
    ).toEqual(["HIGH JWT algorithm `none` accepted"]);
    expect(await evid(sec19SessionConfig, { ".env.production": "JWT_SECRET=abc123short\n" })).toEqual(["HIGH JWT_SECRET is 11 characters (minimum 32)"]);
  });
});

describe("SEC-20 reset tokens", () => {
  test("crypto token with expiry and a uniform answer is silent", async () => {
    const ok = route(
      "  const { email } = Body.parse(await req.json());\n  const user = await prisma.user.findUnique({ where: { email } });\n  if (user) await prisma.resetToken.create({ data: { userId: user.id, tokenHash: h(randomBytes(32)), expiresAt: soon() } });\n  return Response.json({ ok: true });",
    );
    expect(await run(sec20ResetTokens, { "app/api/forgot-password/route.ts": ok })).toEqual([]);
    const uuid1 = route("  const token = uuidv1();\n  await prisma.resetToken.create({ data: { token, expiresAt: soon() } });");
    expect(await evid(sec20ResetTokens, { "app/api/forgot/route.ts": uuid1 })).toEqual(["HIGH POST /api/forgot: reset token from a non-cryptographic source"]);
  });
});

describe("SEC-21 email verification", () => {
  const nextAuth = (check: string) =>
    `import Credentials from "next-auth/providers/credentials";\nexport const config = { providers: [Credentials({ async authorize(c) {\n  const user = await findUser(c.email);\n${check}  return user;\n} })] };\n`;
  test("credentials authorize must read emailVerified; better-auth must require it", async () => {
    expect(await run(sec21EmailVerification, { "auth.ts": nextAuth("") })).toHaveLength(1);
    expect(await run(sec21EmailVerification, { "auth.ts": nextAuth("  if (!user.emailVerified) return null;\n") })).toEqual([]);
    expect(
      await run(sec21EmailVerification, {
        "lib/auth.ts": "export const auth = betterAuth({ emailAndPassword: { enabled: true, requireEmailVerification: false } });\n",
      }),
    ).toHaveLength(1);
    expect(await run(sec21EmailVerification, { "supabase/config.toml": "[auth.email]\nenable_confirmations = true\n" })).toEqual([]);
  });
});

describe("SEC-22 TLS", () => {
  test("python verify=False, local and TLS-required DB URLs, http in prod env", async () => {
    expect(await run(sec22TlsDisabled, { "app/main.py": "import requests\nr = requests.get(url, verify=False)\n" })).toHaveLength(1);
    expect(await run(sec22TlsDisabled, { ".env": "DATABASE_URL=postgresql://u:p@db.example.com:5432/app?sslmode=require\n" })).toEqual([]);
    expect(await run(sec22TlsDisabled, { ".env": "DATABASE_URL=postgresql://u:p@localhost:5432/app\n" })).toEqual([]);
    expect(await evid(sec22TlsDisabled, { ".env": "DATABASE_URL=postgresql://u:p@db.example.com:5432/app?sslmode=prefer\n" })).toEqual([
      "HIGH DATABASE_URL=postgresql://u:****@db.example.com:5432/app (sslmode=prefer)",
    ]);
    expect(await evid(sec22TlsDisabled, { ".env.production": "PAYMENTS_API_URL=http://api.payments.example.com/v1\n" })).toEqual([
      "HIGH PAYMENTS_API_URL=http://api.payments.example.com…",
    ]);
    expect(await run(sec22TlsDisabled, { ".env.development": "PAYMENTS_API_URL=http://api.payments.example.com/v1\n" })).toEqual([]);
  });
});

describe("extensions", () => {
  test("SEC-03 flags Supabase reads keyed on a route param when RLS is off", async () => {
    const files = (rls: string) => ({
      "supabase/migrations/1.sql": `create table public.notes (id uuid primary key, user_id uuid references auth.users(id));\n${rls}`,
      "app/api/notes/[id]/route.ts": `export async function GET(req: Request, { params }: { params: { id: string } }) {\n  const u = await requireUser();\n  const { data } = await supabase.from("notes").select("*").eq("id", params.id).single();\n  return Response.json(data);\n}\n`,
    });
    expect((await run(sec03OrmIdor, files(""))).map((f) => f.evidence.split("\n")[0])).toEqual([
      '`notes` read by `.eq("id", params.id)` with no owner filter and RLS off',
    ]);
    expect(await run(sec03OrmIdor, files("alter table public.notes enable row level security;"))).toEqual([]);
  });
  test("SEC-12 scores SQL CRITICAL and HTML MEDIUM", async () => {
    const fs = await run(sec12SqlXss, {
      "app/api/q/route.ts": route(
        "  const q = new URL(req.url).searchParams.get('q');\n  return Response.json(await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE a = '${q}'`));",
      ),
      "components/Html.tsx": "export const H = ({ h }: { h: string }) => <div dangerouslySetInnerHTML={{ __html: h }} />;\n",
    });
    expect(fs.map((f) => f.severity).sort()).toEqual(["CRITICAL", "MEDIUM"]);
  });
  test("PRIV-07 flags an echoed Origin at HIGH unless it is allowlisted", async () => {
    const hdr =
      'import { headers } from "next/headers";\nexport const HEADERS = { "Strict-Transport-Security": "x", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" };\n';
    const echo = (guard: string) =>
      `export async function OPTIONS(req: Request) {\n  const origin = req.headers.get("origin");\n${guard}  return new Response(null, { headers: { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true" } });\n}\n`;
    const base = { "package.json": pkg(), "vercel.json": "{}", "middleware.ts": hdr };
    expect((await run(priv07SecurityHeaders, { ...base, "app/api/x/route.ts": echo("") })).map((f) => f.severity)).toEqual(["HIGH"]);
    expect(
      await run(priv07SecurityHeaders, {
        ...base,
        "app/api/x/route.ts": echo("  if (!ALLOWED_ORIGINS.includes(origin)) return new Response(null, { status: 403 });\n"),
      }),
    ).toEqual([]);
  });
  test("SEC-23 flags a raw findMany of a sensitive table but not a select/DTO/self read", async () => {
    const schema = 'model User {\n  id String @id\n  email String\n  role String\n  @@map("users")\n}\n';
    const route = (handler: string) => `import { prisma } from "@/lib/db";\nexport async function GET() {\n${handler}\n}\n`;
    const files = (handler: string) => ({ "prisma/schema.prisma": schema, "app/api/people/route.ts": route(handler) });
    // Raw collection returned straight to the client → over-fetch (role leaks).
    expect(
      (await run(sec23BoplaOverfetch, files("  const users = await prisma.user.findMany();\n  return Response.json(users);"))).map((f) => f.severity),
    ).toEqual(["HIGH"]);
    // Explicit field allowlist → silent.
    expect(
      await run(
        sec23BoplaOverfetch,
        files("  const users = await prisma.user.findMany({ select: { id: true, email: true } });\n  return Response.json(users);"),
      ),
    ).toEqual([]);
    // Mapped to a DTO before serializing → silent.
    expect(
      await run(sec23BoplaOverfetch, files("  const users = await prisma.user.findMany();\n  return Response.json(users.map((u) => ({ id: u.id })));")),
    ).toEqual([]);
    // Single-record self read (findUnique) → silent (not a list, usually self-scoped).
    expect(await run(sec23BoplaOverfetch, files('  const me = await prisma.user.findUnique({ where: { id: "x" } });\n  return Response.json(me);'))).toEqual(
      [],
    );
    // Supabase select("*") of a sensitive table returned raw → over-fetch.
    expect(
      (await run(sec23BoplaOverfetch, files('  const { data } = await supabase.from("users").select("*");\n  return Response.json(data);'))).map(
        (f) => f.severity,
      ),
    ).toEqual(["HIGH"]);
    // Supabase with an explicit column list → silent.
    expect(
      await run(sec23BoplaOverfetch, files('  const { data } = await supabase.from("users").select("id, email");\n  return Response.json(data);')),
    ).toEqual([]);
  });
  test("SEC-24 flags a JWT verify with no audience/issuer, not one that pins them", async () => {
    const f = (body: string) => ({ "lib/a.ts": `import jwt from "jsonwebtoken";\nexport const g = (t: string, k: string) => ${body};\n` });
    expect((await run(sec24JwtClaims, f("jwt.verify(t, k)"))).map((x) => x.severity)).toEqual(["HIGH"]);
    expect(await run(sec24JwtClaims, f('jwt.verify(t, k, { audience: "api", issuer: "auth" })'))).toEqual([]);
  });
  test("SEC-25 flags a fast hash of a password, not of a token", async () => {
    const f = (body: string) => ({ "lib/h.ts": `import { createHash } from "node:crypto";\nexport const g = (password: string, token: string) => ${body};\n` });
    expect((await run(sec25PasswordHash, f('createHash("sha256").update(password).digest("hex")'))).map((x) => x.severity)).toEqual(["HIGH"]);
    expect(await run(sec25PasswordHash, f('createHash("sha256").update(token).digest("hex")'))).toEqual([]);
  });
  test("SEC-26 flags a non-constant-time secret compare, not a presence/length check", async () => {
    const f = (body: string) => ({ "lib/c.ts": `export const g = (sig: string, expected: string) => ${body};\n` });
    expect((await run(sec26TimingCompare, f("sig === expected"))).map((x) => x.severity)).toEqual(["HIGH"]);
    expect(await run(sec26TimingCompare, f("!sig || sig.length === 0"))).toEqual([]);
    expect(
      await run(sec26TimingCompare, {
        "lib/c.ts":
          'import { timingSafeEqual } from "node:crypto";\nexport const g = (sig: Buffer, expected: Buffer) => sig.length === expected.length && timingSafeEqual(sig, expected);\n',
      }),
    ).toEqual([]);
  });
  test("PAY-04 flags a client-set charge amount, not a server-side price lookup", async () => {
    const route = (handler: string) => ({
      "app/api/co/route.ts": `import { stripe } from "@/lib/stripe";\nexport async function POST(req: Request) {\n${handler}\n}\n`,
    });
    expect(
      (
        await run(
          pay04ClientAmount,
          route(
            '  const body = await req.json();\n  return Response.json(await stripe.checkout.sessions.create({ line_items: [{ price_data: { currency: "usd", unit_amount: body.amount }, quantity: 1 }] }));',
          ),
        )
      ).map((x) => x.severity),
    ).toEqual(["HIGH"]);
    expect(
      await run(
        pay04ClientAmount,
        route(
          '  const { plan } = Body.parse(await req.json());\n  const PRICES = { pro: "price_pro" };\n  return Response.json(await stripe.checkout.sessions.create({ line_items: [{ price: PRICES[plan], quantity: 1 }] }));',
        ),
      ),
    ).toEqual([]);
  });
  test("SEC-27 flags a weak PRNG for a token, not for jitter", async () => {
    expect((await run(sec27WeakRandom, { "lib/t.ts": "export const token = () => Math.random().toString(36).slice(2);\n" })).map((x) => x.severity)).toEqual([
      "HIGH",
    ]);
    expect(await run(sec27WeakRandom, { "lib/t.ts": "export const jitter = () => Math.random() * 100;\n" })).toEqual([]);
    expect(
      await run(sec27WeakRandom, {
        "lib/t.ts": 'import { randomBytes } from "node:crypto";\nexport const token = () => randomBytes(32).toString("base64url");\n',
      }),
    ).toEqual([]);
  });
  test("SEC-28 flags ECB mode and a static IV, not GCM with a random IV", async () => {
    expect(
      (
        await run(sec28WeakCipher, {
          "lib/c.ts": 'import { createCipheriv } from "node:crypto";\nexport const enc = (k: Buffer) => createCipheriv("aes-256-ecb", k, null);\n',
        })
      ).map((x) => x.severity),
    ).toEqual(["HIGH"]);
    expect(
      (
        await run(sec28WeakCipher, {
          "lib/c.ts":
            'import { createCipheriv } from "node:crypto";\nexport const enc = (k: Buffer) => createCipheriv("aes-256-cbc", k, "1234567890123456");\n',
        })
      ).map((x) => x.severity),
    ).toEqual(["HIGH"]);
    expect(
      await run(sec28WeakCipher, {
        "lib/c.ts":
          'import { createCipheriv, randomBytes } from "node:crypto";\nexport const enc = (k: Buffer) => createCipheriv("aes-256-gcm", k, randomBytes(12));\n',
      }),
    ).toEqual([]);
  });
  test("SEC-29 flags an authz check that returns true in catch, not one that denies", async () => {
    const f = (ret: string) => ({
      "lib/authz.ts": `export async function canAccess(u: string, id: string) {\n  try {\n    const r = await db.query("SELECT owner FROM docs WHERE id = $1", [id]);\n    return r[0]?.owner === u;\n  } catch (e) {\n    return ${ret};\n  }\n}\n`,
    });
    expect((await run(sec29FailOpenAuthz, f("true"))).map((x) => x.severity)).toEqual(["HIGH"]);
    expect(await run(sec29FailOpenAuthz, f("false"))).toEqual([]);
    // A non-authz function returning true in catch is not flagged.
    expect(
      await run(sec29FailOpenAuthz, {
        "lib/cache.ts": 'export async function warm() {\n  try {\n    await fetch("/x");\n  } catch (e) {\n    return true;\n  }\n}\n',
      }),
    ).toEqual([]);
  });
  test("CLIENT-03 flags a message handler with no origin check, not a guarded one", async () => {
    const handler = (guard: string) =>
      `"use client";\nexport function W() {\n  const on = (e: MessageEvent) => {\n    ${guard}\n    if (e.data?.type === "x") location.href = e.data.url;\n  };\n  window.addEventListener("message", on);\n}\n`;
    expect((await run(client03PostMessageOrigin, { "components/W.tsx": handler("") })).map((x) => x.severity)).toEqual(["HIGH"]);
    expect(await run(client03PostMessageOrigin, { "components/W.tsx": handler('if (e.origin !== "https://trusted.example.com") return;') })).toEqual([]);
  });
  test("SEC-30 flags a reset link from the Host header, not from a constant base URL", async () => {
    expect(
      (
        await run(sec30HostHeaderUrl, {
          "lib/l.ts":
            'export function resetUrl(req: Request, t: string) {\n  const h = req.headers.get("x-forwarded-host") ?? req.headers.get("host");\n  return `https://${h}/reset?token=${t}`;\n}\n',
        })
      ).map((x) => x.severity),
    ).toEqual(["HIGH"]);
    expect(
      await run(sec30HostHeaderUrl, {
        "lib/l.ts": 'const BASE = "https://app.example";\nexport function resetUrl(t: string) {\n  return `${BASE}/reset?token=${t}`;\n}\n',
      }),
    ).toEqual([]);
    // A host-header read not used for a sensitive link is not flagged.
    expect(
      await run(sec30HostHeaderUrl, { "lib/l.ts": 'export function log(req: Request) {\n  const h = req.headers.get("host");\n  console.log(h);\n}\n' }),
    ).toEqual([]);
  });
  test("CLIENT-04 flags URL data into innerHTML, not into textContent or when sanitised", async () => {
    const f = (body: string) => ({
      "components/V.tsx": `"use client";\nexport function V() {\n  const el = document.getElementById("o");\n  if (el) ${body}\n  return null;\n}\n`,
    });
    expect((await run(client04DomXss, f("el.innerHTML = location.hash.slice(1);"))).map((x) => x.severity)).toEqual(["HIGH"]);
    expect(await run(client04DomXss, f("el.textContent = location.hash.slice(1);"))).toEqual([]);
    expect(await run(client04DomXss, f("el.innerHTML = DOMPurify.sanitize(location.hash.slice(1));"))).toEqual([]);
  });
  test("CLIENT-05 flags a token in localStorage, not a non-secret preference", async () => {
    expect(
      (await run(client05WebStorageToken, { "lib/s.ts": '"use client";\nexport const save = (t: string) => localStorage.setItem("access_token", t);\n' })).map(
        (x) => x.severity,
      ),
    ).toEqual(["HIGH"]);
    expect(await run(client05WebStorageToken, { "lib/s.ts": '"use client";\nexport const save = (v: string) => localStorage.setItem("theme", v);\n' })).toEqual(
      [],
    );
  });
  test("IAC-03 flags wildcard IAM action/resource and wildcard trust, not a scoped policy", async () => {
    const admin =
      'resource "aws_iam_role_policy" "p" {\n  policy = jsonencode({\n    Statement = [{ Effect = "Allow", Action = "*", Resource = "*" }]\n  })\n}\n';
    expect((await run(iac03OverPrivilegedIam, { "infra/iam.tf": admin })).map((x) => x.severity)).toEqual(["HIGH"]);
    const trust =
      'resource "aws_iam_role" "r" {\n  assume_role_policy = jsonencode({\n    Statement = [{ Effect = "Allow", Principal = { AWS = "*" }, Action = "sts:AssumeRole" }]\n  })\n}\n';
    expect((await run(iac03OverPrivilegedIam, { "infra/iam.tf": trust })).map((x) => x.severity)).toEqual(["HIGH"]);
    const scoped =
      'resource "aws_iam_role_policy" "p" {\n  policy = jsonencode({\n    Statement = [{ Effect = "Allow", Action = ["s3:GetObject"], Resource = ["arn:aws:s3:::b/*"] }]\n  })\n}\n';
    expect(await run(iac03OverPrivilegedIam, { "infra/iam.tf": scoped })).toEqual([]);
  });
  test("SEC-31 flags a CSV export with no formula guard, not one with escapeFormulae", async () => {
    expect(
      (await run(sec31CsvInjection, { "lib/x.ts": 'import Papa from "papaparse";\nexport const f = (rows: any[]) => Papa.unparse(rows);\n' })).map(
        (x) => x.severity,
      ),
    ).toEqual(["HIGH"]);
    expect(
      await run(sec31CsvInjection, {
        "lib/x.ts": 'import Papa from "papaparse";\nexport const f = (rows: any[]) => Papa.unparse(rows, { escapeFormulae: true });\n',
      }),
    ).toEqual([]);
  });
  test("SEC-32 flags an XML parser that expands entities, not the safe default", async () => {
    expect(
      (await run(sec32Xxe, { "lib/x.ts": 'import libxml from "libxmljs";\nexport const p = (xml: string) => libxml.parseXml(xml, { noent: true });\n' })).map(
        (x) => x.severity,
      ),
    ).toEqual(["HIGH"]);
    expect(await run(sec32Xxe, { "lib/x.ts": 'import libxml from "libxmljs";\nexport const p = (xml: string) => libxml.parseXml(xml);\n' })).toEqual([]);
    // defusedxml (Python) → safe even if an unsafe-looking flag appears.
    expect(await run(sec32Xxe, { "lib/x.py": "import defusedxml.ElementTree as ET\n\ndef p(xml):\n    return ET.fromstring(xml)\n" })).toEqual([]);
  });
});
