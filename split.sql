-- Unequal splits and payment dates. Run once in the Supabase SQL editor (after schema.sql).
alter table public.expenses add column if not exists split_amounts jsonb;
alter table public.payments add column if not exists paid_on date not null default current_date;

-- split_amounts, when present, is {"<member id>": amount}: same members as share_members, no negatives, adds up to amount.
create or replace function public.validate_split() returns trigger language plpgsql as $$
declare k text; v numeric; total numeric := 0; n int := 0;
begin
  if new.split_amounts is null then return new; end if;
  if jsonb_typeof(new.split_amounts) <> 'object' then raise exception 'split_amounts must be an object'; end if;
  for k, v in select key, (value #>> '{}')::numeric from jsonb_each(new.split_amounts) loop
    if v < 0 then raise exception 'negative split'; end if;
    if not (k::uuid = any(new.share_members)) then raise exception 'split member not in share_members'; end if;
    total := total + v; n := n + 1;
  end loop;
  if n <> cardinality(new.share_members) then raise exception 'split must cover every sharing member'; end if;
  if abs(total - new.amount) > 0.005 then raise exception 'split must add up to amount'; end if;
  return new;
end $$;
drop trigger if exists expenses_split on public.expenses;
create trigger expenses_split before insert or update on public.expenses
  for each row execute function public.validate_split();
