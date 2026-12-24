-- Keep the privileged, identity-checking implementations outside the Data API.
-- The public functions forward their arguments under the caller's privileges.
-- Authenticated callers have USAGE on freshloop_private, but no table grants.
alter table freshloop_private.ai_usage enable row level security;
alter table freshloop_private.organization_reviews enable row level security;

create index impact_donor_org on public.impact_records(donor_org_id);
create index impact_recipient_org on public.impact_records(recipient_org_id);
create index impact_listing on public.impact_records(listing_id);
create index assignment_volunteer on public.pickup_assignments(volunteer_id);
create index users_organization on public.users(organization_id);

alter function public.post_listing(text,public.food_category,numeric,text,timestamptz,timestamptz,timestamptz,text,public.storage_req,text[],text) set schema freshloop_private;
revoke all on function freshloop_private.post_listing(text,public.food_category,numeric,text,timestamptz,timestamptz,timestamptz,text,public.storage_req,text[],text) from public, anon;
grant execute on function freshloop_private.post_listing(text,public.food_category,numeric,text,timestamptz,timestamptz,timestamptz,text,public.storage_req,text[],text) to authenticated;
create function public.post_listing(p_food_name text,p_category public.food_category,p_quantity numeric,
  p_unit text,p_prepared_at timestamptz,p_expires_at timestamptz,p_deadline timestamptz,
  p_area text,p_storage public.storage_req,p_allergens text[],p_description text)
returns text language sql security invoker set search_path = '' as $$
  select freshloop_private.post_listing(p_food_name, p_category, p_quantity, p_unit, p_prepared_at, p_expires_at, p_deadline, p_area, p_storage, p_allergens, p_description)
$$;
revoke all on function public.post_listing(text,public.food_category,numeric,text,timestamptz,timestamptz,timestamptz,text,public.storage_req,text[],text) from public, anon;
grant execute on function public.post_listing(text,public.food_category,numeric,text,timestamptz,timestamptz,timestamptz,text,public.storage_req,text[],text) to authenticated;

alter function public.accept_food_listing(text,numeric) set schema freshloop_private;
revoke all on function freshloop_private.accept_food_listing(text,numeric) from public, anon;
grant execute on function freshloop_private.accept_food_listing(text,numeric) to authenticated;
create function public.accept_food_listing(p_listing_id text,p_quantity numeric)
returns text language sql security invoker set search_path = '' as $$
  select freshloop_private.accept_food_listing(p_listing_id, p_quantity)
$$;
revoke all on function public.accept_food_listing(text,numeric) from public, anon;
grant execute on function public.accept_food_listing(text,numeric) to authenticated;

alter function public.advance_rescue(text,public.rescue_status,text) set schema freshloop_private;
revoke all on function freshloop_private.advance_rescue(text,public.rescue_status,text) from public, anon;
grant execute on function freshloop_private.advance_rescue(text,public.rescue_status,text) to authenticated;
create function public.advance_rescue(p_id text,p_status public.rescue_status,p_reason text default null)
returns void language sql security invoker set search_path = '' as $$
  select freshloop_private.advance_rescue(p_id, p_status, p_reason)
$$;
revoke all on function public.advance_rescue(text,public.rescue_status,text) from public, anon;
grant execute on function public.advance_rescue(text,public.rescue_status,text) to authenticated;

alter function public.consume_ai_quota() set schema freshloop_private;
revoke all on function freshloop_private.consume_ai_quota() from public, anon;
grant execute on function freshloop_private.consume_ai_quota() to authenticated;
create function public.consume_ai_quota()
returns boolean language sql security invoker set search_path = '' as $$
  select freshloop_private.consume_ai_quota()
$$;
revoke all on function public.consume_ai_quota() from public, anon;
grant execute on function public.consume_ai_quota() to authenticated;

alter function public.review_organization(text,boolean,numeric,public.storage_req[],text,text) set schema freshloop_private;
revoke all on function freshloop_private.review_organization(text,boolean,numeric,public.storage_req[],text,text) from public, anon;
grant execute on function freshloop_private.review_organization(text,boolean,numeric,public.storage_req[],text,text) to authenticated;
create function public.review_organization(p_org text,p_verified boolean,p_capacity numeric,
  p_storage public.storage_req[],p_area text,p_city text)
returns void language sql security invoker set search_path = '' as $$
  select freshloop_private.review_organization(p_org, p_verified, p_capacity, p_storage, p_area, p_city)
$$;
revoke all on function public.review_organization(text,boolean,numeric,public.storage_req[],text,text) from public, anon;
grant execute on function public.review_organization(text,boolean,numeric,public.storage_req[],text,text) to authenticated;
