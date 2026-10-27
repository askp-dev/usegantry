import { bool, child, iacBlocks } from "../../context/iac";
import { attestExample, emitAttestation } from "../attest-helpers";
import { hasDatabase } from "../finops-ops/ops-helpers";
import { defineRule } from "../helpers";

/** resource type → the attribute that must be true (absent counts as off: AWS defaults these to unencrypted). */
const FLAG: Record<string, string> = {
  aws_db_instance: "storage_encrypted",
  aws_rds_cluster: "storage_encrypted",
  aws_docdb_cluster: "storage_encrypted",
  aws_neptune_cluster: "storage_encrypted",
  aws_ebs_volume: "encrypted",
  aws_efs_file_system: "encrypted",
  aws_elasticache_replication_group: "at_rest_encryption_enabled",
  aws_redshift_cluster: "encrypted",
};
/** CDK / Pulumi (TS/JS/Python) properties that switch encryption off. */
const CODE_OFF =
  /\b(?:storageEncrypted|storage_encrypted|encrypted|atRestEncryptionEnabled|at_rest_encryption_enabled)\s*[:=]\s*(?:false|False)\b|\bBucketEncryption\.UNENCRYPTED\b/;
const CODE_IAC = /^(?:aws-cdk-lib|@aws-cdk\/[\w-]+|@pulumi\/(?:aws|gcp|azure-native)|pulumi-aws|pulumi-gcp)$/;
const CMEK_PROFILES = new Set(["hipaa", "fintech-pci"]);

export const iac04EncryptionAtRest = defineRule(
  { id: "IAC-04", pillar: "SECURITY", severity: "HIGH", title: "Encryption at Rest Disabled in Infrastructure", scope: "repo" },
  (ctx, emit) => {
    const blocks = iacBlocks(ctx);
    const resources = blocks.filter((b) => b.kind === "resource");
    const report = (file: string, line: number, evidence: string, fix: string) =>
      emit({
        file,
        line,
        evidence,
        impact:
          "Data written to this database, bucket or volume sits unencrypted on disk, so a leaked snapshot, a mis-shared backup or a decommissioned drive exposes it in plain text, and most compliance reviews (SOC 2, HIPAA, PCI) fail on it.",
        agentRemediationPrompt: `In ${file}:${line}, ${fix}.`,
      });

    for (const r of resources) {
      const [type, name] = r.labels;
      const id = `${type}.${name}`;
      const flag = FLAG[type];
      if (flag && bool(r.attrs[flag]) !== true && !r.attrs[flag]?.startsWith("var.")) {
        report(
          r.file,
          r.line,
          `${id}: ${flag} ${r.attrs[flag] === undefined ? "not set (defaults to false)" : `= ${r.attrs[flag]}`}`,
          `set \`${flag} = true\` on ${id}${/^aws_(?:db|rds)/.test(type) ? " (changing it on an existing RDS instance forces a replacement: snapshot, copy the snapshot with encryption, restore)" : ""}`,
        );
      }
      if (type === "aws_instance")
        for (const dev of r.blocks.filter((b) => /^(?:root|ebs)_block_device$/.test(b.kind)))
          if (bool(dev.attrs.encrypted) === false)
            report(r.file, dev.line, `${id}: ${dev.kind}.encrypted = false`, `set \`encrypted = true\` in the ${dev.kind} block of ${id}`);
      if (type === "aws_s3_bucket") {
        const ref = new RegExp(String.raw`\baws_s3_bucket\.${name}\.(?:id|bucket)\b`);
        const sse =
          child(r, "server_side_encryption_configuration") ||
          resources.some((o) => o.labels[0] === "aws_s3_bucket_server_side_encryption_configuration" && ref.test(o.attrs.bucket ?? ""));
        if (!sse)
          report(
            r.file,
            r.line,
            `${id}: no server-side encryption configuration`,
            `add an \`aws_s3_bucket_server_side_encryption_configuration\` resource with \`bucket = aws_s3_bucket.${name}.id\` and \`rule { apply_server_side_encryption_by_default { sse_algorithm = "aws:kms" } }\``,
          );
      }
      if (type === "google_sql_database_instance" && !r.attrs.encryption_key_name && (ctx.config.profiles ?? []).some((p) => CMEK_PROFILES.has(p)))
        report(
          r.file,
          r.line,
          `${id}: no encryption_key_name (CMEK) under the ${(ctx.config.profiles ?? []).filter((p) => CMEK_PROFILES.has(p)).join("/")} profile`,
          `set \`encryption_key_name = google_kms_crypto_key.<key>.id\` on ${id} so the data is encrypted with a customer-managed key`,
        );
    }

    // CDK / Pulumi programs.
    let codeIac = false;
    if ([...ctx.dependencies.values()].some((d) => CODE_IAC.test(d.name)))
      for (const file of ctx.files.all) {
        if (!/\.(?:[cm]?[jt]s|py)$/.test(file)) continue;
        const ci = ctx.getCode(file);
        if (!/aws-cdk-lib|@aws-cdk\/|@pulumi\/|\bpulumi_\w+|\baws_cdk\b/.test(ci.noComments)) continue;
        codeIac = true;
        for (const m of ci.findAll(new RegExp(CODE_OFF.source, "g"), "masked"))
          report(file, ci.lineOf(m.index), ci.snippet(m.index), "set the property to `true` (`BucketEncryption.KMS` or `S3_MANAGED` for buckets)");
      }

    if (blocks.length || codeIac || !hasDatabase(ctx)) return;
    emitAttestation(ctx, emit, "encryptionAtRest", {
      evidencePrefix: "no IaC in the repo to show the database and storage are encrypted at rest",
      impact: "Nobody has confirmed the production database, backups and buckets are encrypted on disk, which every customer security review will ask.",
      agentRemediationPrompt: `Confirm encryption at rest at each provider (Supabase, Neon, PlanetScale, Vercel Blob and S3 encrypt by default; self-managed volumes may not), then record it in gantry.config.json: ${attestExample("encryptionAtRest", { database: "provider-managed AES-256", storage: "provider-managed" })}.`,
    });
  },
);
