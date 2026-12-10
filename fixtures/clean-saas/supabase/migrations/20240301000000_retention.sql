-- Retention schedule (pg_cron): operational tables are purged nightly; the policy's RETENTION block lists the periods.
create extension if not exists pg_cron;

select cron.schedule('purge-webhook-events', '15 3 * * *', $$delete from processed_webhook_events where "processedAt" < now() - interval '30 days'$$);
select cron.schedule('purge-reset-tokens', '20 3 * * *', $$delete from password_reset_tokens where "expiresAt" < now() - interval '1 day'$$);
select cron.schedule('purge-audit-logs', '25 3 * * *', $$delete from audit_logs where "createdAt" < now() - interval '1 year'$$);
select cron.schedule('purge-llm-usage', '30 3 * * *', $$delete from llm_usage where "createdAt" < now() - interval '13 months'$$);
