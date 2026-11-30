-- CHAY SAU MIGRATION: chi doc, khong thay doi du lieu.
select count(*) as shipments_total from public.shipments;
select count(*) as legacy_shipments_without_owner
from public.shipments where owner_id is null;

select policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname='public' and tablename in ('shipments','hs_policies','user_roles')
order by tablename, policyname;

select user_id, role, created_at
from public.user_roles
order by created_at;
