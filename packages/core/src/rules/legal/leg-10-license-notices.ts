import { defineRule } from "../helpers";
import { NOTICES_FILE, shippedArtifact } from "./legal-facts";

const GENERATOR =
  /license-checker|generate-license-file|oss-attribution-generator|license-report|licensee|cargo[- ]about|cargo-bundle-licenses|go-licenses|pip-licenses|webpack-license-plugin|rollup-plugin-license|vite-plugin-license|@quantco\/pnpm-licenses|third-party-notices/;
const NO_LICENSE = /^(?:UNLICENSED|NONE|UNKNOWN|SEE LICENSE IN .*|NOASSERTION)$/i;

export const leg10LicenseNotices = defineRule(
  { id: "LEG-10", pillar: "LEGAL", severity: "MEDIUM", title: "Third-Party License Notices Missing", scope: "repo" },
  (ctx, emit) => {
    // Unlicensed or unknown-license prod deps: no right to redistribute (or, strictly, to use) the code at all.
    // Only ecosystems whose lockfile/metadata records licenses at all can show a missing one.
    const recorded = new Set([...ctx.dependencies.values()].filter((d) => d.spdxLicense).map((d) => d.ecosystem ?? "npm"));
    for (const d of ctx.dependencies.values()) {
      if (!d.isDirect || d.isDev || d.isLocal) continue;
      const lic = d.spdxLicense?.trim();
      if (lic ? !NO_LICENSE.test(lic) : !recorded.has(d.ecosystem ?? "npm")) continue;
      emit({
        file: d.declaredIn ?? "package.json",
        line: d.declaredLine ?? 1,
        severity: "HIGH",
        evidence: `${d.name}@${d.version}: ${lic ? `license "${lic}"` : "no license declared"}`,
        impact: `${d.name} grants no license, so by default all rights are reserved by its author. Shipping or running it is copyright infringement risk, and acquirers' and enterprise customers' license scans flag it.`,
        agentRemediationPrompt: `Check ${d.name}'s repository for a LICENSE file. If there is none, replace it with a licensed alternative (or get written permission from the author), then remove it from ${d.declaredIn ?? "package.json"}.`,
      });
    }
    const ships = shippedArtifact(ctx);
    if (!ships) return;
    const scripts = JSON.stringify(ctx.packageJson?.scripts ?? {});
    const has =
      ctx.files.all.some((f) => NOTICES_FILE.test(f)) ||
      ctx.routes.some((r) => /\/licen[cs]es\b|\/third-party|\/open-source|\/attributions?/.test(r.urlPath)) ||
      ctx.files.all.some((f) => /(^|\/)(?:app|pages|routes)\/(?:.*\/)?(?:licenses|third-party|open-source|attributions?)\//.test(f)) ||
      GENERATOR.test(scripts) ||
      [...ctx.dependencies.keys()].some((n) => GENERATOR.test(n));
    if (has) return;
    const prod = [...ctx.dependencies.values()].filter((d) => !d.isDev).length;
    emit({
      file: ctx.packageJson ? "package.json" : (ctx.files.all.find((f) => /Cargo\.toml$|go\.mod$|pyproject\.toml$/.test(f)) ?? "package.json"),
      line: 1,
      evidence: `ships a ${ships} with ${prod} production dependencies and no THIRD_PARTY_NOTICES, /licenses route or notices generator`,
      impact:
        "MIT, BSD, Apache-2.0 and ISC all require the copyright notice and license text to travel with every copy you distribute. A shipped binary, app or image without them is in breach of each license, and app-store and enterprise reviews ask for the notices file.",
      agentRemediationPrompt:
        "Run `gantry legal --sync` to generate THIRD_PARTY_NOTICES.md from the lockfile, bundle it with the artifact (desktop: resources; mobile: an in-app Licenses screen; Docker: COPY it into the image), and regenerate it in the release workflow.",
    });
  },
);
