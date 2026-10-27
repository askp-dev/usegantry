import { defineRule, redactUrl } from "../helpers";

const LOCAL_HOST_RE = /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|host\.docker\.internal|[\w-]+)$/i;
const DB_URL_RE = /^(?:postgres(?:ql)?|mysql|mariadb):\/\/(?:[^@/\s]*@)?([^:/?\s]+)/i;
/** Env files that configure a deployed environment (not examples, dev or test). */
const PROD_ENV_RE = /(?:^|\/)\.env(?:\.production|\.prod)?(?:\.local)?$/;
const URL_KEY_RE = /(?:URL|URI|ENDPOINT|HOST|BASE|API|WEBHOOK)$/i;

export const sec22TlsDisabled = defineRule(
  { id: "SEC-22", pillar: "SECURITY", severity: "HIGH", title: "TLS Verification Disabled or Plaintext Connection" },
  (ctx, emit) => {
    const code = (re: RegExp, what: string, fix: string) => {
      for (const file of ctx.files.all) {
        if (!/\.(?:[mc]?[tj]sx?|py)$/.test(file) || /(?:^|\/)(?:test|tests|__tests__|fixtures?)\/|\.test\.|\.spec\.|(?:^|\/)conftest\.py$/.test(file)) continue;
        const ci = ctx.getCode(file);
        if (!/rejectUnauthorized|TLS_REJECT|verify|ssl|CERT_NONE/.test(ci.noComments)) continue;
        for (const m of ci.findAll(re, "noComments")) {
          const line = ci.lineOf(m.index);
          emit({
            file,
            line,
            evidence: `${what}\n${ci.snippet(m.index, { after: 0 })}`,
            impact:
              "Certificate checks are off, so anyone on the network path (cloud neighbour, hostile Wi-Fi, compromised proxy) can impersonate the server and read or change the data, including credentials.",
            agentRemediationPrompt: `In ${file}:${line}, ${fix}`,
          });
        }
      }
    };
    code(
      /\brejectUnauthorized\s*:\s*false\b|\bNODE_TLS_REJECT_UNAUTHORIZED\s*\]?\s*=\s*["'`]?0/g,
      "TLS certificate verification disabled",
      'remove `rejectUnauthorized: false` / `NODE_TLS_REJECT_UNAUTHORIZED=0`. If the server uses a private CA, pass it explicitly (`ssl: { ca: fs.readFileSync("ca.pem") }`) and keep verification on.',
    );
    code(
      /\b(?:requests|httpx|session|client|aiohttp)\b[^\n]*\bverify\s*=\s*False\b|\bssl\s*=\s*False\b|\bssl\._create_unverified_context\s*\(|\bCERT_NONE\b/g,
      "TLS certificate verification disabled",
      'remove `verify=False` / `CERT_NONE`; if you need a private CA pass `verify="/path/ca.pem"` instead.',
    );

    for (const e of ctx.env) {
      if (/\.example$|\.sample$|\.template$/.test(e.file) || !e.value) continue;
      if (e.key === "NODE_TLS_REJECT_UNAUTHORIZED" && /^["']?0/.test(e.value)) {
        emit({
          file: e.file,
          line: e.line,
          evidence: `NODE_TLS_REJECT_UNAUTHORIZED=${e.value}`,
          impact:
            "Every outbound HTTPS connection in the Node process skips certificate checks, so traffic to your database, payment and AI providers can be intercepted.",
          agentRemediationPrompt: `In ${e.file}:${e.line}, delete NODE_TLS_REJECT_UNAUTHORIZED (use NODE_EXTRA_CA_CERTS for a private CA).`,
        });
        continue;
      }
      const db = DB_URL_RE.exec(e.value);
      if (db && !LOCAL_HOST_RE.test(db[1])) {
        const mode = /[?&](?:sslmode|ssl-mode)=([\w-]+)/i.exec(e.value)?.[1];
        const ssl = /[?&]ssl=(?:true|1)|[?&]sslaccept=strict/i.test(e.value);
        if (ssl || (mode && !/^(?:disable|allow|prefer)$/i.test(mode))) continue;
        emit({
          file: e.file,
          line: e.line,
          evidence: `${e.key}=${redactUrl(e.value).replace(/\?.*$/, "")} (${mode ? `sslmode=${mode}` : "no sslmode"})`,
          impact: `${e.key} points at a remote database host (${db[1]}) ${mode ? `with sslmode=${mode}, which allows a plaintext fallback` : "without requiring TLS"}, so credentials and query results can cross the network unencrypted.`,
          agentRemediationPrompt: `In ${e.file}:${e.line}, append \`?sslmode=require\` (or \`verify-full\` with the provider's CA) to ${e.key}.`,
        });
        continue;
      }
      const http = /^["']?http:\/\/([^/:"'\s]+)/i.exec(e.value);
      if (http && PROD_ENV_RE.test(e.file) && URL_KEY_RE.test(e.key) && !LOCAL_HOST_RE.test(http[1]) && !/\.(?:local|internal|localhost|test)$/.test(http[1]))
        emit({
          file: e.file,
          line: e.line,
          evidence: `${e.key}=http://${http[1]}…`,
          impact: `${e.key} calls ${http[1]} over plain HTTP, so API keys, tokens and user data in those requests travel unencrypted.`,
          agentRemediationPrompt: `In ${e.file}:${e.line}, change ${e.key} to the https:// endpoint.`,
        });
    }
  },
);
