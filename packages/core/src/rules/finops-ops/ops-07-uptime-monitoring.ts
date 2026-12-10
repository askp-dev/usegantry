import { iacResources } from "../../context/iac";
import { attestExample, emitAttestation } from "../attest-helpers";
import { defineRule } from "../helpers";
import { isDeployableApp } from "./ops-helpers";

const MONITOR_FILE =
  /(?:^|\/)(?:checkly\.config\.[jt]s|__checks__\/|[\w.-]+\.check\.[jt]s$|monitors?\/|uptime[\w.-]*\.(?:ya?ml|json)$|\.better-?stack|betteruptime[\w.-]*\.(?:ya?ml|json)$)/i;
const MONITOR_RESOURCE =
  /^(?:checkly_check|checkly_check_group|betteruptime_monitor|uptimerobot_monitor|datadog_synthetics_test|datadog_monitor|sentry_issue_alert|sentry_metric_alert|sentry_uptime_monitor|newrelic_synthetics_\w+|google_monitoring_uptime_check_config|aws_route53_health_check|pagerduty_service|grafana_synthetic_monitoring_check)$/;

export const ops07UptimeMonitoring = defineRule(
  { id: "OPS-07", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Uptime Monitoring or Alert Routing", scope: "repo" },
  (ctx, emit) => {
    if (!isDeployableApp(ctx)) return;
    if (ctx.files.all.some((f) => MONITOR_FILE.test(f)) || iacResources(ctx, MONITOR_RESOURCE).length || ctx.dependencies.has("checkly")) return;
    emitAttestation(ctx, emit, "uptime", {
      evidencePrefix: "no Checkly config, monitors/ folder, or Better Stack / UptimeRobot / Datadog / Sentry alert resources in IaC",
      impact: "If the site goes down at night nobody is paged; customers find the outage first and you find out from them.",
      agentRemediationPrompt: `Add uptime monitoring as code (e.g. \`checkly.config.ts\` with a check on \`/api/health\`, or a \`betteruptime_monitor\` / \`uptimerobot_monitor\` Terraform resource) routed to an alert channel (Slack, PagerDuty, SMS). If it's configured in a dashboard instead, record it in gantry.config.json: ${attestExample("uptime", { provider: "betterstack", alertChannel: "pagerduty" })}.`,
    });
  },
);
