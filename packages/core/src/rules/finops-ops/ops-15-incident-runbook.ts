import { defineRule } from "../helpers";
import { isDeployableApp, opsAnchor, runbookDocs } from "./ops-helpers";

/** What a runbook must cover: [label, pattern]. */
const SECTIONS: Array<[string, RegExp]> = [
  ["an owner / escalation contact", /\b(?:owner|on-?call|escalat\w*|pager(?:duty)?|incident (?:lead|commander)|point of contact)\b/i],
  ["rolling back a deploy", /\broll(?:\s|-)?back\b|\brevert\b[^\n]*\b(?:deploy|release|commit)|\bpromote\b[^\n]*\bprevious\b|\bredeploy\b/i],
  ["rotating a key", /\brotat\w*\b[^\n]*\b(?:keys?|secrets?|credentials?|tokens?)\b|\b(?:key|secret|credential|token)s?\s+rotation\b/i],
  ["restoring the database", /\brestor\w*\b[^\n]*\b(?:database|db|backup|snapshot|postgres)\b|\b(?:database|db|backup|snapshot)\b[^\n]*\brestor\w*/i],
  [
    "posting a status update",
    /\bstatus\s*(?:page|update)\b|\bstatuspage\b|\bstatus\.\w+\.\w+|\bnotify (?:users|customers)\b|\bpost (?:an? )?(?:incident )?update\b/i,
  ],
];
const SECURITY_DOC = ["SECURITY.md", ".github/SECURITY.md", "docs/SECURITY.md"];
const REPORT_ADDRESS = /[\w.+-]+@[\w-]+\.[\w.-]+|https:\/\/\S+|\bsecurity\.txt\b/;

export const ops15IncidentRunbook = defineRule(
  { id: "OPS-15", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Incident Runbook or On-Call Owner", scope: "repo" },
  (ctx, emit) => {
    if (!isDeployableApp(ctx)) return;
    const docs = runbookDocs(ctx);
    const text = docs.map((f) => ctx.getText(f)).join("\n");
    const missing = SECTIONS.filter(([, re]) => !re.test(text)).map(([label]) => label);
    if (!docs.length)
      emit({
        file: opsAnchor(ctx),
        line: 1,
        evidence: "no RUNBOOK.md, docs/runbooks/* or docs/incident* in the repo",
        impact: "When something breaks at 2am nobody knows the steps or who owns the call, so a 10-minute rollback becomes an hours-long outage.",
        agentRemediationPrompt:
          "Create `RUNBOOK.md` with: an Owner / escalation section (name, on-call rotation or pager), and step-by-step sections for rolling back a deploy, rotating a leaked key (which env vars, where to revoke), restoring the database from backup, and posting a status update (status page URL, who posts). Link it from README.md.",
      });
    else if (missing.length)
      emit({
        file: docs[0],
        line: 1,
        evidence: `${docs.join(", ")}: doesn't cover ${missing.join(", ")}`,
        impact: `The runbook exists but skips ${missing.join(", ")}, which is exactly the step someone will be searching for mid-incident.`,
        agentRemediationPrompt: `Add sections to ${docs[0]} covering ${missing.join("; ")}, each with the exact commands or dashboard paths and who is allowed to run them.`,
      });

    const sec = SECURITY_DOC.find((f) => ctx.hasFile(f));
    if (!sec || !REPORT_ADDRESS.test(ctx.getText(sec)))
      emit({
        file: sec ?? opsAnchor(ctx),
        line: 1,
        evidence: sec ? `${sec} names no report address (email or URL)` : "no SECURITY.md with a vulnerability report address",
        impact: "Researchers who find a hole have no private way to tell you, so it gets posted publicly or sold instead.",
        agentRemediationPrompt:
          "Create `SECURITY.md` (or run `gantry init` for the safe-harbor bundle) stating how to report a vulnerability (a monitored address such as `security@<your-domain>`), the expected response time, and what's in scope.",
      });
  },
);
