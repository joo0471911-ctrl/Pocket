-- হিসাব-নিকাশ: Supabase schema. Run in the SQL editor of a new project.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  created_by uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.group_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups on delete cascade,
  user_id uuid references auth.users on delete set null,
  name text not null check (length(btrim(name)) > 0),
  invite_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
  unique (group_id, user_id)
);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups on delete cascade,
  description text not null check (length(btrim(description)) > 0),
  amount numeric(12,2) not null check (amount > 0),
  payer_member uuid not null references public.group_members on delete restrict,
  share_members uuid[] not null check (cardinality(share_members) > 0),
  receipt_path text,
  created_by uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups on delete cascade,
  from_member uuid not null references public.group_members on delete restrict,
  to_member uuid not null references public.group_members on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  created_by uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  check (from_member <> to_member)
);

create table if not exists public.loans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  counterparty_id uuid references auth.users on delete set null,
  lender_name text not null check (length(btrim(lender_name)) > 0),
  borrower_name text not null check (length(btrim(borrower_name)) > 0),
  amount numeric(12,2) not null check (amount > 0),
  paid numeric(12,2) not null default 0,
  due date,
  note text not null default '',
  created_at timestamptz not null default now(),
  check (paid >= 0 and paid <= amount)
);

create index if not exists group_members_user_idx on public.group_members (user_id);
create index if not exists expenses_group_idx on public.expenses (group_id);
create index if not exists payments_group_idx on public.payments (group_id);
create index if not exists loans_owner_idx on public.loans (owner_id);
create index if not exists loans_counterparty_idx on public.loans (counterparty_id);

-- Membership check used by policies. SECURITY DEFINER avoids policy recursion.
create or replace function public.is_group_member(gid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.group_members where group_id = gid and user_id = auth.uid())
$$;

-- Payer, sharers and payment parties must belong to the same group.
create or replace function public.validate_group_refs() returns trigger
language plpgsql security definer set search_path = public as $$
declare bad int;
begin
  if tg_table_name = 'expenses' then
    select count(*) into bad from unnest(new.share_members || new.payer_member) m
      where not exists (select 1 from group_members gm where gm.id = m and gm.group_id = new.group_id);
  else
    select count(*) into bad from unnest(array[new.from_member, new.to_member]) m
      where not exists (select 1 from group_members gm where gm.id = m and gm.group_id = new.group_id);
  end if;
  if bad > 0 then raise exception 'member does not belong to this group'; end if;
  return new;
end $$;

drop trigger if exists expenses_refs on public.expenses;
create trigger expenses_refs before insert or update on public.expenses
  for each row execute function public.validate_group_refs();
drop trigger if exists payments_refs on public.payments;
create trigger payments_refs before insert or update on public.payments
  for each row execute function public.validate_group_refs();

-- Join a group by invite code: claims the named placeholder for the caller.
create or replace function public.claim_member(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare m public.group_members;
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  select * into m from group_members where invite_code = p_code and user_id is null;
  if not found then raise exception 'invalid or used invite code'; end if;
  if exists (select 1 from group_members where group_id = m.group_id and user_id = auth.uid()) then
    raise exception 'already a member of this group';
  end if;
  update group_members set user_id = auth.uid() where id = m.id;
  return m.group_id;
end $$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(split_part(new.email, '@', 1), '')) on conflict do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.expenses enable row level security;
alter table public.payments enable row level security;
alter table public.loans enable row level security;

create policy profiles_self on public.profiles for all to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy groups_select on public.groups for select to authenticated
  using (created_by = auth.uid() or public.is_group_member(id));
create policy groups_insert on public.groups for insert to authenticated
  with check (created_by = auth.uid());
create policy groups_update on public.groups for update to authenticated
  using (created_by = auth.uid()) with check (created_by = auth.uid());
create policy groups_delete on public.groups for delete to authenticated
  using (created_by = auth.uid());

-- Members: any member may add named placeholders (user_id null). Nobody can insert
-- a row that already points at another user; the creator may add their own row first.
create policy gm_select on public.group_members for select to authenticated
  using (public.is_group_member(group_id));
create policy gm_insert on public.group_members for insert to authenticated
  with check (
    (user_id is null and public.is_group_member(group_id))
    or (user_id = auth.uid() and exists (select 1 from public.groups g where g.id = group_id and g.created_by = auth.uid()))
  );
create policy gm_update on public.group_members for update to authenticated
  using (public.is_group_member(group_id) and user_id is null)
  with check (user_id is null and public.is_group_member(group_id));
create policy gm_delete on public.group_members for delete to authenticated
  using (exists (select 1 from public.groups g where g.id = group_id and g.created_by = auth.uid()));

create policy exp_select on public.expenses for select to authenticated using (public.is_group_member(group_id));
create policy exp_insert on public.expenses for insert to authenticated
  with check (public.is_group_member(group_id) and created_by = auth.uid());
create policy exp_update on public.expenses for update to authenticated
  using (public.is_group_member(group_id)) with check (public.is_group_member(group_id));
create policy exp_delete on public.expenses for delete to authenticated using (public.is_group_member(group_id));

create policy pay_select on public.payments for select to authenticated using (public.is_group_member(group_id));
create policy pay_insert on public.payments for insert to authenticated
  with check (public.is_group_member(group_id) and created_by = auth.uid());
create policy pay_delete on public.payments for delete to authenticated using (public.is_group_member(group_id));

create policy loans_select on public.loans for select to authenticated
  using (owner_id = auth.uid() or counterparty_id = auth.uid());
create policy loans_insert on public.loans for insert to authenticated with check (owner_id = auth.uid());
create policy loans_update on public.loans for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy loans_delete on public.loans for delete to authenticated using (owner_id = auth.uid());

-- Table privileges: signed-in users only. RLS above does the row filtering.
revoke all on public.profiles, public.groups, public.group_members, public.expenses, public.payments, public.loans from anon;
grant select, insert, update, delete on public.profiles, public.groups, public.group_members,
  public.expenses, public.payments, public.loans to authenticated;
revoke execute on function public.claim_member(text) from public, anon;
grant execute on function public.claim_member(text) to authenticated;

-- Live updates in the app.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.groups, public.group_members,
      public.expenses, public.payments, public.loans;
  end if;
exception when duplicate_object then null; end $$;
