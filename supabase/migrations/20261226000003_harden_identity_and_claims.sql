-- Forward migration: apply through the normal migration process, never edit
-- previously deployed migrations. Data conflicts intentionally abort atomically.
ALTER TYPE public.food_category ADD VALUE IF NOT EXISTS 'other';
ALTER TABLE public.food_listings ADD COLUMN IF NOT EXISTS weight_per_unit_kg NUMERIC(14,6)
  CHECK (weight_per_unit_kg > 0 AND weight_per_unit_kg <= 1000000);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role TEXT := lower(coalesce(NEW.raw_user_meta_data->>'role','donor'));
  v_name TEXT := coalesce(nullif(trim(NEW.raw_user_meta_data->>'full_name'),''),split_part(NEW.email,'@',1),'User');
  v_org_name TEXT := nullif(trim(NEW.raw_user_meta_data->>'organization_name'),'');
  v_org TEXT;
BEGIN
  IF v_role NOT IN ('donor','recipient','volunteer') THEN v_role := 'donor'; END IF;
  IF v_role IN ('donor','recipient') THEN
    v_org := 'org-' || NEW.id::text;
    INSERT INTO public.organizations(id,name,type,address,area,city,contact_phone)
    VALUES(v_org,coalesce(v_org_name,'My Organization'),
      CASE WHEN v_role='donor' THEN 'restaurant'::public.org_type ELSE 'ngo'::public.org_type END,
      'Not provided','Not provided','Not provided',coalesce(NEW.raw_user_meta_data->>'phone',''));
  END IF;
  INSERT INTO public.profiles(id,email,full_name,role,organization_id,organization_name,phone,avatar_initials)
  VALUES(NEW.id,coalesce(NEW.email,''),v_name,v_role,v_org,v_org_name,NEW.raw_user_meta_data->>'phone',upper(left(v_name,2)));
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_application_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.users(id,email,name,role,organization_id,phone,avatar_initials)
  VALUES(NEW.id::text,NEW.email,NEW.full_name,NEW.role::public.user_role,NEW.organization_id,coalesce(NEW.phone,''),NEW.avatar_initials)
  ON CONFLICT(id) DO UPDATE SET email=EXCLUDED.email,name=EXCLUDED.name,role=EXCLUDED.role,
    organization_id=EXCLUDED.organization_id,phone=EXCLUDED.phone,avatar_initials=EXCLUDED.avatar_initials,updated_at=now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_application_user AFTER INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_application_user();
INSERT INTO public.users(id,email,name,role,organization_id,phone,avatar_initials)
SELECT id::text,email,full_name,role::public.user_role,organization_id,coalesce(phone,''),avatar_initials FROM public.profiles
ON CONFLICT(id) DO UPDATE SET email=EXCLUDED.email,name=EXCLUDED.name,role=EXCLUDED.role,
  organization_id=EXCLUDED.organization_id,phone=EXCLUDED.phone,avatar_initials=EXCLUDED.avatar_initials;

CREATE OR REPLACE FUNCTION public.prevent_profile_role_escalation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- An authenticated account may not self-select membership or identity fields.
  -- Trusted maintenance without an auth.uid() is permitted for service/admin tools.
  IF auth.uid() IS NOT NULL AND NOT public.is_admin(auth.uid()) AND
     (NEW.role IS DISTINCT FROM OLD.role OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.id IS DISTINCT FROM OLD.id OR NEW.email IS DISTINCT FROM OLD.email) THEN
    RAISE EXCEPTION 'Account identity and membership cannot be self-modified';
  END IF;
  NEW.updated_at := now(); RETURN NEW;
END;
$$;
DROP POLICY "Profiles are readable by authenticated users" ON public.profiles;
CREATE POLICY "Read own profile or administer" ON public.profiles FOR SELECT TO authenticated
  USING(id=auth.uid() OR public.is_admin(auth.uid()));
REVOKE ALL ON public.profiles,public.users FROM anon;
REVOKE INSERT,UPDATE,DELETE ON public.profiles,public.users FROM authenticated;
GRANT UPDATE(full_name,phone,avatar_initials) ON public.profiles TO authenticated;
GRANT SELECT ON public.profiles,public.users TO authenticated;
CREATE POLICY "Read own application user" ON public.users FOR SELECT TO authenticated
  USING(id=auth.uid()::text OR public.is_admin(auth.uid()));
DROP POLICY "Organizations are viewable by all verified users" ON public.organizations;
CREATE POLICY "Authenticated organization directory" ON public.organizations FOR SELECT TO authenticated USING(true);
REVOKE ALL ON public.organizations FROM anon;
REVOKE INSERT,UPDATE,DELETE ON public.organizations FROM authenticated;
GRANT SELECT ON public.organizations TO authenticated;

DROP POLICY "Donors can create listings" ON public.food_listings;
CREATE POLICY "Donors create owned inventory" ON public.food_listings FOR INSERT TO authenticated WITH CHECK(
  donor_id=auth.uid()::text AND available_quantity=quantity AND status='posted'
  AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.role='donor' AND p.organization_id=food_listings.organization_id)
  AND expires_at>now() AND safe_pickup_deadline>now()
  AND (prepared_at IS NULL OR prepared_at<=now()) AND (received_at IS NULL OR received_at<=now())
  AND (unit='kg' OR weight_per_unit_kg IS NOT NULL)
);
-- Inventory and lifecycle writes must go through locked server functions.
DROP POLICY "Donors can update own listings" ON public.food_listings;
DROP POLICY "Recipients can create rescue requests" ON public.rescue_requests;
DROP POLICY "Parties can update rescue requests" ON public.rescue_requests;
REVOKE INSERT,UPDATE,DELETE ON public.rescue_requests,public.pickup_assignments,public.impact_records FROM anon,authenticated;
REVOKE UPDATE,DELETE ON public.food_listings FROM authenticated;
REVOKE INSERT,UPDATE,DELETE ON public.food_listings FROM anon;

CREATE OR REPLACE FUNCTION public.accept_food_listing(
 p_listing_id TEXT,p_quantity NUMERIC,p_recipient_id UUID,p_recipient_org_id TEXT DEFAULT NULL,
 p_match_score INTEGER DEFAULT 85,p_match_explanation TEXT DEFAULT 'Algorithmic FreshLoop match based on proximity and storage compatibility'
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 v_listing public.food_listings%ROWTYPE;
 v_profile public.profiles%ROWTYPE;
 v_org public.organizations%ROWTYPE;
 v_rescue_id TEXT := 'rescue-' || pg_catalog.gen_random_uuid()::text;
 v_remaining NUMERIC;
 v_weight NUMERIC;
BEGIN
 IF auth.uid() IS NULL OR p_recipient_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Authenticated recipient identity required'; END IF;
 SELECT * INTO v_profile FROM public.profiles WHERE id=auth.uid();
 IF NOT FOUND OR v_profile.role<>'recipient' OR v_profile.organization_id IS NULL THEN RAISE EXCEPTION 'Recipient organization required'; END IF;
 IF p_recipient_org_id IS NOT NULL AND p_recipient_org_id IS DISTINCT FROM v_profile.organization_id THEN RAISE EXCEPTION 'Organization does not belong to recipient'; END IF;
 IF p_quantity IS NULL OR p_quantity::text IN ('NaN','Infinity','-Infinity') OR p_quantity<=0 OR p_quantity>1000000 OR p_quantity<>round(p_quantity,2) THEN RAISE EXCEPTION 'Quantity must be positive with at most two decimal places'; END IF;
 IF p_match_score IS NULL OR p_match_score NOT BETWEEN 0 AND 100 OR p_match_explanation IS NULL OR length(p_match_explanation)>2000 THEN RAISE EXCEPTION 'Invalid match details'; END IF;
 SELECT * INTO v_listing FROM public.food_listings WHERE id=p_listing_id FOR UPDATE;
 IF NOT FOUND OR v_listing.status NOT IN ('posted','partially_claimed') THEN RAISE EXCEPTION 'Listing unavailable'; END IF;
 IF v_listing.expires_at<=now() OR v_listing.safe_pickup_deadline<=now() THEN RAISE EXCEPTION 'Safe rescue deadline has passed'; END IF;
 IF p_quantity>v_listing.available_quantity THEN RAISE EXCEPTION 'Insufficient inventory'; END IF;
 SELECT * INTO v_org FROM public.organizations WHERE id=v_profile.organization_id;
 IF NOT FOUND OR NOT v_org.is_verified THEN RAISE EXCEPTION 'Verified recipient organization required'; END IF;
 IF v_listing.storage_requirement<>'ambient' AND NOT v_listing.storage_requirement=ANY(v_org.storage_capabilities) THEN RAISE EXCEPTION 'Required storage is unavailable'; END IF;
 v_weight := p_quantity * CASE WHEN v_listing.unit='kg' THEN 1 ELSE v_listing.weight_per_unit_kg END;
 IF v_weight IS NULL OR v_weight>v_org.max_capacity_kg THEN RAISE EXCEPTION 'Measured weight exceeds capacity or is missing'; END IF;
 IF EXISTS(SELECT 1 FROM public.rescue_requests WHERE listing_id=p_listing_id AND recipient_id=auth.uid()::text AND status NOT IN ('cancelled','delivered')) THEN RAISE EXCEPTION 'An active claim already exists'; END IF;
 v_remaining:=v_listing.available_quantity-p_quantity;
 UPDATE public.food_listings SET available_quantity=v_remaining,
   status=CASE WHEN v_remaining=0 THEN 'fully_claimed'::public.listing_status ELSE 'partially_claimed'::public.listing_status END,updated_at=now() WHERE id=p_listing_id;
 INSERT INTO public.rescue_requests(id,listing_id,recipient_id,recipient_org_id,quantity,match_score,match_explanation)
 VALUES(v_rescue_id,p_listing_id,auth.uid()::text,v_profile.organization_id,p_quantity,p_match_score,p_match_explanation);
 RETURN jsonb_build_object('success',true,'rescue_id',v_rescue_id,'listing_id',p_listing_id,'claimed_quantity',p_quantity,'remaining_quantity',v_remaining,
   'listing_status',CASE WHEN v_remaining=0 THEN 'fully_claimed' ELSE 'partially_claimed' END);
END;
$$;
REVOKE ALL ON FUNCTION public.accept_food_listing(TEXT,NUMERIC,UUID,TEXT,INTEGER,TEXT) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.accept_food_listing(TEXT,NUMERIC,UUID,TEXT,INTEGER,TEXT) TO authenticated,service_role;
REVOKE ALL ON FUNCTION public.handle_new_user(),public.sync_application_user(),public.prevent_profile_role_escalation() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.transition_rescue(p_rescue_id TEXT,p_status TEXT,p_volunteer_id UUID DEFAULT NULL,p_reason TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 v_rescue public.rescue_requests%ROWTYPE; v_listing public.food_listings%ROWTYPE;
 v_actor UUID:=auth.uid(); v_role TEXT; v_listing_id TEXT; v_mass NUMERIC; v_remaining NUMERIC;
BEGIN
 IF v_actor IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
 SELECT role INTO v_role FROM public.profiles WHERE id=v_actor;
 IF NOT FOUND THEN RAISE EXCEPTION 'Account profile required'; END IF;
 SELECT listing_id INTO v_listing_id FROM public.rescue_requests WHERE id=p_rescue_id;
 -- Use the same lock order as accept_food_listing to avoid inventory races.
 SELECT * INTO v_listing FROM public.food_listings WHERE id=v_listing_id FOR UPDATE;
 SELECT * INTO v_rescue FROM public.rescue_requests WHERE id=p_rescue_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Rescue unavailable'; END IF;
 IF v_role<>'admin' AND v_actor::text<>v_rescue.recipient_id AND v_actor::text<>v_listing.donor_id
    AND v_actor::text IS DISTINCT FROM v_rescue.volunteer_id
    AND NOT(v_role='volunteer' AND v_rescue.status='accepted' AND p_status='pickup_scheduled') THEN RAISE EXCEPTION 'Not a rescue participant'; END IF;
 IF v_rescue.status::text=p_status THEN RETURN to_jsonb(v_rescue); END IF;
 IF NOT((v_rescue.status='accepted' AND p_status IN ('pickup_scheduled','cancelled'))
   OR (v_rescue.status='pickup_scheduled' AND p_status IN ('collected','cancelled'))
   OR (v_rescue.status='collected' AND p_status IN ('delivered','cancelled'))) THEN RAISE EXCEPTION 'Invalid rescue transition'; END IF;
 IF p_status IN ('pickup_scheduled','collected') AND (v_listing.safe_pickup_deadline<=now() OR v_listing.status IN ('cancelled','expired')) THEN RAISE EXCEPTION 'Safe pickup is no longer available'; END IF;
 IF p_status IN ('pickup_scheduled','collected','delivered') AND v_listing.expires_at<=now() THEN RAISE EXCEPTION 'Food has expired'; END IF;
 IF p_status='pickup_scheduled' THEN
   IF v_role<>'admin' AND v_role<>'volunteer' AND v_actor::text<>v_rescue.recipient_id THEN RAISE EXCEPTION 'Pickup must be scheduled by recipient or volunteer'; END IF;
   IF v_role='volunteer' AND p_volunteer_id IS NULL THEN p_volunteer_id:=v_actor; END IF;
   IF p_volunteer_id IS NOT NULL AND (p_volunteer_id<>v_actor OR v_role NOT IN ('volunteer','admin')) THEN RAISE EXCEPTION 'Volunteers must assign themselves'; END IF;
 ELSIF p_status='collected' AND v_role<>'admin' AND v_actor::text<>v_listing.donor_id AND v_actor::text IS DISTINCT FROM v_rescue.volunteer_id THEN RAISE EXCEPTION 'Only donor or assigned volunteer can confirm collection';
 ELSIF p_status='delivered' AND v_role<>'admin' AND v_actor::text<>v_rescue.recipient_id AND v_actor::text IS DISTINCT FROM v_rescue.volunteer_id THEN RAISE EXCEPTION 'Only recipient or assigned volunteer can confirm delivery'; END IF;
 IF p_status='cancelled' AND v_rescue.status<>'collected' THEN
   v_remaining:=least(v_listing.quantity,v_listing.available_quantity+v_rescue.quantity);
   UPDATE public.food_listings SET available_quantity=v_remaining,
     status=CASE WHEN status='cancelled' THEN status
       WHEN status='expired' OR expires_at<=now() OR safe_pickup_deadline<=now() THEN 'expired'::public.listing_status
       WHEN v_remaining=quantity THEN 'posted'::public.listing_status ELSE 'partially_claimed'::public.listing_status END,updated_at=now()
     WHERE id=v_listing.id;
 END IF;
 IF p_status='delivered' THEN
   v_mass:=v_rescue.quantity * CASE WHEN v_listing.unit='kg' THEN 1 ELSE v_listing.weight_per_unit_kg END;
   IF v_mass IS NULL OR v_mass<=0 THEN RAISE EXCEPTION 'Measured weight is required for impact'; END IF;
   INSERT INTO public.impact_records(rescue_request_id,listing_id,donor_org_id,recipient_org_id,food_name,category,quantity_kg,estimated_meals,estimated_co2_saved_kg)
   VALUES(v_rescue.id,v_listing.id,v_listing.organization_id,v_rescue.recipient_org_id,v_listing.food_name,v_listing.category,v_mass,
     round(v_mass*CASE v_listing.category WHEN 'prepared_meals' THEN 2.5 WHEN 'bakery' THEN 3 WHEN 'packaged' THEN 3 WHEN 'beverages' THEN 4 WHEN 'frozen' THEN 2.5 ELSE 2 END),round(v_mass*2.5,1))
   ON CONFLICT(rescue_request_id) DO NOTHING;
 END IF;
 UPDATE public.rescue_requests SET status=p_status::public.rescue_status,updated_at=now(),
   volunteer_id=CASE WHEN p_status='pickup_scheduled' THEN p_volunteer_id::text ELSE volunteer_id END,
   pickup_scheduled_at=CASE WHEN p_status='pickup_scheduled' THEN now() ELSE pickup_scheduled_at END,
   collected_at=CASE WHEN p_status='collected' THEN now() ELSE collected_at END,
   delivered_at=CASE WHEN p_status='delivered' THEN now() ELSE delivered_at END,
   cancelled_at=CASE WHEN p_status='cancelled' THEN now() ELSE cancelled_at END,
   cancellation_reason=CASE WHEN p_status='cancelled' THEN left(coalesce(p_reason,'Cancelled by user'),2000) ELSE cancellation_reason END
   WHERE id=p_rescue_id RETURNING * INTO v_rescue;
 RETURN to_jsonb(v_rescue);
END;
$$;
REVOKE ALL ON FUNCTION public.transition_rescue(TEXT,TEXT,UUID,TEXT) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.transition_rescue(TEXT,TEXT,UUID,TEXT) TO authenticated,service_role;

-- Relevant history remains readable after a listing is withdrawn. The helper
-- reads with a fixed search path to avoid recursive RLS between both tables.
CREATE FUNCTION public.can_read_listing(p_id TEXT,p_donor TEXT,p_status public.listing_status)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND (p_donor=auth.uid()::text OR public.is_admin(auth.uid())
  OR p_status IN ('posted','partially_claimed','fully_claimed')
  OR EXISTS(SELECT 1 FROM public.rescue_requests r WHERE r.listing_id=p_id
    AND (r.recipient_id=auth.uid()::text OR r.volunteer_id=auth.uid()::text)));
$$;
CREATE FUNCTION public.can_read_rescue(p_listing TEXT,p_recipient TEXT,p_volunteer TEXT,p_status public.rescue_status)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND (p_recipient=auth.uid()::text OR p_volunteer=auth.uid()::text OR public.is_admin(auth.uid())
  OR EXISTS(SELECT 1 FROM public.food_listings l WHERE l.id=p_listing AND l.donor_id=auth.uid()::text)
  OR (p_status='accepted' AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.role='volunteer')));
$$;
REVOKE ALL ON FUNCTION public.can_read_listing(TEXT,TEXT,public.listing_status),public.can_read_rescue(TEXT,TEXT,TEXT,public.rescue_status) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_read_listing(TEXT,TEXT,public.listing_status),public.can_read_rescue(TEXT,TEXT,TEXT,public.rescue_status) TO authenticated,service_role;
DROP POLICY "Active listings are viewable by everyone" ON public.food_listings;
CREATE POLICY "Read available or participating inventory" ON public.food_listings FOR SELECT TO authenticated
 USING(public.can_read_listing(id,donor_id,status));
DROP POLICY "Users can view relevant rescue requests" ON public.rescue_requests;
CREATE POLICY "Read rescue parties and available volunteer queue" ON public.rescue_requests FOR SELECT TO authenticated
 USING(public.can_read_rescue(listing_id,recipient_id,volunteer_id,status));
CREATE POLICY "Read own pickup assignments" ON public.pickup_assignments FOR SELECT TO authenticated
 USING(volunteer_id=auth.uid()::text OR public.is_admin(auth.uid()));
REVOKE ALL ON public.food_listings FROM anon;

-- Bound numeric input in the database as well as the browser. Numeric NaN has
-- unusual comparison semantics, so an ordinary > 0 constraint is insufficient.
ALTER TABLE public.food_listings ADD CONSTRAINT listing_quantity_bounds CHECK(quantity::text NOT IN ('NaN','Infinity','-Infinity') AND quantity<=1000000 AND available_quantity::text NOT IN ('NaN','Infinity','-Infinity'));
ALTER TABLE public.food_listings ADD CONSTRAINT listing_supported_unit CHECK(unit IN ('kg','litres','portions','pieces','packs'));
ALTER TABLE public.food_listings ADD CONSTRAINT listing_weight_bounds CHECK(weight_per_unit_kg IS NULL OR weight_per_unit_kg::text NOT IN ('NaN','Infinity','-Infinity'));

ALTER TABLE public.food_listings ADD CONSTRAINT listing_mass_bound CHECK(unit='kg' OR weight_per_unit_kg IS NULL OR quantity*weight_per_unit_kg<=1000000);
ALTER TABLE public.impact_records ALTER COLUMN quantity_kg TYPE NUMERIC(20,8);
