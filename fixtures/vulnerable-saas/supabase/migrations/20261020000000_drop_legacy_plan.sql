-- Plans moved to Stripe; the old column is no longer read by the new code.
alter table public.profiles drop column legacy_plan;
