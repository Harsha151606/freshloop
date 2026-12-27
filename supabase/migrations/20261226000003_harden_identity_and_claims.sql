-- Extend the five existing migrations. Identity, donor authorization and the
-- default listing checks remain in the private functions installed previously.
-- Legacy count-only records keep a null weight. Never infer kg from a count.
alter table public.food_listings add column weight_per_unit_kg numeric(13,6)
  check (weight_per_unit_kg > 0 and weight_per_unit_kg <= 1000000
    and quantity * weight_per_unit_kg <= 1000000);
-- Preserve all eight integer digits of numeric(10,2) while allowing the
-- eight fractional digits from quantity (2) times measured unit weight (6).
alter table public.impact_records alter column quantity_kg type numeric(16,8);

create function freshloop_private.post_measured_listing(p_food_name text,p_category public.food_category,p_quantity numeric,
  p_unit text,p_prepared_at timestamptz,p_expires_at timestamptz,p_deadline timestamptz,
  p_area text,p_storage public.storage_req,p_allergens text[],p_description text,p_weight_per_unit_kg numeric)
returns text language plpgsql security definer set search_path = '' as $$
declare
  listing_id text;
begin
  if p_weight_per_unit_kg is null or p_weight_per_unit_kg <= 0 or p_weight_per_unit_kg > 1000000
    or round(p_weight_per_unit_kg,6) <> p_weight_per_unit_kg
    or p_quantity * p_weight_per_unit_kg > 1000000
    or (p_unit = 'kg' and p_weight_per_unit_kg <> 1) then
    raise exception 'Invalid measured weight' using errcode='22023';
  end if;
  listing_id := freshloop_private.post_listing(p_food_name,p_category,p_quantity,p_unit,p_prepared_at,p_expires_at,p_deadline,
    p_area,p_storage,p_allergens,p_description);
  update public.food_listings set weight_per_unit_kg=p_weight_per_unit_kg where id=listing_id;
  return listing_id;
end $$;

create function public.post_measured_listing(p_food_name text,p_category public.food_category,p_quantity numeric,
  p_unit text,p_prepared_at timestamptz,p_expires_at timestamptz,p_deadline timestamptz,
  p_area text,p_storage public.storage_req,p_allergens text[],p_description text,p_weight_per_unit_kg numeric)
returns text language sql security invoker set search_path = '' as $$
  select freshloop_private.post_measured_listing(p_food_name,p_category,p_quantity,p_unit,p_prepared_at,p_expires_at,p_deadline,
    p_area,p_storage,p_allergens,p_description,p_weight_per_unit_kg)
$$;
revoke all on function freshloop_private.post_measured_listing(text,public.food_category,numeric,text,timestamptz,timestamptz,timestamptz,text,public.storage_req,text[],text,numeric),
  public.post_measured_listing(text,public.food_category,numeric,text,timestamptz,timestamptz,timestamptz,text,public.storage_req,text[],text,numeric) from public, anon;
grant execute on function freshloop_private.post_measured_listing(text,public.food_category,numeric,text,timestamptz,timestamptz,timestamptz,text,public.storage_req,text[],text,numeric),
  public.post_measured_listing(text,public.food_category,numeric,text,timestamptz,timestamptz,timestamptz,text,public.storage_req,text[],text,numeric) to authenticated;

-- Reuse the row and membership locks at claim, scheduling and collection.
create or replace function freshloop_private.check_rescue_handoff()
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
      or (new.quantity * case when food.unit='kg' then 1 else food.weight_per_unit_kg end
          > recipient_org.max_capacity_kg)
      or (food.storage_requirement <> 'ambient' and
        not coalesce(food.storage_requirement = any(recipient_org.storage_capabilities),false)) then
    raise exception 'Listing unavailable or incompatible' using errcode='22023';
  end if;
  return new;
end $$;
revoke all on function freshloop_private.check_rescue_handoff() from public, anon, authenticated;

-- Keep legacy unmeasured handovers recordable with zero kg. For new weighed
-- goods use exact decimal multiplication before computing impact.
create function freshloop_private.measure_impact()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  food public.food_listings;
begin
  select * into strict food from public.food_listings where id = new.listing_id;
  if not isfinite(food.expires_at) or food.expires_at <= clock_timestamp() then
    new.quantity_kg := 0;
  elsif food.unit <> 'kg' and food.weight_per_unit_kg is not null then
    new.quantity_kg := new.quantity * food.weight_per_unit_kg;
  else
    return new;
  end if;
  new.estimated_meals := round(new.quantity_kg * case food.category
    when 'prepared_meals' then 2.5 when 'frozen' then 2.5
    when 'bakery' then 3 when 'packaged' then 3 when 'beverages' then 4 else 2 end);
  new.estimated_co2_saved_kg := round(new.quantity_kg * 2.5,1);
  return new;
end $$;
revoke all on function freshloop_private.measure_impact() from public, anon, authenticated;
create trigger measure_impact before insert on public.impact_records
  for each row execute function freshloop_private.measure_impact();
