import { defineRule } from "../helpers";

/** An IAM policy that grants everything (`Action: "*"` on `Resource: "*"`) or a trust policy that lets any AWS
 * principal (`Principal: "*"` / `"AWS": "*"`) assume a role. A wildcard grant means one leaked key or one
 * compromised task owns the whole account; a wildcard trust lets an unintended account assume a privileged role.
 * Grant the least privilege the workload needs, and scope `AssumeRole` trust to specific principals. */
const ACTION_STAR = /(?:"Action"\s*:\s*(?:\[\s*)?"\*"|\bAction\s*=\s*(?:\[\s*)?"\*"|\bactions\s*=\s*\[\s*"\*")/;
const RESOURCE_STAR = /(?:"Resource"\s*:\s*(?:\[\s*)?"\*"|\bResource\s*=\s*(?:\[\s*)?"\*"|\bresources\s*=\s*\[\s*"\*")/;
const PRINCIPAL_STAR =
  /(?:"Principal"\s*:\s*"\*"|\bPrincipal\s*=\s*"\*"|"AWS"\s*:\s*(?:\[\s*)?"\*"|\bAWS\s*=\s*(?:\[\s*)?"\*"|\bidentifiers\s*=\s*\[\s*"\*"\s*\])/;
const IAM_CONTEXT = /\baws_iam_|"Statement"|\bStatement\s*=|assume_role_policy|\bpolicy\s*=|aws_iam_policy_document/i;

export const iac03OverPrivilegedIam = defineRule(
  { id: "IAC-03", pillar: "SECURITY", severity: "HIGH", title: "Over-Privileged Cloud IAM (Wildcard Action / Resource / Principal)", scope: "repo" },
  (ctx, emit) => {
    for (const file of ctx.files.all) {
      if (!file.endsWith(".tf")) continue;
      const ci = ctx.getCode(file);
      const text = ci.text;
      if (!IAM_CONTEXT.test(text)) continue;

      // Admin wildcard: a statement granting every action on every resource.
      if (ACTION_STAR.test(text) && RESOURCE_STAR.test(text)) {
        const m = ACTION_STAR.exec(text);
        const at = m?.index ?? 0;
        emit({
          file,
          line: ci.lineOf(at),
          evidence: `IAM policy grants Action "*" on Resource "*"\n${ci.snippet(at, { after: 0 })}`,
          impact:
            "This role/policy can do anything to anything in the account. One leaked key, one compromised container or one SSRF that reaches the metadata endpoint becomes full account takeover — read every bucket, delete every database, create backdoor users.",
          agentRemediationPrompt: `In ${file}:${ci.lineOf(at)}, replace the wildcard with the specific actions and resource ARNs this workload uses (e.g. \`Action = ["s3:GetObject"]\`, \`Resource = ["arn:aws:s3:::my-bucket/*"]\`). Split broad roles into per-task roles and add \`Condition\` constraints where you can.`,
        });
      }

      // Wildcard trust: any principal can assume the role.
      if (PRINCIPAL_STAR.test(text) && /assume_role_policy|AssumeRole|principals\s*\{/.test(text)) {
        const m = PRINCIPAL_STAR.exec(text);
        const at = m?.index ?? 0;
        emit({
          file,
          line: ci.lineOf(at),
          evidence: `IAM trust policy allows any principal ("*") to assume the role\n${ci.snippet(at, { after: 0 })}`,
          impact:
            "Any AWS account (or anonymous caller, for a resource policy) can assume this role or use this resource. An attacker simply assumes it and inherits its permissions — a cross-account privilege-escalation path.",
          agentRemediationPrompt: `In ${file}:${ci.lineOf(at)}, scope the trust to specific principals — a named role/service (\`Service = "ecs-tasks.amazonaws.com"\`) or account ARNs — never \`"*"\`, and add an \`aws:SourceAccount\`/\`sts:ExternalId\` condition for cross-account access.`,
        });
      }
    }
  },
);
