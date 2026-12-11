import type { RuleDefinition } from "../context/types";
// Agent / MCP config (2)
import { mcp01HardcodedCreds } from "./agent/mcp-01-hardcoded-creds";
import { mcp02UnpinnedServers } from "./agent/mcp-02-unpinned-servers";
import { ai01OutputSink } from "./ai/ai-01-output-sink";
import { ai02NoModeration } from "./ai/ai-02-no-moderation";
import { ai03SystemPromptSecrets } from "./ai/ai-03-system-prompt-secrets";
import { ai04UntrustedInstructions } from "./ai/ai-04-untrusted-instructions";
import { ai05NoModelFallback } from "./ai/ai-05-no-model-fallback";
import { ai06UnboundedHistory } from "./ai/ai-06-unbounded-history";
import { ai07UnpinnedModel } from "./ai/ai-07-unpinned-model";
import { ai08NoEvals } from "./ai/ai-08-no-evals";
// BaaS & edge databases (5)
import { baas01ConvexAuth } from "./baas/baas-01-convex-auth";
import { baas02FirestoreRules } from "./baas/baas-02-firestore-rules";
import { baas03NosqlInjection } from "./baas/baas-03-nosql-injection";
// CI & delivery pipeline (Sprint 19)
import { ci01SecretScanning } from "./ci/ci-01-secret-scanning";
import { ci02CiGate } from "./ci/ci-02-ci-gate";
import { ci03CriticalPathTests } from "./ci/ci-03-critical-path-tests";
import { ci04SmokeTest } from "./ci/ci-04-smoke-test";
import { ci05UnsafeWorkflow } from "./ci/ci-05-unsafe-workflow";
// Client apps (2)
import { client01TauriScopes } from "./client/client-01-tauri-scopes";
import { client02AsyncstorageTokens } from "./client/client-02-asyncstorage-tokens";
import { client03PostMessageOrigin } from "./client/client-03-postmessage-origin";
import { client04DomXss } from "./client/client-04-dom-xss";
import { client05WebStorageToken } from "./client/client-05-web-storage-token";
import { aia01AiInventory } from "./compliance/aia-01-ai-inventory"; // profiles: ["eu-ai-act"]
import { hipaa01NonBaaVendor } from "./compliance/hipaa-01-non-baa-vendor"; // profiles: ["hipaa"]
import { hipaa02PhiAuditLog } from "./compliance/hipaa-02-phi-audit-log"; // profiles: ["hipaa"]
import { hipaa03SessionIdle } from "./compliance/hipaa-03-session-idle"; // profiles: ["hipaa"]
import { lgl01MatterNamespace } from "./compliance/lgl-01-matter-namespace"; // profiles: ["legal-privilege"]
import { lgl02LegalHoldCascade } from "./compliance/lgl-02-legal-hold-cascade"; // profiles: ["legal-privilege"]
import { lgl03AiRetention } from "./compliance/lgl-03-ai-retention"; // profiles: ["legal-privilege"]
import { pci01FloatMoney } from "./compliance/pci-01-float-money"; // profiles: ["fintech-pci"]
import { pci02LedgerMutation } from "./compliance/pci-02-ledger-mutation"; // profiles: ["fintech-pci"]
import { pci03MutationIdempotency } from "./compliance/pci-03-mutation-idempotency"; // profiles: ["fintech-pci"]
// Vector & cache data layer (5)
import { cache01GlobalKeys } from "./data/cache-01-global-keys";
import { cache02NoTtl } from "./data/cache-02-no-ttl";
import { vec01TenantFilter } from "./data/vec-01-tenant-filter";
import { vec02UnauthClient } from "./data/vec-02-unauth-client";
import { vec03MetadataPii } from "./data/vec-03-metadata-pii";
import { dep01VulnerableDependency } from "./deps/dep-01-vulnerable-dependency";
import { dep02TooNewRelease } from "./deps/dep-02-too-new-release";
import { dep03InstallHygiene } from "./deps/dep-03-install-hygiene";
import { edge01UnencryptedReplica } from "./edge/edge-01-unencrypted-replica";
import { edge02D1TenantPredicate } from "./edge/edge-02-d1-tenant-predicate";
import { a11y01InteractiveDom } from "./finops-ops/a11y-01-interactive-dom";
// Pillar 4: FinOps, Payments, Ops & Accessibility (12)
import { fin01InfiniteLoop } from "./finops-ops/fin-01-infinite-loop";
import { fin02AgentLoopCap } from "./finops-ops/fin-02-agent-loop-cap";
import { fin03UnboundedQuery } from "./finops-ops/fin-03-unbounded-query";
import { fin04UnboundedFileUpload } from "./finops-ops/fin-04-unbounded-file-upload";
import { fin05NoOutputTokenCap } from "./finops-ops/fin-05-no-output-token-cap";
import { fin06NoTokenAttribution } from "./finops-ops/fin-06-no-token-attribution";
import { fin07NoUserQuota } from "./finops-ops/fin-07-no-user-quota";
import { fin08ProviderBudgets } from "./finops-ops/fin-08-provider-budgets";
import { fin09UnoptimizedImages } from "./finops-ops/fin-09-unoptimized-images";
import { fin10MissingCaching } from "./finops-ops/fin-10-missing-caching";
import { ops01HealthEndpoint } from "./finops-ops/ops-01-health-endpoint";
import { ops02DbPooler } from "./finops-ops/ops-02-db-pooler";
import { ops03SwallowedErrors } from "./finops-ops/ops-03-swallowed-errors";
import { ops04EnvValidator } from "./finops-ops/ops-04-env-validator";
// Ops readiness + attestation (Sprint 18)
import { ops05AuditTrail } from "./finops-ops/ops-05-audit-trail";
import { ops06ErrorTracking } from "./finops-ops/ops-06-error-tracking";
import { ops07UptimeMonitoring } from "./finops-ops/ops-07-uptime-monitoring";
import { ops08PerformanceMonitoring } from "./finops-ops/ops-08-performance-monitoring";
import { ops09UnsafeMigrations } from "./finops-ops/ops-09-unsafe-migrations";
import { ops10OutboundTimeouts } from "./finops-ops/ops-10-outbound-timeouts";
import { ops11DatabaseBackups } from "./finops-ops/ops-11-database-backups";
import { ops12RestoreDrill } from "./finops-ops/ops-12-restore-drill";
import { ops13RollbackPath } from "./finops-ops/ops-13-rollback-path";
import { ops14StagingEnvironment } from "./finops-ops/ops-14-staging-environment";
import { ops15IncidentRunbook } from "./finops-ops/ops-15-incident-runbook";
import { ops16DrTargets } from "./finops-ops/ops-16-dr-targets";
import { ops17LoadTest } from "./finops-ops/ops-17-load-test";
import { ops18ErrorStates } from "./finops-ops/ops-18-error-states";
import { pay01WebhookIdempotency } from "./finops-ops/pay-01-webhook-idempotency";
import { pay02CreditRace } from "./finops-ops/pay-02-credit-race";
import { pay03ChurnLifecycle } from "./finops-ops/pay-03-churn-lifecycle";
import { pay04ClientAmount } from "./finops-ops/pay-04-client-amount";
import { seo01LaunchMeta } from "./finops-ops/seo-01-launch-meta";
import { seo02StructuredData } from "./finops-ops/seo-02-structured-data";
import { seo03ProdNoindex } from "./finops-ops/seo-03-prod-noindex";
// Infra (3)
import { iac01PublicDataPorts } from "./infra/iac-01-public-data-ports";
import { iac02RootContainer } from "./infra/iac-02-root-container";
import { iac03OverPrivilegedIam } from "./infra/iac-03-over-privileged-iam";
import { iac04EncryptionAtRest } from "./infra/iac-04-encryption-at-rest";
import { sov01TelemetryBeacons } from "./infra/sov-01-telemetry-beacons";
// Pillar 3: EULA, Licensing & Legal Scaffolding (6)
import { leg01Slopsquatting } from "./legal/leg-01-slopsquatting";
import { leg02CopyleftEula } from "./legal/leg-02-copyleft-eula";
import { leg03ClickwrapSchema } from "./legal/leg-03-clickwrap-schema";
import { leg04SubprocessorDrift } from "./legal/leg-04-subprocessor-drift";
import { leg05LegalRoutes } from "./legal/leg-05-legal-routes";
import { leg06AiDisclaimer } from "./legal/leg-06-ai-disclaimer";
import { leg07RetentionSchedule } from "./legal/leg-07-retention-schedule";
import { leg08DsrPath } from "./legal/leg-08-dsr-path";
import { leg09DpaOnRecord } from "./legal/leg-09-dpa-on-record";
import { leg10LicenseNotices } from "./legal/leg-10-license-notices";
import { leg11CookieTrackers } from "./legal/leg-11-cookie-trackers";
import { leg12ContradictedClaims } from "./legal/leg-12-contradicted-claims";
// Pillar 2: Data Protection & Privacy Engineering (7)
import { priv01PiiLogs } from "./privacy/priv-01-pii-logs";
import { priv02DeletionCascade } from "./privacy/priv-02-deletion-cascade";
import { priv03TokenEncryption } from "./privacy/priv-03-token-encryption";
import { priv04ConsentGate } from "./privacy/priv-04-consent-gate";
import { priv05LlmPii } from "./privacy/priv-05-llm-pii";
import { priv06DataExport } from "./privacy/priv-06-data-export";
import { priv07SecurityHeaders } from "./privacy/priv-07-security-headers";
import { py01UnsafeDeserialization } from "./python/py-01-unsafe-deserialization";
import { py02SyncInAsync } from "./python/py-02-sync-in-async";
import { py03AgentExecSinks } from "./python/py-03-agent-exec-sinks";
import { py04SharedState } from "./python/py-04-shared-state";
// Pillar 1: Security & Tenant Isolation (12)
import { sec01Rls } from "./security/sec-01-rls";
import { sec02ViewsRpc } from "./security/sec-02-views-rpc";
import { sec03OrmIdor } from "./security/sec-03-orm-idor";
import { sec04StorageBuckets } from "./security/sec-04-storage-buckets";
import { sec05PublicEnv } from "./security/sec-05-public-env";
import { sec06GitSecrets } from "./security/sec-06-git-secrets";
import { sec07UnauthActions } from "./security/sec-07-unauth-actions";
import { sec08Webhooks } from "./security/sec-08-webhooks";
import { sec09WalletDrain } from "./security/sec-09-wallet-drain";
import { sec10MassAssignment } from "./security/sec-10-mass-assignment";
import { sec11SsrfRedirect } from "./security/sec-11-ssrf-redirect";
import { sec12SqlXss } from "./security/sec-12-sql-xss";
import { sec13Csrf } from "./security/sec-13-csrf";
import { sec14InputValidation } from "./security/sec-14-input-validation";
import { sec15AuthThrottling } from "./security/sec-15-auth-throttling";
import { sec16UploadValidation } from "./security/sec-16-upload-validation";
import { sec17MissingRoleCheck } from "./security/sec-17-missing-role-check";
import { sec18UnauthRead } from "./security/sec-18-unauth-read";
import { sec19SessionConfig } from "./security/sec-19-session-config";
import { sec20ResetTokens } from "./security/sec-20-reset-tokens";
import { sec21EmailVerification } from "./security/sec-21-email-verification";
import { sec22TlsDisabled } from "./security/sec-22-tls-disabled";
import { sec23BoplaOverfetch } from "./security/sec-23-bopla-overfetch";
import { sec24JwtClaims } from "./security/sec-24-jwt-claims";
import { sec25PasswordHash } from "./security/sec-25-password-hash";
import { sec26TimingCompare } from "./security/sec-26-timing-compare";
import { sec27WeakRandom } from "./security/sec-27-weak-random";
import { sec28WeakCipher } from "./security/sec-28-weak-cipher";
import { sec29FailOpenAuthz } from "./security/sec-29-fail-open-authz";
import { sec30HostHeaderUrl } from "./security/sec-30-host-header-url";
import { sec31CsvInjection } from "./security/sec-31-csv-injection";
import { sec32Xxe } from "./security/sec-32-xxe";
// Go / Rust services (3, need the optional ast-grep grammars)
import { sys01UnboundedSpawn } from "./systems/sys-01-unbounded-spawn";
import { sys02RequestUnwrap } from "./systems/sys-02-request-unwrap";
import { sys03DetachedContext } from "./systems/sys-03-detached-context";

export const ALL_STATIC_RULES: readonly RuleDefinition[] = [
  // Security (12)
  sec01Rls,
  sec02ViewsRpc,
  sec03OrmIdor,
  sec04StorageBuckets,
  sec05PublicEnv,
  sec06GitSecrets,
  sec07UnauthActions,
  sec08Webhooks,
  sec09WalletDrain,
  sec10MassAssignment,
  sec11SsrfRedirect,
  sec12SqlXss,
  // Agent / MCP config (2)
  mcp01HardcodedCreds,
  mcp02UnpinnedServers,
  // Vector & cache data layer (5)
  vec01TenantFilter,
  vec02UnauthClient,
  vec03MetadataPii,
  cache01GlobalKeys,
  cache02NoTtl,
  // BaaS & edge databases (5)
  baas01ConvexAuth,
  baas02FirestoreRules,
  baas03NosqlInjection,
  edge01UnencryptedReplica,
  edge02D1TenantPredicate,
  // Infra & client apps (5); SOV-01 is profile-only (`--profile airgap`)
  iac01PublicDataPorts,
  iac02RootContainer,
  iac03OverPrivilegedIam,
  client01TauriScopes,
  client02AsyncstorageTokens,
  client03PostMessageOrigin,
  client04DomXss,
  client05WebStorageToken,
  sov01TelemetryBeacons,
  // Python backends (4)
  py01UnsafeDeserialization,
  py02SyncInAsync,
  py03AgentExecSinks,
  py04SharedState,
  // Go / Rust services (3)
  sys01UnboundedSpawn,
  sys02RequestUnwrap,
  sys03DetachedContext,
  // Dependency risk (3; DEP-01/02 are the only network rules)
  dep01VulnerableDependency,
  dep02TooNewRelease,
  dep03InstallHygiene,
  // Privacy (7)
  priv01PiiLogs,
  priv02DeletionCascade,
  priv03TokenEncryption,
  priv04ConsentGate,
  priv05LlmPii,
  priv06DataExport,
  priv07SecurityHeaders,
  // Legal & EULA (6)
  leg01Slopsquatting,
  leg02CopyleftEula,
  leg03ClickwrapSchema,
  leg04SubprocessorDrift,
  leg05LegalRoutes,
  leg06AiDisclaimer,
  leg07RetentionSchedule,
  leg08DsrPath,
  leg09DpaOnRecord,
  leg10LicenseNotices,
  leg11CookieTrackers,
  leg12ContradictedClaims,
  // FinOps, Payments, Ops & A11y (12)
  fin01InfiniteLoop,
  fin02AgentLoopCap,
  fin03UnboundedQuery,
  pay01WebhookIdempotency,
  pay02CreditRace,
  pay03ChurnLifecycle,
  pay04ClientAmount,
  ops01HealthEndpoint,
  ops02DbPooler,
  ops03SwallowedErrors,
  ops04EnvValidator,
  a11y01InteractiveDom,
  seo01LaunchMeta,
  seo02StructuredData,
  seo03ProdNoindex,
  fin09UnoptimizedImages,
  fin10MissingCaching,
  // Ops readiness & attestation (11)
  ops06ErrorTracking,
  ops07UptimeMonitoring,
  ops08PerformanceMonitoring,
  ops10OutboundTimeouts,
  ops11DatabaseBackups,
  ops12RestoreDrill,
  ops15IncidentRunbook,
  ops16DrTargets,
  ops18ErrorStates,
  iac04EncryptionAtRest,
  fin08ProviderBudgets,
  // CI & delivery pipeline (9)
  ci01SecretScanning,
  ci02CiGate,
  ci03CriticalPathTests,
  ci04SmokeTest,
  ci05UnsafeWorkflow,
  ops09UnsafeMigrations,
  ops13RollbackPath,
  ops14StagingEnvironment,
  ops17LoadTest,
  // Auth, access control & input handling (12)
  sec13Csrf,
  sec14InputValidation,
  sec15AuthThrottling,
  sec16UploadValidation,
  sec17MissingRoleCheck,
  sec18UnauthRead,
  sec19SessionConfig,
  sec20ResetTokens,
  sec21EmailVerification,
  sec22TlsDisabled,
  sec23BoplaOverfetch,
  sec24JwtClaims,
  sec25PasswordHash,
  sec26TimingCompare,
  sec27WeakRandom,
  sec28WeakCipher,
  sec29FailOpenAuthz,
  sec30HostHeaderUrl,
  sec31CsvInjection,
  sec32Xxe,
  ops05AuditTrail,
  fin04UnboundedFileUpload,
  // AI guardrails & token spend (11)
  ai01OutputSink,
  ai02NoModeration,
  ai03SystemPromptSecrets,
  ai04UntrustedInstructions,
  ai05NoModelFallback,
  ai06UnboundedHistory,
  ai07UnpinnedModel,
  ai08NoEvals,
  fin05NoOutputTokenCap,
  fin06NoTokenAttribution,
  fin07NoUserQuota,
  // Compliance profiles (10, profile-only)
  hipaa01NonBaaVendor,
  hipaa02PhiAuditLog,
  hipaa03SessionIdle,
  pci01FloatMoney,
  pci02LedgerMutation,
  pci03MutationIdempotency,
  lgl01MatterNamespace,
  lgl02LegalHoldCascade,
  lgl03AiRetention,
  aia01AiInventory,
] as const;
