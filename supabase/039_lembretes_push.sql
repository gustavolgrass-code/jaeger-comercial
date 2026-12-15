-- Jaeger's Comercial · 039 · lembretes de tarefa por notificação (push), 5 minutos antes
-- Rodar uma vez no SQL Editor do Supabase. Pode rodar de novo sem problema.
-- Antes: publique a função bling-oauth nova (ela envia os avisos).

-- aparelhos que aceitaram receber avisos
create table if not exists push_subs (
  endpoint text primary key,
  dono uuid not null references perfis(id) on delete cascade default auth.uid(),
  dados jsonb not null,
  criado_em timestamptz not null default now()
);
alter table push_subs enable row level security;
drop policy if exists "push meus" on push_subs;
create policy "push meus" on push_subs for all to authenticated using (dono = auth.uid()) with check (dono = auth.uid());

-- cada tarefa avisa uma vez
alter table tarefas add column if not exists lembrete_enviado timestamptz;

-- dados que só a função lê (sem política = o app não enxerga)
create table if not exists config_privada (chave text primary key, valor text not null);
alter table config_privada enable row level security;
insert into config_privada (chave, valor) values ('cron_token', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')) on conflict (chave) do nothing;

-- relógio: a cada minuto o banco chama a função, que manda os avisos das tarefas que começam em até 5 minutos
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname = 'lembretes-tarefas';
select cron.schedule('lembretes-tarefas', '* * * * *', $$
  select net.http_post(
    url := 'https://wbxgbcsebdjwpbflwjfu.supabase.co/functions/v1/bling-oauth',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := jsonb_build_object('acao', 'lembretes', 'token', (select valor from config_privada where chave = 'cron_token'))
  ) $$);
