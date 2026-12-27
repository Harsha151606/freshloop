-- Read-only assertions for the FreshLoop schema. Each returned count must be zero.
with app(schema_name, table_name) as (
  values ('public','profiles'), ('public','users'), ('public','organizations'),
    ('public','food_listings'), ('public','rescue_requests'), ('public','impact_records'),
    ('public','pickup_assignments'), ('freshloop_private','ai_usage'),
    ('freshloop_private','organization_reviews')
), relations as (
  select a.*, to_regclass(format('%I.%I',schema_name,table_name)) as rel from app a
), operations(name) as (
  values ('post_listing'),('post_measured_listing'),('accept_food_listing'),('advance_rescue'),
    ('review_organization'),('consume_ai_quota')
), api as (
  select p.* from pg_proc p join pg_namespace n on p.pronamespace=n.oid
  where n.nspname='public'
)
select
  (select count(*) from relations r left join pg_class c on r.rel=c.oid
    where not coalesce(c.relrowsecurity,false)) as missing_rls,
  (select count(*) from relations where
    has_any_column_privilege('anon',rel,'SELECT,INSERT,UPDATE,REFERENCES')
    or has_table_privilege('anon',rel,'DELETE,TRUNCATE,TRIGGER')) as anonymous_grants,
  (select count(*) from relations where
    has_any_column_privilege('authenticated',rel,'INSERT,REFERENCES')
    or has_table_privilege('authenticated',rel,'DELETE,TRUNCATE,TRIGGER')
    or (table_name<>'profiles' and has_any_column_privilege('authenticated',rel,'UPDATE'))
    or (table_name in ('users','pickup_assignments','ai_usage','organization_reviews')
        and has_any_column_privilege('authenticated',rel,'SELECT'))) as unexpected_grants,
  (select count(*) from (values ('id'),('email'),('role'),('organization_id'),('organization_name')) f(c)
    where has_column_privilege('authenticated','public.profiles',c,'UPDATE')) as protected_writes,
  (select count(*) from (values ('profiles','email'),('profiles','phone'),
    ('organizations','address'),('organizations','contact_phone')) f(t,c)
    where has_column_privilege('authenticated','public.'||t,c,'SELECT')) as contact_reads,
  (select count(*) from api where prosecdef and
    (has_function_privilege('authenticated',oid,'EXECUTE') or
     has_function_privilege('anon',oid,'EXECUTE'))) as public_definers,
  (select count(*) from operations o where
    (select count(*) from api where proname=o.name)<>1 or
    not exists (select 1 from api where proname=o.name and not prosecdef
      and has_function_privilege('authenticated',oid,'EXECUTE')
      and not has_function_privilege('anon',oid,'EXECUTE'))) as invalid_rpc_access,
  (select count(*) from (values ('auth.users','on_auth_user_created'),
    ('public.profiles','check_profile_role_update'),
    ('public.rescue_requests','check_rescue_handoff'),
    ('public.impact_records','measure_impact')) t(tbl,trg)
    where not exists(select 1 from pg_trigger where tgrelid=to_regclass(tbl)
      and tgname=trg and tgenabled in ('O','A'))) as missing_triggers;
