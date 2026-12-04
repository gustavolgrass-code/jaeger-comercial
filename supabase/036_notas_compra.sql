-- fotos das notas fiscais de compra (pedido de compra lançado pela nota)
insert into storage.buckets (id, name, public) values ('notas', 'notas', false) on conflict (id) do nothing;
drop policy if exists "notas ler" on storage.objects;
drop policy if exists "notas gravar" on storage.objects;
create policy "notas ler" on storage.objects for select to authenticated using (bucket_id = 'notas');
create policy "notas gravar" on storage.objects for insert to authenticated with check (bucket_id = 'notas');
