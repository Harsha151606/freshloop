-- Restrict the API to the profile projection used by SSR and the admin count.
-- Account email comes from Auth. Contact fields remain private.
revoke select on public.profiles from authenticated;
grant select (id, full_name, role, organization_id, organization_name, avatar_initials)
  on public.profiles to authenticated;
alter table public.profiles add constraint profile_display_limits check (
  char_length(btrim(full_name)) between 1 and 100
  and char_length(phone) <= 32 and char_length(avatar_initials) <= 8
) not valid;

-- Accept and pickup are separate transactions. Lock the current membership
-- and review records again, including when the volunteer or donor acts.
-- Keep cancellation and completed physical handovers recordable.
create function freshloop_private.check_rescue_handoff()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  food public.food_listings;
  recipient_org public.organizations;
begin
  if new.status not in ('accepted','pickup_scheduled','collected') then return new; end if;
  select * into strict food from public.food_listings where id = new.listing_id for share;
  perform 1 from public.profiles
    where id = food.donor_id::uuid and role = 'donor' and organization_id = food.organization_id
    for share;
  if not found then
    raise exception 'Donor membership required' using errcode='42501';
  end if;

  select o.* into recipient_org from public.organizations o
    join public.profiles p on p.organization_id=o.id
    where o.id=new.recipient_org_id and p.id=new.recipient_id::uuid
      and p.role='recipient' and o.is_verified and o.type in ('ngo','food_bank','community_kitchen')
    for share of o,p;
  if not found then
    raise exception 'Recipient verification required' using errcode='42501';
  end if;
  if food.status in ('expired','cancelled') or food.safe_pickup_deadline <= clock_timestamp()
      or food.expires_at <= clock_timestamp()
      or (food.unit='kg' and new.quantity > recipient_org.max_capacity_kg)
      or (food.storage_requirement <> 'ambient' and
        not coalesce(food.storage_requirement = any(recipient_org.storage_capabilities),false)) then
    raise exception 'Listing unavailable or incompatible' using errcode='22023';
  end if;
  return new;
end $$;
revoke all on function freshloop_private.check_rescue_handoff() from public, anon, authenticated;
create trigger check_rescue_handoff before insert or update of status on public.rescue_requests
  for each row execute function freshloop_private.check_rescue_handoff();

-- Keep the public API closed to unregistered browser clients even if
-- anonymous sign-ins are enabled later. FreshLoop uses email accounts.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := new.raw_user_meta_data;
  member_role text := lower(meta->>'role');
  display_name text := coalesce(nullif(trim(left(meta->>'full_name',100)),''), 'Member');
  org_name text := left(nullif(trim(meta->>'organization_name'),''),120);
  org_id text;
begin
  if new.is_anonymous is true or nullif(trim(new.email),'') is null then
    raise exception 'Email account required' using errcode='42501';
  end if;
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
revoke execute on function public.handle_new_user() from public, anon, authenticated;
