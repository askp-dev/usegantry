// One entry point for `gantry legal`, the MCP `sync_stack_legal_docs` tool and the UI legal studio, so all three
// write the same set: legal docs + safe-harbor bundle (+ AI_INVENTORY.md under the eu-ai-act profile).
import type { LegalManifest, RepoContext } from "../context/types";
import { requireFeature } from "../entitlements";
import { compileAiInventory } from "./ai-inventory";
import { compileLegalDocs, type LegalChange, writeChanges } from "./legal-compiler";
import { compileSafeHarbor, type SafeHarborResult } from "./safe-harbor";

export interface LegalSyncResult {
  manifest: LegalManifest;
  changes: LegalChange[];
  skipped: SafeHarborResult["skipped"];
}

export function syncLegal(ctx: RepoContext, opts: { apply?: boolean; now?: Date } = {}): LegalSyncResult {
  const { manifest, changes } = compileLegalDocs(ctx, opts);
  const harbor = compileSafeHarbor(ctx, opts);
  // eu-ai-act also compiles AI_INVENTORY.md (agency tier, like every profile).
  const aiAct = ctx.config.profiles?.includes("eu-ai-act");
  if (aiAct) requireFeature("profiles");
  const inventory = aiAct ? writeChanges(ctx, compileAiInventory(ctx), opts.apply === true) : [];
  return { manifest, changes: [...changes, ...harbor.changes, ...inventory], skipped: harbor.skipped };
}
