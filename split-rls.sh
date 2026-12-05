#!/usr/bin/env bash
# Run after run-rls.sh. Checks split.sql validation.
set -euo pipefail
cd "$(dirname "$0")/.."
su postgres -c "psql -q -v ON_ERROR_STOP=1 -d hisab_test" < supabase/split.sql
su postgres -c "psql -v ON_ERROR_STOP=1 -d hisab_test" <<'SQL'
insert into auth.users(id) values ('cccccccc-0000-0000-0000-000000000001') on conflict do nothing;
set role authenticated; set request.jwt.claim.sub='cccccccc-0000-0000-0000-000000000001';
insert into groups(id,name) values ('11111111-1111-1111-1111-111111111111','G');
insert into group_members(id,group_id,user_id,name) values
 ('aaaa0000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','cccccccc-0000-0000-0000-000000000001','Dewan');
insert into group_members(id,group_id,user_id,name) values
 ('aaaa0000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111',null,'Rifat'),
 ('aaaa0000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111',null,'Joni');
insert into expenses(group_id,description,amount,payer_member,share_members,split_amounts) values
 ('11111111-1111-1111-1111-111111111111','Goru',12000,'aaaa0000-0000-0000-0000-000000000001',
  array['aaaa0000-0000-0000-0000-000000000002','aaaa0000-0000-0000-0000-000000000003']::uuid[],
  '{"aaaa0000-0000-0000-0000-000000000002":5000,"aaaa0000-0000-0000-0000-000000000003":7000}');
do $$ begin raise notice 'PASS valid split accepted'; end $$;
do $$ begin begin
 insert into expenses(group_id,description,amount,payer_member,share_members,split_amounts) values
 ('11111111-1111-1111-1111-111111111111','bad',12000,'aaaa0000-0000-0000-0000-000000000001',
  array['aaaa0000-0000-0000-0000-000000000002','aaaa0000-0000-0000-0000-000000000003']::uuid[],
  '{"aaaa0000-0000-0000-0000-000000000002":5000,"aaaa0000-0000-0000-0000-000000000003":6000}');
 raise exception 'FAIL sum mismatch accepted'; exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS sum mismatch rejected'; end; end $$;
do $$ begin begin
 insert into expenses(group_id,description,amount,payer_member,share_members,split_amounts) values
 ('11111111-1111-1111-1111-111111111111','bad2',100,'aaaa0000-0000-0000-0000-000000000001',
  array['aaaa0000-0000-0000-0000-000000000002']::uuid[],
  '{"aaaa0000-0000-0000-0000-000000000003":100}');
 raise exception 'FAIL foreign member accepted'; exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS non-sharing member rejected'; end; end $$;
insert into payments(group_id,from_member,to_member,amount,paid_on) values ('11111111-1111-1111-1111-111111111111','aaaa0000-0000-0000-0000-000000000002','aaaa0000-0000-0000-0000-000000000001',5000,'2026-12-01');
do $$ begin assert (select paid_on from payments limit 1)='2026-12-01'; raise notice 'PASS payment date stored'; end $$;
SQL
su postgres -c "psql -q -v ON_ERROR_STOP=1 -d hisab_test" < supabase/loans-v2.sql
su postgres -c "psql -v ON_ERROR_STOP=1 -d hisab_test" <<'SQL'
set role authenticated; set request.jwt.claim.sub='cccccccc-0000-0000-0000-000000000001';
insert into loans(lender_name,borrower_name,amount,paid,phone,history) values ('Me','Karim',1000,400,'+8801711000000','[{"date":"2026-12-01","amount":400}]');
do $$ begin assert (select lent_on from loans limit 1) = current_date and (select jsonb_array_length(history) from loans limit 1)=1; raise notice 'PASS loans v2 columns'; end $$;
do $$ begin begin insert into loans(lender_name,borrower_name,amount,history) values ('a','b',10,'{"x":1}'); raise exception 'FAIL history object accepted'; exception when check_violation then raise notice 'PASS history must be array'; end; end $$;
SQL
