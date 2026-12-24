-- Read-only checks for databases that already have both October migrations.
-- Run as a database administrator in staging, before the December migration.
-- Resolve active duplicates before adding the unique index. Review other results
-- against your approved membership records. This script never repairs or deletes data.
select listing_id, recipient_id, count(*) as open_claims
from public.rescue_requests
where status in ('accepted','pickup_scheduled','collected')
group by listing_id, recipient_id having count(*) > 1;

select u.id as missing_profile
from auth.users u left join public.profiles p on p.id=u.id where p.id is null;

select p.id, p.role, p.organization_id, o.type, o.is_verified
from public.profiles p left join public.organizations o on o.id=p.organization_id
where p.role='admin' or p.role in ('donor','recipient')
order by p.organization_id, p.id;

select p.id, p.organization_id as profile_organization, u.organization_id as legacy_organization
from public.profiles p join public.users u on u.id=p.id::text
where p.organization_id is distinct from u.organization_id or p.role<>u.role::text;

select l.id as listing_to_review from public.food_listings l
left join public.profiles p on l.donor_id=p.id::text
where p.id is null or p.organization_id is distinct from l.organization_id
   or l.unit not in ('kg','litres','pieces','portions','packs');

select r.id as rescue_to_review from public.rescue_requests r
left join public.profiles p on r.recipient_id=p.id::text
where p.id is null or p.organization_id is distinct from r.recipient_org_id;

select l.id, l.quantity, l.available_quantity,
       coalesce(sum(r.quantity) filter (where r.status<>'cancelled'),0) as reserved_or_delivered
from public.food_listings l left join public.rescue_requests r on r.listing_id=l.id
group by l.id
having l.quantity<>l.available_quantity+coalesce(sum(r.quantity) filter (where r.status<>'cancelled'),0);
