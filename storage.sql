-- Run after schema.sql. Private bucket for receipt photos; path = <group_id>/<expense_id>.jpg
insert into storage.buckets (id, name, public) values ('receipts', 'receipts', false)
  on conflict (id) do nothing;

create policy receipts_read on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and public.is_group_member(((storage.foldername(name))[1])::uuid));
create policy receipts_write on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and public.is_group_member(((storage.foldername(name))[1])::uuid));
create policy receipts_delete on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and public.is_group_member(((storage.foldername(name))[1])::uuid));
