# Incident runbook

## Owner and escalation
- Owner: Platform team (on-call rotation in PagerDuty, "clean-saas-prod")
- Escalation: on-call engineer → engineering lead → CTO, 15 minutes per step

## Roll back a deploy
Vercel → Deployments → pick the last good deployment → "Promote to Production". Or `vercel rollback`.

## Rotate a key
1. Create a new key at the provider (Stripe, OpenAI, Supabase, Upstash, Qdrant).
2. Update it in Vercel → Settings → Environment Variables and redeploy.
3. Revoke the old key. Key rotation is logged in the incident channel.

## Restore the database
Supabase → Database → Backups → Point in time → restore to a new project, verify row counts, then swap `DATABASE_URL`.

## Status update
Post on the status page (status.northwind.example) within 15 minutes and every 30 minutes until resolved.

## Disaster recovery targets
- RTO: 4 hours
- RPO: 1 hour (Supabase PITR)
