-- Apply after both October migrations. Keep the original tables and existing records.
alter type public.food_category add value if not exists 'other';

-- The original listing and rescue FKs point at public.users, not auth.users.
-- Keep only an opaque FK anchor there. Profiles remain authoritative for roles.
insert into public.users(id,email,name,role,organization_id,phone,avatar_initials)
select id::text, id::text || '@account.invalid', 'Member', role::public.user_role,
       organization_id, '', 'FL' from public.profiles
on conflict (id) do nothing;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := new.raw_user_meta_data;
  member_role text := lower(meta->>'role');
  display_name text := left(coalesce(nullif(trim(meta->>'full_name'),''), 'Member'),100);
  org_name text := left(nullif(trim(meta->>'organization_name'),''),120);
  org_id text;
begin
  if member_role is null or member_role not in ('donor','recipient','volunteer') then
    member_role := 'donor';
  end if;
  if member_role in ('donor','recipient') and org_name is not null then
    org_id := 'org-' || new.id::text;
    insert into public.organizations(id,name,type,address,area,city,contact_phone)
    values (org_id, org_name,
      case when member_role = 'donor' then 'restaurant'::public.org_type else 'ngo'::public.org_type end,
      '', '', '', left(coalesce(meta->>'phone',''),32));
  end if;
  insert into public.profiles(id,email,full_name,role,organization_id,organization_name,phone,avatar_initials)
  values (new.id,coalesce(new.email,''),display_name,member_role,org_id,org_name,
    left(meta->>'phone',32),upper(left(display_name,1)||left(split_part(display_name,' ',2),1)));
  insert into public.users(id,email,name,role,organization_id,phone,avatar_initials)
  values (new.id::text,new.id::text || '@account.invalid','Member',member_role::public.user_role,org_id,'','FL');
  return new;
end $$;

-- No API role has column grants on organization_id, role, or email. Keep a
-- trigger as a second guard, while allowing a DBA to bootstrap the first admin.
create or replace function public.prevent_profile_role_escalation()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('anon','authenticated') and
     (new.role,new.organization_id,new.id,new.email) is distinct from
     (old.role,old.organization_id,old.id,old.email) then
    raise exception 'Protected profile fields';
  end if;
  new.updated_at := now();
  return new;
end $$;

revoke all on public.profiles, public.users, public.organizations, public.food_listings,
  public.rescue_requests, public.pickup_assignments, public.impact_records from public, anon, authenticated;
grant select on public.profiles,public.food_listings,public.rescue_requests,public.impact_records to authenticated;
grant select (id,name,type,area,city,categories,storage_capabilities,max_capacity_kg,
              operating_hours,is_verified) on public.organizations to authenticated;
grant update (full_name,phone,avatar_initials) on public.profiles to authenticated;
revoke execute on function public.handle_new_user(), public.prevent_profile_role_escalation(),
  public.is_admin(uuid) from public, anon, authenticated;
drop policy "Profiles are readable by authenticated users" on public.profiles;
drop policy "Organizations are viewable by all verified users" on public.organizations;
drop policy "Active listings are viewable by everyone" on public.food_listings;
drop policy "Donors can create listings" on public.food_listings;
drop policy "Donors can update own listings" on public.food_listings;
drop policy "Users can view relevant rescue requests" on public.rescue_requests;
drop policy "Recipients can create rescue requests" on public.rescue_requests;
drop policy "Parties can update rescue requests" on public.rescue_requests;
drop policy "Impact records are readable by all" on public.impact_records;
drop function public.accept_food_listing(text,numeric,uuid,text,integer,text);

create schema if not exists freshloop_private;
revoke all on schema freshloop_private from public, anon, authenticated;
grant usage on schema freshloop_private to authenticated;

create function freshloop_private.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = (select auth.uid())
$$;
-- Break the recursive RLS dependency between listings and rescue participants.
create function freshloop_private.my_listing_ids() returns setof text
language sql stable security definer set search_path = '' as $$
  select listing_id from public.rescue_requests
  where recipient_id = (select auth.uid())::text or volunteer_id = (select auth.uid())::text
     or (status = 'accepted' and (select freshloop_private.my_role()) = 'volunteer')
$$;
revoke all on function freshloop_private.my_role(),freshloop_private.my_listing_ids() from public, anon;
grant execute on function freshloop_private.my_role(),freshloop_private.my_listing_ids() to authenticated;

create policy own_or_admin on public.profiles for select to authenticated using
  (id = (select auth.uid()) or (select freshloop_private.my_role()) = 'admin');
create policy organization_directory on public.organizations for select to authenticated using
  ((select freshloop_private.my_role()) is not null and
   (is_verified or (select freshloop_private.my_role()) = 'admin' or
   id in (select organization_id from public.food_listings) or
   id = (select organization_id from public.profiles where id = (select auth.uid()))));
create policy inventory on public.food_listings for select to authenticated using
  ((select freshloop_private.my_role()) is not null and
    ((status in ('posted','partially_claimed') and safe_pickup_deadline > now())
    or donor_id = (select auth.uid())::text or (select freshloop_private.my_role()) = 'admin'
    or id in (select freshloop_private.my_listing_ids())));
create policy rescue_participants on public.rescue_requests for select to authenticated using
  ((select freshloop_private.my_role()) is not null and
   (recipient_id = (select auth.uid())::text or volunteer_id = (select auth.uid())::text
   or (select freshloop_private.my_role()) = 'admin'
   or (status = 'accepted' and (select freshloop_private.my_role()) = 'volunteer')
   or listing_id in (select id from public.food_listings where donor_id = (select auth.uid())::text)));
create policy completed_participants on public.impact_records for select to authenticated using
  (rescue_request_id in (select id from public.rescue_requests where status = 'delivered'));

create unique index one_active_rescue on public.rescue_requests(listing_id,recipient_id)
  where status in ('accepted','pickup_scheduled','collected');
create index volunteer_rescues on public.rescue_requests(volunteer_id,listing_id);
create index available_pickups on public.food_listings(safe_pickup_deadline,id)
  where status in ('posted','partially_claimed');
create index rescue_donor_organization on public.food_listings(organization_id);
create index rescue_recipient_organization on public.rescue_requests(recipient_org_id);
create index assignment_rescue on public.pickup_assignments(rescue_request_id);

-- Never convert portions, packs or litres into kilograms without a measurement.
alter table public.impact_records add column quantity numeric(10,2), add column unit text;
update public.impact_records i set quantity=r.quantity, unit=l.unit
  from public.rescue_requests r join public.food_listings l on l.id=r.listing_id
  where r.id=i.rescue_request_id;
alter table public.impact_records alter column quantity set not null, alter column unit set not null,
  drop constraint impact_records_quantity_kg_check,
  add constraint measured_kg check (quantity_kg >= 0);

update public.impact_records set quantity_kg=0, estimated_meals=0, estimated_co2_saved_kg=0
where unit <> 'kg';

create function public.post_listing(p_food_name text,p_category public.food_category,p_quantity numeric,
  p_unit text,p_prepared_at timestamptz,p_expires_at timestamptz,p_deadline timestamptz,
  p_area text,p_storage public.storage_req,p_allergens text[],p_description text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  actor public.profiles;
  listing_id text;
begin
  select * into actor from public.profiles where id = auth.uid();
  if not found or actor.role <> 'donor' or actor.organization_id is null then
    raise exception 'Donor organization required' using errcode='42501';
  end if;
  if p_quantity is null or p_quantity not between 0.01 and 1000000 or round(p_quantity,2) <> p_quantity
    or p_unit is null or p_unit not in ('kg','litres','pieces','portions','packs')
    or p_deadline is null or p_expires_at is null or not isfinite(p_expires_at)
    or p_deadline <= clock_timestamp() or p_deadline >= p_expires_at
    or (p_prepared_at is not null and (not isfinite(p_prepared_at) or p_prepared_at > clock_timestamp()))
    or p_food_name is null or length(trim(p_food_name)) not between 1 and 120
    or p_area is null or length(trim(p_area)) not between 1 and 120
    or length(p_description)>1500 or cardinality(p_allergens)>20 or array_ndims(p_allergens)>1
    or exists (select 1 from unnest(p_allergens) a where a is null or length(a)>64) then
    raise exception 'Invalid listing' using errcode='22023';
  end if;
  insert into public.food_listings(donor_id,organization_id,food_name,category,quantity,available_quantity,
    unit,prepared_at,expires_at,safe_pickup_deadline,pickup_area,storage_requirement,allergens,description)
  values(actor.id::text,actor.organization_id,trim(p_food_name),p_category,p_quantity,p_quantity,
    p_unit,p_prepared_at,p_expires_at,p_deadline,trim(p_area),p_storage,p_allergens,coalesce(p_description,''))
  returning id into listing_id;
  return listing_id;
end $$;

create function public.accept_food_listing(p_listing_id text,p_quantity numeric)
returns text language plpgsql security definer set search_path = '' as $$
declare
  actor public.profiles;
  org public.organizations;
  food public.food_listings;
  rescue_id text;
begin
  select * into actor from public.profiles where id=auth.uid();
  if not found or actor.role <> 'recipient' then
    raise exception 'Recipient required' using errcode='42501';
  end if;
  select * into org from public.organizations where id=actor.organization_id for share;
  if not found or not org.is_verified or org.type not in ('ngo','food_bank','community_kitchen') then
    raise exception 'Recipient verification required' using errcode='42501';
  end if;
  select * into food from public.food_listings where id=p_listing_id for update;
  if not found or food.status not in ('posted','partially_claimed') or food.safe_pickup_deadline<=clock_timestamp()
    or food.organization_id=org.id or p_quantity is null or p_quantity not between 0.01 and food.available_quantity
    or round(p_quantity,2)<>p_quantity or (food.unit='kg' and p_quantity > org.max_capacity_kg)
    or (food.storage_requirement <> 'ambient' and
        not coalesce(food.storage_requirement = any(org.storage_capabilities),false)) then
    raise exception 'Listing unavailable or incompatible' using errcode='22023';
  end if;
  insert into public.rescue_requests(listing_id,recipient_id,recipient_org_id,quantity,match_score,match_explanation)
    values(food.id,actor.id::text,org.id,p_quantity,0,'Verified organization. Pickup deadline, quantity and storage checked at acceptance.')
    returning id into rescue_id;
  update public.food_listings set available_quantity=available_quantity-p_quantity,
    status=case when available_quantity=p_quantity then 'fully_claimed'::public.listing_status
      else 'partially_claimed'::public.listing_status end,updated_at=now() where id=food.id;
  return rescue_id;
end $$;

create function public.advance_rescue(p_id text,p_status public.rescue_status,p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor text := auth.uid()::text;
  member_role text := freshloop_private.my_role();
  r public.rescue_requests;
  food public.food_listings;
  assigned boolean;
  donor boolean;
  recipient boolean;
  kg numeric;
begin
  if actor is null or member_role is null then raise exception 'Sign in required' using errcode='42501'; end if;
  select * into r from public.rescue_requests where id=p_id for update;
  if not found then raise exception 'Rescue unavailable' using errcode='42501'; end if;
  select * into strict food from public.food_listings where id=r.listing_id for update;
  assigned := member_role='volunteer' and coalesce(r.volunteer_id=actor,false);
  donor := member_role='donor' and food.donor_id=actor;
  recipient := member_role='recipient' and r.recipient_id=actor;

  if r.status='accepted' and p_status='pickup_scheduled' and (member_role='volunteer' or recipient)
      and food.safe_pickup_deadline>clock_timestamp() then
    update public.rescue_requests set pickup_scheduled_at=now(),
      volunteer_id=case when member_role='volunteer' then actor end where id=p_id;
    if member_role='volunteer' then
      insert into public.pickup_assignments(rescue_request_id,volunteer_id,scheduled_pickup_time)
        values(p_id,actor,now());
    end if;
  elsif r.status='pickup_scheduled' and p_status='collected' and (assigned or donor)
      and food.safe_pickup_deadline>clock_timestamp() then
    update public.rescue_requests set collected_at=now() where id=p_id;
    update public.pickup_assignments set status='picked_up',actual_pickup_time=now() where rescue_request_id=p_id;
  elsif r.status='collected' and p_status='delivered' and (assigned or recipient) then
    update public.rescue_requests set delivered_at=now() where id=p_id;
    update public.pickup_assignments set status='delivered',delivery_time=now() where rescue_request_id=p_id;
    kg := case when food.unit='kg' then r.quantity else 0 end;
    insert into public.impact_records(rescue_request_id,listing_id,donor_org_id,recipient_org_id,
      food_name,category,quantity,unit,quantity_kg,estimated_meals,estimated_co2_saved_kg)
    values(r.id,food.id,food.organization_id,r.recipient_org_id,food.food_name,food.category,r.quantity,food.unit,kg,
      round(kg * case food.category when 'prepared_meals' then 2.5 when 'frozen' then 2.5
        when 'bakery' then 3 when 'packaged' then 3 when 'beverages' then 4 else 2 end),round(kg*2.5,1));
  elsif r.status in ('accepted','pickup_scheduled') and p_status='cancelled'
      and (assigned or donor or recipient or member_role='admin') and coalesce(length(p_reason),0)<=500 then
    update public.rescue_requests set cancelled_at=now(),cancellation_reason=p_reason where id=p_id;
    update public.pickup_assignments set status='cancelled' where rescue_request_id=p_id;
    update public.food_listings set available_quantity=available_quantity+r.quantity,
      status=case when status in ('cancelled','expired') then status
        when safe_pickup_deadline<=clock_timestamp() then 'expired'::public.listing_status
        when available_quantity+r.quantity=quantity then 'posted'::public.listing_status
        else 'partially_claimed'::public.listing_status end,updated_at=now() where id=food.id;
  else
    raise exception 'Transition not permitted' using errcode='42501';
  end if;
  update public.rescue_requests set status=p_status, updated_at=now() where id=p_id;
end $$;

-- Fixed windows shared by all Next.js instances. One row per account.
create table freshloop_private.ai_usage (
  account uuid primary key references auth.users on delete cascade,
  bucket timestamptz not null, calls integer not null
);
revoke all on freshloop_private.ai_usage from public,anon,authenticated;
create function public.consume_ai_quota() returns boolean
language plpgsql security definer set search_path = '' as $$
declare allowed boolean;
begin
  if freshloop_private.my_role() is null then return false; end if;
  insert into freshloop_private.ai_usage as usage(account,bucket,calls)
  values (auth.uid(),date_trunc('minute',now()),1)
  on conflict(account) do update set bucket=excluded.bucket,
    calls=case when usage.bucket=excluded.bucket then usage.calls+1 else 1 end
  where usage.bucket<>excluded.bucket or usage.calls<10 returning true into allowed;
  return coalesce(allowed,false);
end $$;

revoke all on function public.post_listing(text,public.food_category,numeric,text,timestamptz,timestamptz,timestamptz,text,public.storage_req,text[],text),
  public.accept_food_listing(text,numeric),public.advance_rescue(text,public.rescue_status,text),
  public.consume_ai_quota() from public,anon,authenticated;
grant execute on function public.post_listing(text,public.food_category,numeric,text,timestamptz,timestamptz,timestamptz,text,public.storage_req,text[],text),
  public.accept_food_listing(text,numeric),public.advance_rescue(text,public.rescue_status,text),
  public.consume_ai_quota() to authenticated;

-- Admin review is auditable. Account holders cannot approve their own organization.
create table freshloop_private.organization_reviews (
  id bigint generated always as identity primary key,
  reviewer uuid not null,
  organization_id text not null,
  verified boolean not null,
  reviewed_at timestamptz not null default now()
);
revoke all on freshloop_private.organization_reviews from public,anon,authenticated;

create function public.review_organization(p_org text,p_verified boolean,p_capacity numeric,
  p_storage public.storage_req[],p_area text,p_city text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and role='admin'
                and organization_id is distinct from p_org) then
    raise exception 'Independent administrator required' using errcode='42501';
  end if;
  if p_verified is null or (p_verified and (
      p_capacity is null or p_capacity not between 0.01 and 1000000 or p_capacity<>round(p_capacity,2)
      or p_storage is null or cardinality(p_storage) not between 1 and 4 or array_ndims(p_storage) <> 1
      or array_position(p_storage,null) is not null or p_area is null or p_city is null
      or length(trim(p_area)) not between 1 and 120 or length(trim(p_city)) not between 1 and 120)) then
    raise exception 'Invalid review' using errcode='22023';
  end if;
  update public.organizations set is_verified=p_verified,
    area=case when p_verified then trim(p_area) else area end,
    city=case when p_verified then trim(p_city) else city end,
    max_capacity_kg=case when p_verified then p_capacity else max_capacity_kg end,
    storage_capabilities=case when p_verified then p_storage else storage_capabilities end,
    updated_at=now() where id=p_org;
  if not found then raise exception 'Organization unavailable' using errcode='22023'; end if;
  insert into freshloop_private.organization_reviews(reviewer,organization_id,verified)
    values(auth.uid(),p_org,p_verified);
end $$;
revoke all on function public.review_organization(text,boolean,numeric,public.storage_req[],text,text)
  from public,anon,authenticated;
grant execute on function public.review_organization(text,boolean,numeric,public.storage_req[],text,text)
  to authenticated;
