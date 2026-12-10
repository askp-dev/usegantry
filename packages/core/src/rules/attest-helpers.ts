/**
 * Attestation: dated answers in `gantry.config.json → attest` for checks the code can't prove
 * (backups, restore drills, budgets). A missing or negative answer fires at the rule's severity; an
 * answer older than 90 days fires at MEDIUM as stale.
 */
import { CONFIG_FILES } from "../context/config";
import type { Attestation, AttestBlock, RepoContext } from "../context/types";
import type { Emit, FindingInput } from "./helpers";

const STALE_DAYS = 90;
const DAY = 86_400_000;

export type AttestState =
  | { status: "missing"; key: string; evidence: string }
  | { status: "negative" | "stale" | "ok"; key: string; evidence: string; value: unknown; date: string; ageDays: number };

/** Today, overridable with `GANTRY_NOW=YYYY-MM-DD` (tests, reproducible CI runs). */
export function attestNow(): number {
  const env = process.env.GANTRY_NOW;
  const t = env ? Date.parse(env) : Number.NaN;
  return Number.isNaN(t) ? Date.now() : t;
}

/** Read `attest.<key>` (dotted, e.g. `budgets.openai`). */
export function readAttestation(ctx: RepoContext, key: string): AttestState {
  let node: AttestBlock | Attestation | undefined = ctx.config.attest;
  for (const part of key.split(".")) node = node && typeof node === "object" ? (node as AttestBlock)[part] : undefined;
  const a = node as Partial<Attestation> | undefined;
  const t = typeof a?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? Date.parse(a.date) : Number.NaN;
  const now = attestNow();
  // An undated, future-dated or empty answer proves nothing.
  if (!a || Number.isNaN(t) || t > now + DAY || a.value === undefined || a.value === null || a.value === "")
    return { status: "missing", key, evidence: `attest.${key}: no dated answer in gantry.config.json` };
  const ageDays = Math.floor((now - t) / DAY);
  const date = a.date as string;
  const shown = `attest.${key} = ${JSON.stringify(a.value)} (checked ${date}, ${ageDays} days ago)`;
  if (isNegative(a.value)) return { status: "negative", key, evidence: shown, value: a.value, date, ageDays };
  if (ageDays > STALE_DAYS) return { status: "stale", key, evidence: `${shown}: older than ${STALE_DAYS} days`, value: a.value, date, ageDays };
  return { status: "ok", key, evidence: shown, value: a.value, date, ageDays };
}

/** `false`, `"no"`/`"off"`/`"none"`, or `{ enabled: false }`. */
function isNegative(v: unknown): boolean {
  if (v === false) return true;
  if (typeof v === "string") return /^(?:no|none|off|disabled|false)$/i.test(v.trim());
  return typeof v === "object" && v !== null && (v as Record<string, unknown>).enabled === false;
}

/** Where attestation findings point: the config file (on the key's line when present), else `gantry.config.json`. */
function attestAnchor(ctx: RepoContext, key: string): { file: string; line: number } {
  const file = CONFIG_FILES.find((f) => ctx.hasFile(f)) ?? CONFIG_FILES[0];
  const leaf = key.split(".").pop() as string;
  const idx = ctx.hasFile(file)
    ? ctx
        .getText(file)
        .split("\n")
        .findIndex((l) => l.includes(`"${leaf}"`))
    : -1;
  return { file, line: idx + 1 };
}

/** Example `attest` entry for a remediation prompt, dated today. */
export function attestExample(key: string, value: unknown): string {
  const today = new Date(attestNow()).toISOString().slice(0, 10);
  const parts = key.split(".");
  let body = JSON.stringify({ value, date: today });
  for (const p of parts.reverse()) body = `{ "${p}": ${body} }`;
  return `\`"attest": ${body}\``;
}

/**
 * Emit for a non-ok attestation: missing/negative at the rule's severity, stale at MEDIUM.
 * Returns the state so callers can read the value when it's ok.
 */
export function emitAttestation(
  ctx: RepoContext,
  emit: Emit,
  key: string,
  f: Omit<FindingInput, "file" | "line" | "evidence"> & { evidencePrefix: string },
): AttestState {
  const s = readAttestation(ctx, key);
  if (s.status === "ok") return s;
  const { evidencePrefix, ...rest } = f;
  emit({
    ...attestAnchor(ctx, key),
    ...rest,
    ...(s.status === "stale" ? { severity: "MEDIUM" as const } : {}),
    evidence: `${evidencePrefix}; ${s.evidence}`,
  });
  return s;
}
