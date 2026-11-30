-- CHAY TRUOC MIGRATION: chi doc, khong thay doi du lieu.
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema='public' and table_name in ('shipments','hs_policies')
order by table_name, ordinal_position;

select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname='public' and tablename in ('shipments','hs_policies')
order by tablename, policyname;

select count(*) as shipments_total from public.shipments;
select count(*) as hs_policies_total from public.hs_policies;
