-- SMARTXNK AUTH + ROLE + PRIVATE SHIPMENTS MIGRATION
-- Chạy sau khi backup database. Migration không xóa dữ liệu hiện có.
-- Lô hàng cũ owner_id = NULL: chỉ Admin được xem cho đến khi Admin tiếp nhận/gán chủ sở hữu.

begin;

create table if not exists public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'user' check (role in ('admin','user')),
  created_at timestamptz not null default now()
);

alter table public.shipments add column if not exists owner_id uuid references auth.users(id) on delete set null;
create index if not exists shipments_owner_id_idx on public.shipments(owner_id);
create index if not exists user_roles_role_idx on public.user_roles(role);

-- Tài khoản đăng ký mới mặc định là user. Chỉ đúng email Admin được chỉ định mới thành admin.
create or replace function public.smartxnk_assign_role_on_signup()
returns trigger language plpgsql security definer set search_path = public, auth
as $$
begin
  insert into public.user_roles(user_id, role)
  values (new.id, case when lower(new.email) = 'vutuankhai05@gmail.com' then 'admin' else 'user' end)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists smartxnk_auth_user_role on auth.users;
create trigger smartxnk_auth_user_role after insert on auth.users
for each row execute procedure public.smartxnk_assign_role_on_signup();

-- Gán role cho tài khoản Admin nếu tài khoản đã được đăng ký trước khi chạy migration.
insert into public.user_roles(user_id, role)
select id, 'admin' from auth.users where lower(email) = 'vutuankhai05@gmail.com'
on conflict (user_id) do update set role = 'admin';

create or replace function public.smartxnk_is_admin()
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role = 'admin');
$$;
revoke all on function public.smartxnk_is_admin() from public;
grant execute on function public.smartxnk_is_admin() to authenticated;

grant select on public.user_roles to authenticated;
revoke all on public.user_roles from anon, public;
revoke insert, update, delete on public.user_roles from authenticated;
grant all on public.user_roles to service_role;
grant all on public.shipments to service_role;
grant all on public.hs_policies to service_role;
grant select on public.hs_policies to anon, authenticated;
revoke all on public.shipments from anon, public;
grant select, insert, update, delete on public.shipments to authenticated;
alter table public.user_roles enable row level security;
alter table public.shipments enable row level security;
alter table public.hs_policies enable row level security;

-- Role: người dùng chỉ đọc role của mình; Admin đọc tất cả. Không cho client tự sửa role.
drop policy if exists "Users can read own role" on public.user_roles;
drop policy if exists "Admins can read all roles" on public.user_roles;
create policy "Users can read own role" on public.user_roles for select to authenticated using (user_id = auth.uid());
create policy "Admins can read all roles" on public.user_roles for select to authenticated using (public.smartxnk_is_admin());

-- Shipments: thay policy công khai bằng quyền riêng tư.
drop policy if exists "Public read shipments" on public.shipments;
drop policy if exists "Users read own shipments" on public.shipments;
drop policy if exists "Admins read all shipments" on public.shipments;
drop policy if exists "Users insert own shipments" on public.shipments;
drop policy if exists "Users update own shipments" on public.shipments;
drop policy if exists "Users delete own shipments" on public.shipments;
create policy "Users read own shipments" on public.shipments for select to authenticated using (owner_id = auth.uid());
create policy "Admins read all shipments" on public.shipments for select to authenticated using (public.smartxnk_is_admin());
create policy "Users insert own shipments" on public.shipments for insert to authenticated with check (owner_id = auth.uid());
create policy "Users update own shipments" on public.shipments for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "Users delete own shipments" on public.shipments for delete to authenticated using (owner_id = auth.uid());

-- Admin có toàn quyền trên shipments, kể cả các dòng legacy owner_id NULL.
drop policy if exists "Admins manage all shipments" on public.shipments;
create policy "Admins manage all shipments" on public.shipments for all to authenticated using (public.smartxnk_is_admin()) with check (public.smartxnk_is_admin());

-- Chính sách HS được đọc công khai; chỉ Admin được ghi/xóa.
drop policy if exists "Public read hs_policies" on public.hs_policies;
drop policy if exists "Admins manage hs policies" on public.hs_policies;
create policy "Public read hs_policies" on public.hs_policies for select to anon, authenticated using (true);
create policy "Admins manage hs policies" on public.hs_policies for all to authenticated using (public.smartxnk_is_admin()) with check (public.smartxnk_is_admin());

commit;
