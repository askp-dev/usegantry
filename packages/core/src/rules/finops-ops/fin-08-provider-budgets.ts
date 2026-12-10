import { iacBlocks } from "../../context/iac";
import { attestExample, emitAttestation } from "../attest-helpers";
import { defineRule } from "../helpers";

/** Usage-billed vendor categories (a runaway loop or abuse turns into a bill). */
const METERED = /^AI \/ (?:LLM|Model|Voice|Speech|Image)|Database|Backend-as-a-Service|Vector Database|Redis|Cache Hosting|Object Storage/;
/** Hosting platforms, by the deploy file that names them. */
const PLATFORMS: Array<[string, string, string[]]> = [
  ["vercel", "Vercel", ["vercel.json"]],
  ["cloudflare", "Cloudflare", ["wrangler.toml", "wrangler.json", "wrangler.jsonc"]],
  ["netlify", "Netlify", ["netlify.toml"]],
  ["fly", "Fly.io", ["fly.toml"]],
  ["render", "Render", ["render.yaml"]],
  ["railway", "Railway", ["railway.json", "railway.toml"]],
];
/** Cloud provider → resource prefix and the IaC budget resource that covers it. */
const CLOUDS: Array<[string, string, RegExp, RegExp]> = [
  ["aws", "AWS", /^aws_/, /^aws_budgets_budget$/],
  ["gcp", "Google Cloud", /^google_/, /^google_billing_budget$/],
  ["azure", "Azure", /^azurerm_/, /^azurerm_consumption_budget_\w+$/],
];

export const fin08ProviderBudgets = defineRule(
  { id: "FIN-08", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Provider Budget or Billing Alerts", scope: "repo" },
  (ctx, emit) => {
    const vendors = new Map<string, string>();
    for (const v of ctx.detectedSubprocessors) if (METERED.test(v.category)) vendors.set(v.id, v.entityName);
    for (const [id, name, files] of PLATFORMS) if (files.some((f) => ctx.hasFile(f))) vendors.set(id, name);
    const resources = iacBlocks(ctx).filter((b) => b.kind === "resource");
    for (const [id, name, prefix, budget] of CLOUDS) {
      const types = resources.map((r) => r.labels[0] ?? "");
      if (!types.some((t) => prefix.test(t))) continue;
      if (types.some((t) => budget.test(t))) vendors.delete(id);
      else vendors.set(id, name);
    }
    for (const [id, name] of vendors)
      emitAttestation(ctx, emit, `budgets.${id}`, {
        evidencePrefix: `${name} bills by usage and has no budget or billing alert on record`,
        impact: `Nothing caps or flags ${name} spend: a retry loop, a leaked key or a traffic spike runs up the bill for days before the invoice arrives.`,
        agentRemediationPrompt: `Set a hard spend limit and an alert threshold in the ${name} billing dashboard${["aws", "gcp", "azure"].includes(id) ? ` (or as code: \`${id === "aws" ? "aws_budgets_budget" : id === "gcp" ? "google_billing_budget" : "azurerm_consumption_budget_subscription"}\` with a notification at 80%)` : ""}, then record it in gantry.config.json: ${attestExample(`budgets.${id}`, { hardLimitUsd: 200, alertAtUsd: 100 })}.`,
      });
  },
);
