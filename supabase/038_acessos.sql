-- Jaeger's Comercial · 038 · acessos: administrador (vê tudo) e representante (só o dele), desativar pessoa e passar carteira
-- Rodar uma vez no SQL Editor do Supabase. Pode rodar de novo sem problema.

-- ---------- colunas ----------
alter table perfis add column if not exists ativo boolean not null default true;
alter table pdvs add column if not exists responsavel uuid references perfis(id);   -- dono da carteira (vazio = da casa / administradores)
create index if not exists pdvs_responsavel on pdvs (responsavel);
-- (do 037, caso ainda não tenha rodado)
alter table pdvs add column if not exists ie text;
alter table pdvs add column if not exists contribuinte_icms smallint;
alter table pdvs add column if not exists regime_tributario text;

-- ---------- quem é administrador ----------
update perfis set papel = 'admin' where nome in ('Gustavo', 'Moisés', 'Moises');

create or replace function eh_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfis where id = auth.uid() and papel = 'admin' and ativo) $$;
create or replace function eh_ativo() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfis where id = auth.uid() and ativo) $$;
-- negócio da carteira de quem está logado
create or replace function meu_pdv(pid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from pdvs where id = pid and (responsavel = auth.uid() or (responsavel is null and criado_por = auth.uid()))) $$;

-- ---------- carteira: o representante vira responsável pelo que cadastra, tira do mapeado ou vende ----------
create or replace function trg_pdv_responsavel() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not eh_admin() then
    if new.responsavel is null and (tg_op = 'INSERT' or (old.etapa = 'mapeado' and new.etapa <> 'mapeado')) then new.responsavel := auth.uid(); end if;
    if tg_op = 'UPDATE' and old.responsavel is not null and new.responsavel is distinct from old.responsavel then new.responsavel := old.responsavel; end if; -- só administrador passa carteira
  end if;
  return new;
end $$;
drop trigger if exists pdv_responsavel on pdvs;
create trigger pdv_responsavel before insert or update on pdvs for each row execute function trg_pdv_responsavel();

create or replace function trg_pedido_responsavel() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.criado_por is not null and not exists (select 1 from perfis where id = new.criado_por and papel = 'admin') then
    update pdvs set responsavel = new.criado_por where id = new.pdv_id and responsavel is null;
  end if;
  return new;
end $$;
drop trigger if exists pedido_responsavel on pedidos;
create trigger pedido_responsavel after insert on pedidos for each row execute function trg_pedido_responsavel();

-- quem já vendeu como representante fica com o negócio
update pdvs p set responsavel = x.criado_por
  from (select distinct on (o.pdv_id) o.pdv_id, o.criado_por from pedidos o join perfis f on f.id = o.criado_por and f.papel <> 'admin' order by o.pdv_id, o.criado_em) x
 where p.id = x.pdv_id and p.responsavel is null;

-- ---------- regras protegidas ----------
create or replace function regra_oculta(k text) returns boolean language sql immutable as $$
  select k = any (array['tributos','fin_premissas','fin_classes','fin_classe_cat','comissoes','custos_producao','pc_pagos','pc_recebidos','time'])
      or k like 'cx\_%' $$;
create or replace function regra_protegida(k text) returns boolean language sql immutable as $$
  select regra_oculta(k) or k = any (array['acessos','precos_min','metas','metas_v2','bling','fin_portadores','cadencia_padrao','avaliacao',
    'meta_troca_pct','prod_validade_dias','producoes','lote_conferencia','conferencias','bling_deposito_venda','frete_cfg','frete_contas']) $$;

-- ---------- políticas ----------
-- perfis: todos veem; cada um cria o próprio (nunca como administrador); só administrador altera
drop policy if exists "logados leem" on perfis; drop policy if exists "logados gravam" on perfis;
drop policy if exists "perfis ler" on perfis; drop policy if exists "perfis criar" on perfis; drop policy if exists "perfis alterar" on perfis; drop policy if exists "perfis excluir" on perfis;
create policy "perfis ler" on perfis for select to authenticated using (true);
create policy "perfis criar" on perfis for insert to authenticated with check (id = auth.uid() and papel <> 'admin');
create policy "perfis alterar" on perfis for update to authenticated using (eh_admin()) with check (eh_admin());
create policy "perfis excluir" on perfis for delete to authenticated using (eh_admin());

-- regras: representante não lê as financeiras e não altera as de configuração
drop policy if exists "logados leem" on regras; drop policy if exists "logados gravam" on regras;
drop policy if exists "regras ler" on regras; drop policy if exists "regras criar" on regras; drop policy if exists "regras alterar" on regras; drop policy if exists "regras excluir" on regras;
create policy "regras ler" on regras for select to authenticated using (eh_admin() or not regra_oculta(chave));
create policy "regras criar" on regras for insert to authenticated with check (eh_admin() or (eh_ativo() and not regra_protegida(chave)));
create policy "regras alterar" on regras for update to authenticated using (eh_admin() or (eh_ativo() and not regra_protegida(chave))) with check (eh_admin() or (eh_ativo() and not regra_protegida(chave)));
create policy "regras excluir" on regras for delete to authenticated using (eh_admin());

-- pedidos: representante vê os que lançou e os dos negócios da carteira dele
drop policy if exists "logados leem" on pedidos; drop policy if exists "logados gravam" on pedidos;
drop policy if exists "pedidos ler" on pedidos; drop policy if exists "pedidos criar" on pedidos; drop policy if exists "pedidos alterar" on pedidos; drop policy if exists "pedidos excluir" on pedidos;
create policy "pedidos ler" on pedidos for select to authenticated using (eh_admin() or criado_por = auth.uid() or meu_pdv(pdv_id));
create policy "pedidos criar" on pedidos for insert to authenticated with check (eh_ativo() and (eh_admin() or criado_por = auth.uid()));
create policy "pedidos alterar" on pedidos for update to authenticated using (eh_admin() or criado_por = auth.uid()) with check (eh_admin() or criado_por = auth.uid());
create policy "pedidos excluir" on pedidos for delete to authenticated using (eh_admin() or criado_por = auth.uid());

-- itens seguem o pedido
drop policy if exists "logados leem" on pedido_itens; drop policy if exists "logados gravam" on pedido_itens;
drop policy if exists "itens ler" on pedido_itens; drop policy if exists "itens gravar" on pedido_itens;
create policy "itens ler" on pedido_itens for select to authenticated using (exists (select 1 from pedidos o where o.id = pedido_id));
create policy "itens gravar" on pedido_itens for all to authenticated
  using (eh_admin() or exists (select 1 from pedidos o where o.id = pedido_id and o.criado_por = auth.uid()))
  with check (eh_admin() or exists (select 1 from pedidos o where o.id = pedido_id and o.criado_por = auth.uid()));
drop policy if exists "logados leem" on bling_itens;
create policy "logados leem" on bling_itens for select to authenticated using (exists (select 1 from pedidos o where o.id = pedido_id));

-- ---------- a view lista as colunas de pdvs: recriada para incluir "responsavel" ----------
drop view if exists v_pdv_resumo;
create view v_pdv_resumo as
with ultima as (
  select pdv_id, max(em) as ultima_visita
  from visitas where tipo in ('reposicao','abertura') group by pdv_id
), aval as (
  select s.pdv_id, count(*)::int as reposicoes, avg(s.sellout)::numeric(6,1) as media_sellout
  from v_sellout_visita s join pdvs p on p.id = s.pdv_id
  where p.avaliacao_inicio is not null and s.em >= p.avaliacao_inicio
  group by s.pdv_id
), desde as (
  select pdv_id, max(em) as etapa_desde from pdv_etapas group by pdv_id
), prosp as (
  select distinct on (pdv_id) pdv_id, em as ultima_prospeccao, resultado as ultimo_resultado
  from visitas where tipo = 'prospeccao' order by pdv_id, em desc
)
select p.*,
       u.ultima_visita,
       coalesce(p.cadencia_dias, (r.valor ->> p.etapa::text)::int) as cadencia_efetiva,
       u.ultima_visita + make_interval(days => coalesce(p.cadencia_dias, (r.valor ->> p.etapa::text)::int)) as proxima_reposicao,
       a.reposicoes as aval_reposicoes,
       a.media_sellout as aval_media,
       c.nome as contato_nome,
       c.telefone as contato_telefone,
       coalesce(d.etapa_desde, p.criado_em) as etapa_desde,
       t.titulo as acao_titulo,
       t.data as acao_data,
       t.hora as acao_hora,
       pr.ultima_prospeccao,
       pr.ultimo_resultado
from pdvs p
left join ultima u on u.pdv_id = p.id
left join aval a on a.pdv_id = p.id
left join contatos c on c.id = p.contato_id
left join desde d on d.pdv_id = p.id
left join prosp pr on pr.pdv_id = p.id
left join regras r on r.chave = 'cadencia_padrao'
left join lateral (
  select titulo, data, hora from tarefas
  where pdv_id = p.id and not concluida
  order by data, hora nulls last limit 1
) t on true;
alter view v_pdv_resumo set (security_invoker = on);
