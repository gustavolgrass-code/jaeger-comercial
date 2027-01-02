// Jaeger's Comercial · função de integração com o Bling (API v3)
// Segredos (Edge Functions → Secrets): BLING_CLIENT_ID, BLING_CLIENT_SECRET, APP_URL
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem em toda função do Supabase.
// Deixe "Verify JWT" DESLIGADO nesta função: o retorno do Bling chega sem login,
// e as ações do app conferem o login aqui dentro.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const BLING = 'https://www.bling.com.br/Api/v3';
const API = 'https://api.bling.com.br/Api/v3';
const env = (k: string) => Deno.env.get(k) ?? '';
const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const redirectUri = () => `${env('SUPABASE_URL')}/functions/v1/bling-oauth`;
const esperar = (ms: number) => new Promise(r => setTimeout(r, ms));

async function pedirToken(corpo: Record<string, string>) {
  const r = await fetch(`${BLING}/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded', Accept: '1.0', 'enable-jwt': '1',
      Authorization: 'Basic ' + btoa(`${env('BLING_CLIENT_ID')}:${env('BLING_CLIENT_SECRET')}`),
    },
    body: new URLSearchParams(corpo),
  });
  const t = await r.json().catch(() => ({}));
  if (!r.ok || !t.access_token) throw new Error(`Bling recusou o token (${r.status}): ${JSON.stringify(t).slice(0, 300)}`);
  const linha = {
    id: 1, access_token: t.access_token, refresh_token: t.refresh_token,
    expira_em: new Date(Date.now() + (Number(t.expires_in) || 21600) * 1000).toISOString(), ultimo_erro: null,
  };
  const { error } = await db.from('bling_conexao').upsert(linha);
  if (error) throw error;
  return linha.access_token;
}

async function tokenValido() {
  const { data } = await db.from('bling_conexao').select('*').eq('id', 1).maybeSingle();
  if (!data?.refresh_token) throw new Error('Bling não conectado');
  if (data.access_token && new Date(data.expira_em).getTime() - Date.now() > 120000) return data.access_token as string;
  return pedirToken({ grant_type: 'refresh_token', refresh_token: data.refresh_token });
}

// token recusado (ex.: depois de mudar as permissões do aplicativo no Bling): renova uma vez; se não der, pede para reconectar
async function renovarToken() {
  const { data } = await db.from('bling_conexao').select('refresh_token').eq('id', 1).maybeSingle();
  try { return await pedirToken({ grant_type: 'refresh_token', refresh_token: data?.refresh_token }); }
  catch { throw new Error('O acesso ao Bling expirou ou mudou de permissões: clique em "Reconectar" em Regras e metas → Integração com o Bling e autorize de novo.'); }
}
// fetch no Bling que espera e tenta de novo quando bate o limite de 3 chamadas por segundo (429)
async function fetchB(url: string, init?: RequestInit) {
  let r = await fetch(url, init);
  for (let t = 0; t < 4 && r.status === 429; t++) { await esperar(1200 * (t + 1)); r = await fetch(url, init); }
  return r;
}
async function chamar(caminho: string, token: string) {
  let renovou = false;
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    const r = await fetchB(`${API}${caminho}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'enable-jwt': '1' } });
    if (r.status === 429) { await esperar(1500 * (tentativa + 1)); continue; }
    if (r.status === 401 && !renovou) { renovou = true; token = await renovarToken(); continue; }
    const corpo = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Bling ${caminho} (${r.status}): ${JSON.stringify(corpo).slice(0, 300)}`);
    await esperar(350); // limite do Bling: ~3 chamadas por segundo
    return corpo;
  }
  throw new Error('Bling ocupado (limite de chamadas). Tente de novo em alguns minutos.');
}

// mão dupla dos contatos: traz do Bling a pessoa de contato e o cargo dos clientes alterados lá desde a última leitura.
// vale a edição mais recente: se o contato foi editado no app depois da última leitura, o app ganha (e já mandou para o Bling ao salvar)
const cargoDe = (t: string) => /dono|propriet|s[óo]ci/i.test(t) ? 'Dono' : /gerente|gestor|encarregad|respons/i.test(t) ? 'Gerente' : /funcion|atendente|caixa|balconista|colaborador/i.test(t) ? 'Funcionário' : null;
async function contatosDoBling(token: string, ultimaSync: string | null) {
  const { data: pdvs } = await db.from('pdvs').select('id, nome, contato_id, bling_contato_id').not('bling_contato_id', 'is', null);
  const porBling = new Map((pdvs ?? []).map((p: any) => [String(p.bling_contato_id), p]));
  if (!porBling.size) return { contatos_lidos: 0, contatos_atualizados: 0 };
  let ids: string[] = [];
  const dia = (d: Date) => d.toISOString().slice(0, 10);
  if (ultimaSync) {
    try {
      const de = dia(new Date(new Date(ultimaSync).getTime() - 864e5)), ate = dia(new Date(Date.now() + 864e5));
      for (let pagina = 1; pagina <= 20; pagina++) {
        const r = await chamar(`/contatos?pagina=${pagina}&limite=100&dataAlteracaoInicial=${de}&dataAlteracaoFinal=${ate}`, token);
        const itens = r?.data ?? []; itens.forEach((c: any) => { if (porBling.has(String(c.id))) ids.push(String(c.id)); });
        if (itens.length < 100) break;
      }
    } catch { ids = [...porBling.keys()]; } // se o filtro por data falhar, confere todos os clientes ligados
  } else ids = [...porBling.keys()];
  let atualizados = 0; const novos: unknown[] = [];
  for (const bid of [...new Set(ids)]) {
    const p: any = porBling.get(bid); let c: any;
    try { c = (await chamar(`/contatos/${bid}`, token))?.data; } catch { continue; }
    const pessoa = String(c?.pessoasContato?.[0]?.descricao ?? '').trim(), info = String(c?.informacoesContato ?? '').trim();
    if (!pessoa && !info) continue;
    if (!p.contato_id) { novos.push({ pdv_id: p.id, bling_id: bid, pessoa: pessoa || null, info, telefone: c.telefone ?? null, celular: c.celular ?? null, email: c.email ?? null }); continue; }
    const { data: ct } = await db.from('contatos').select('id, nome, cargo, observacao, atualizado_em').eq('id', p.contato_id).maybeSingle();
    if (!ct) continue;
    if (ultimaSync && new Date(ct.atualizado_em) > new Date(ultimaSync)) continue; // editado no app depois da última leitura: app ganha
    const cargo = cargoDe(info), patch: Record<string, unknown> = {};
    if (pessoa && pessoa !== ct.nome) patch.nome = pessoa;
    if (cargo && cargo !== ct.cargo) patch.cargo = cargo;
    if (patch.nome && /sem pessoa de contato/.test(ct.observacao ?? '')) patch.observacao = String(ct.observacao).replace(/ ?· ?sem pessoa de contato/, '').trim() || null;
    if (Object.keys(patch).length) { await db.from('contatos').update({ ...patch, atualizado_em: new Date().toISOString() }).eq('id', ct.id); atualizados++; }
  }
  if (novos.length) { const { data: r } = await db.rpc('bling_contatos', { lista: novos }); atualizados += (r as any)?.criados ?? 0; }
  return { contatos_lidos: ids.length, contatos_atualizados: atualizados };
}

async function sincronizar() {
  const token = await tokenValido();
  const { data: cx } = await db.from('bling_conexao').select('ultima_sync').eq('id', 1).maybeSingle();
  // o Bling aceita no máximo 366 dias por filtro: na primeira leitura vamos em janelas de 180 dias
  const dia = (d: Date) => d.toISOString().slice(0, 10);
  const amanha = new Date(Date.now() + 864e5);
  const filtros: string[] = [];
  if (cx?.ultima_sync) {
    filtros.push(`dataAlteracaoInicial=${dia(new Date(new Date(cx.ultima_sync).getTime() - 2 * 864e5))}&dataAlteracaoFinal=${dia(amanha)}`);
  } else {
    for (let ini = new Date('2025-11-01T00:00:00Z'); ini <= amanha; ini = new Date(ini.getTime() + 180 * 864e5)) {
      const fim = new Date(Math.min(ini.getTime() + 179 * 864e5, amanha.getTime()));
      filtros.push(`dataInicial=${dia(ini)}&dataFinal=${dia(fim)}`);
    }
  }
  const situacoes = new Map<number, string>();
  const nomeSituacao = async (id?: number) => {
    if (!id) return null;
    if (!situacoes.has(id)) {
      try { const s = await chamar(`/situacoes/${id}`, token); situacoes.set(id, s?.data?.nome ?? String(id)); }
      catch { situacoes.set(id, ({ 6: 'Em aberto', 9: 'Atendido', 12: 'Cancelado' } as Record<number, string>)[id] ?? String(id)); }
    }
    return situacoes.get(id)!;
  };
  const lista: unknown[] = [];
  const vistos = new Set<number>();
  for (const filtro of filtros) for (let pagina = 1; pagina <= 50; pagina++) {
    const r = await chamar(`/pedidos/vendas?pagina=${pagina}&limite=100&${filtro}`, token);
    const itens = r?.data ?? [];
    for (const p of itens) {
      if (vistos.has(p.id)) continue; vistos.add(p.id);
      lista.push({ id: p.id, numero: String(p.numero ?? ''), data: p.data, total: p.total ?? p.totalProdutos ?? 0,
        situacao: await nomeSituacao(p.situacao?.id), contato: p.contato ?? {} });
    }
    if (itens.length < 100) break;
  }
  const { data: res, error } = await db.rpc('bling_importar', { lista });
  if (error) throw error;
  // pedidos excluídos no Bling: confere a lista completa dos últimos 180 dias (ou tudo, na primeira leitura)
  let desde = '2025-11-01', idsBling: number[] = [...vistos];
  if (cx?.ultima_sync) {
    desde = dia(new Date(Date.now() - 180 * 864e5)); idsBling = [];
    for (let pagina = 1; pagina <= 30; pagina++) {
      const r = await chamar(`/pedidos/vendas?pagina=${pagina}&limite=100&dataInicial=${desde}&dataFinal=${dia(amanha)}`, token);
      const itens = r?.data ?? []; itens.forEach((x: { id: number }) => idsBling.push(x.id));
      if (itens.length < 100) break;
    }
  }
  let removidos = 0;
  if (idsBling.length) { const { data: rm, error: e3 } = await db.rpc('bling_remover_ausentes', { ids: idsBling, desde }); if (e3) throw e3; removidos = rm ?? 0; }
  let ctt: Record<string, unknown> = {}; try { ctt = await contatosDoBling(token, cx?.ultima_sync ?? null); } catch (e) { ctt = { contatos_erro: (e as Error).message }; }
  // pedido editado no app cuja edição não chegou ao Bling: tenta mandar de novo; se ainda falhar, o valor volta a ser o dos itens do app (a importação acima tinha posto o total antigo do Bling)
  let reenviados = 0; try { const { data: pend } = await db.from('pedidos').select('id, pedido_itens(quantidade, preco_unit)').like('bling_erro', 'Edição não foi para o Bling%').limit(5);
    for (const o of pend ?? []) { try { await enviarPedido(o.id, true); reenviados++; } catch { const its = (o as any).pedido_itens ?? []; if (its.length) await db.from('pedidos').update({ valor: Math.round(its.reduce((a: number, i: any) => a + Number(i.quantidade) * Number(i.preco_unit), 0) * 100) / 100 }).eq('id', o.id); } } } catch { /* segue */ }
  const resultado = { ...res, lidos: lista.length, removidos, reenviados, ...ctt };
  await db.from('bling_conexao').update({ ultima_sync: new Date().toISOString(), ultimo_resultado: resultado, ultimo_erro: null }).eq('id', 1);
  return resultado;
}

// completa o contato dos clientes com o cadastro do Bling, de 20 em 20 (para caber no tempo da função)
async function puxarContatos(inicio: number) {
  const token = await tokenValido();
  const { data: pdvs, count, error } = await db.from('pdvs').select('id, nome, razao_social, cnpj, bling_contato_id', { count: 'exact' })
    .in('etapa', ['consignado', 'avaliacao', 'ativo', 'risco', 'revisao', 'inativo']).order('nome').range(inicio, inicio + 19);
  if (error) throw error;
  const lista: unknown[] = []; let nao_achados = 0;
  for (const p of pdvs ?? []) {
    let id = p.bling_contato_id ? Number(p.bling_contato_id) : null;
    const doc = String(p.cnpj ?? '').replace(/\D/g, '');
    if (!id && doc) { const r = await chamar(`/contatos?limite=1&numeroDocumento=${doc}`, token); id = r?.data?.[0]?.id ?? null; }
    if (!id && p.razao_social) {
      const r = await chamar(`/contatos?limite=5&pesquisa=${encodeURIComponent(p.razao_social)}`, token);
      id = (r?.data ?? []).find((c: { nome?: string }) => (c.nome ?? '').trim().toLowerCase() === p.razao_social.trim().toLowerCase())?.id ?? null;
    }
    if (!id) { nao_achados++; continue; }
    const c = (await chamar(`/contatos/${id}`, token))?.data ?? {};
    lista.push({ pdv_id: p.id, bling_id: String(id), pessoa: c.pessoasContato?.[0]?.descricao ?? null, info: c.informacoesContato ?? null,
      telefone: c.telefone ?? null, celular: c.celular ?? null, email: c.email ?? null });
  }
  const { data: res, error: e2 } = await db.rpc('bling_contatos', { lista });
  if (e2) throw e2;
  const proximo = inicio + (pdvs?.length ?? 0);
  return { ...res, nao_achados, feitos: proximo, total: count ?? 0, fim: proximo >= (count ?? 0) || !(pdvs?.length) };
}

// leitura de consulta (só GET, só estes caminhos) para analisar os cadastros do Bling
const LEITURA_OK = /^\/(pedidos\/vendas(\/\d+)?|produtos(\/\d+)?|formas-pagamentos(\/\d+)?|naturezas-operacoes|vendedores(\/\d+)?|contatos\/\d+|situacoes\/modulos(\/\d+)?|situacoes\/\d+|categorias\/receitas-despesas(\/\d+)?|lojas?|canais-venda|depositos|empresas\/me\/dados-basicos|contas\/(receber|pagar)(\/\d+)?|contas-contabeis(\/\d+)?|caixas(\/\w+)?|nfe(\/\d+)?|produtos\/fornecedores(\/\d+)?|borderos(\/\d+)?|contatos|estoques\/saldos|pedidos\/compras(\/\d+)?|contatos\/tipos)(\?.*)?$/;
// categoria de cada lançamento de caixa: a lista do Bling não traz, só o detalhe (até 40 por vez)
async function caixasCategorias(ids: string[]) {
  const token = await tokenValido(), out: Record<string, any> = {};
  for (const id of (ids || []).slice(0, 40)) { const k = String(id).replace(/\W/g, ''); if (!k) continue;
    if (!/^\d+$/.test(k)) { out[k] = null; continue; } // lançamento do extrato do Bling Conta: a API não abre (404)
    try { const d: any = (await chamar(`/caixas/${k}`, token))?.data ?? {}; out[k] = d.categoria?.id ? { id: d.categoria.id, nome: d.categoria.descricao ?? d.categoria.nome ?? null } : null; } catch (e) { if (/\(404\)/.test((e as Error).message)) out[k] = null; /* outro erro (limite do Bling): não guarda, o app tenta de novo */ } }
  return out;
}
// muda a categoria de um lançamento de caixa no Bling (só lançamentos com id numérico; o extrato do Bling Conta a API não edita)
async function caixaCategoria(id: string, categoriaId: number) {
  const k = String(id || ''); if (!/^\d+$/.test(k)) throw new Error('Este lançamento veio do extrato do Bling Conta: a API do Bling não deixa editar. Mude a categoria direto no Bling.');
  const token = await tokenValido(), d: any = (await chamar(`/caixas/${k}`, token))?.data ?? {};
  const conta = d.contaFinanceira?.id ?? d.idContaContabil;
  const corpo: any = { id: Number(k), data: d.data, competencia: d.competencia || d.data, valor: Math.abs(Number(d.valor) || 0), debCred: d.debCred, observacoes: d.observacoes || d.descricao || 'Lançamento',
    ...(conta ? { contaFinanceira: { id: Number(conta) }, idContaContabil: Number(conta) } : {}), ...(categoriaId ? { categoria: { id: Number(categoriaId) } } : {}), ...(d.contato?.id ? { contato: { id: d.contato.id } } : {}) };
  const r = await enviarBling('PUT', `/caixas/${k}`, corpo, token);
  if (!r.ok) throw new Error(`O Bling não aceitou (${r.status}): ${r.txt}`);
  const v: any = (await chamar(`/caixas/${k}`, token))?.data ?? {};
  return { ok: true, categoria: v.categoria?.id ? { id: v.categoria.id, nome: v.categoria.descricao ?? null } : null };
}
async function ler(caminho: string) {
  if (!LEITURA_OK.test(caminho)) throw new Error('caminho de leitura não permitido');
  return chamar(caminho, await tokenValido());
}

// financeiro: lista paginada (contas a receber/pagar, caixas) e escritas permitidas (criar conta, baixa total, lançamento no caixa)
async function listarTudo(caminho: string, maxPaginas = 20) {
  if (!LEITURA_OK.test(caminho)) throw new Error('caminho de leitura não permitido');
  const token = await tokenValido(), out: unknown[] = [], sep = caminho.includes('?') ? '&' : '?';
  // o Bling às vezes devolve páginas com menos de 100 itens e ainda tem a próxima (ex.: caixas): só para na página vazia
  const vistos = new Set<string>();
  for (let p = 1; p <= maxPaginas; p++) { const r = await chamar(`${caminho}${sep}pagina=${p}&limite=100`, token); const d = (r as { data?: any[] }).data ?? []; if (!d.length) break;
    let novos = 0; d.forEach((x: any) => { const k = x?.id != null ? String(x.id) : JSON.stringify(x); if (!vistos.has(k)) { vistos.add(k); out.push(x); novos++; } }); if (!novos) break; }
  return { data: out };
}
const ESCRITA_OK: [string, RegExp][] = [['POST', /^\/contas\/(receber|pagar)$/], ['POST', /^\/contas\/(receber|pagar)\/\d+\/baixar$/], ['DELETE', /^\/contas\/(receber|pagar)\/\d+$/], ['PUT', /^\/contas\/(receber|pagar)\/\d+$/], ['POST', /^\/caixas$/], ['PUT', /^\/caixas\/\d+$/], ['DELETE', /^\/caixas\/\d+$/],
  ['POST', /^\/estoques$/], ['POST', /^\/pedidos\/compras$/], ['PUT', /^\/pedidos\/compras\/\d+$/], ['DELETE', /^\/pedidos\/compras\/\d+$/], ['PATCH', /^\/pedidos\/compras\/\d+\/situacoes\/\d+$/],
  ['POST', /^\/pedidos\/compras\/\d+\/(lancar|estornar)-(estoque|contas)(\/\d+)?$/], ['POST', /^\/contatos$/], ['PUT', /^\/contatos\/\d+$/], ['POST', /^\/categorias\/receitas-despesas$/]];
async function escreverFin(metodo: string, caminho: string, corpo: unknown) {
  if (!ESCRITA_OK.some(([m, re]) => m === metodo && re.test(caminho))) throw new Error('escrita não permitida');
  const token = await tokenValido();
  const r = await fetchB(`${API}${caminho}`, { method: metodo, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'enable-jwt': '1' }, ...(metodo === 'DELETE' ? {} : { body: JSON.stringify(corpo ?? {}) }) });
  const txt = await r.text(); let j: unknown = {}; try { j = txt ? JSON.parse(txt) : {}; } catch { j = { texto: txt }; }
  if (!r.ok) throw new Error(`Bling ${caminho} (${r.status}): ${JSON.stringify(j).slice(0, 600)}`);
  return j;
}

// custo dos produtos: grava o preço de custo de cada produto e confere lendo de volta.
// O Bling guarda o custo no vínculo produto-fornecedor; tenta, nesta ordem: PATCH do produto, PUT do vínculo /produtos/fornecedores, PUT do produto inteiro (só produto simples)
async function enviarBling(metodo: string, caminho: string, corpo: unknown, token: string) {
  const r = await fetchB(`${API}${caminho}`, { method: metodo, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'enable-jwt': '1' }, body: JSON.stringify(corpo) });
  let txt = await r.text(); try { const j = JSON.parse(txt); const e = j?.error; txt = e ? [e.message, e.description, ...(e.fields || []).map((f: any) => f.msg)].filter(Boolean).join(' · ') : JSON.stringify(j); } catch { /* texto puro */ } return { ok: r.ok, status: r.status, txt: txt.slice(0, 900) };
}
// cria produtos no Bling (insumos e materiais), sem duplicar: se o código já existe, só devolve o id
async function criarProdutos(itens: { codigo: string; nome: string; unidade?: string; custo?: number; obs?: string }[]) {
  const token = await tokenValido(), out: any[] = [];
  for (const it of (itens || []).slice(0, 40)) {
    const codigo = String(it.codigo || '').trim(), nome = String(it.nome || '').trim(); if (!codigo || !nome) { out.push({ codigo, ok: false, erro: 'sem código ou nome' }); continue; }
    try {
      const ja: any = (await chamar(`/produtos?codigos[]=${encodeURIComponent(codigo)}&limite=5`, token))?.data ?? [];
      const achou = ja.find((x: any) => x.codigo === codigo); if (achou) { out.push({ codigo, ok: true, id: achou.id, ja_existia: true }); continue; }
      const custo = Math.round((Number(it.custo) || 0) * 100) / 100;
      const corpo = { nome, codigo, preco: 0, tipo: 'P', situacao: 'A', formato: 'S', unidade: it.unidade || 'UN', tipoProducao: 'T', condicao: 0, ...(it.obs ? { observacoes: it.obs } : {}),
        fornecedor: { precoCusto: custo, precoCompra: custo }, estoque: { minimo: 0, maximo: 0 } };
      const r = await enviarBling('POST', '/produtos', corpo, token);
      if (!r.ok) { out.push({ codigo, ok: false, erro: `${r.status}: ${r.txt}` }); continue; }
      let id: any = null; try { id = JSON.parse(r.txt)?.data?.id ?? null; } catch { /* */ } out.push({ codigo, ok: true, id, custo });
    } catch (e) { out.push({ codigo, ok: false, erro: (e as Error).message }); }
  }
  return { itens: out };
}
// cria depósitos no Bling sem duplicar (compara pela descrição)
async function criarDepositos(nomes: string[]) {
  const token = await tokenValido(), out: any[] = [];
  const existentes: any[] = (await chamar('/depositos?limite=100', token))?.data ?? [];
  for (const nome of (nomes || []).slice(0, 10)) { const n = String(nome || '').trim(); if (!n) continue;
    const ja = existentes.find((d: any) => String(d.descricao).trim().toLowerCase() === n.toLowerCase()); if (ja) { out.push({ nome: n, ok: true, id: ja.id, ja_existia: true }); continue; }
    const r = await enviarBling('POST', '/depositos', { descricao: n, situacao: 1, padrao: false, desconsiderarSaldo: false }, token);
    let id: any = null; try { id = JSON.parse(r.txt)?.data?.id ?? null; } catch { /* */ }
    out.push({ nome: n, ok: r.ok, id, ...(r.ok ? {} : { erro: `${r.status}: ${r.txt}` }) }); }
  const v = out.find(d => d.ok && d.id && /venda/i.test(d.nome)); if (v) await db.from('regras').upsert({ chave: 'bling_deposito_venda', valor: { id: v.id, nome: v.nome } });
  return { depositos: out, existentes: existentes.map((d: any) => ({ id: d.id, nome: d.descricao, padrao: d.padrao, situacao: d.situacao })) };
}
// lançamento de estoque no Bling (B = balanço: deixa o saldo exatamente igual ao contado; E = entrada; S = saída)
// detalhe de contas a pagar/receber (a lista do Bling não traz categoria nem histórico), até 40 por vez
async function contasDetalhes(tipo: string, ids: (string | number)[]) {
  const t = tipo === 'receber' ? 'receber' : 'pagar', token = await tokenValido(), out: Record<string, any> = {};
  for (const id of (ids || []).slice(0, 40)) { const k = String(id).replace(/\D/g, ''); if (!k) continue;
    try { const d: any = (await chamar(`/contas/${t}/${k}`, token))?.data ?? {}; out[k] = { categoria: d.categoria?.id || null, historico: d.historico || '', documento: d.numeroDocumento || '', competencia: d.competencia || null, forma: d.formaPagamento?.id || null }; }
    catch (e) { if (/\(404\)/.test((e as Error).message)) out[k] = null; } }
  return out;
}
async function lancarEstoque(itens: { id: number; deposito: number; quantidade: number; operacao?: string; custo?: number; obs?: string }[]) {
  const token = await tokenValido(), out: any[] = [];
  for (const it of (itens || []).slice(0, 60)) {
    const op = ['B', 'E', 'S'].includes(String(it.operacao)) ? String(it.operacao) : 'B', q = Number(it.quantidade);
    if (!Number(it.id) || !Number(it.deposito) || !(q >= 0)) { out.push({ id: it.id, ok: false, erro: 'dados inválidos' }); continue; }
    const corpo: any = { produto: { id: Number(it.id) }, deposito: { id: Number(it.deposito) }, operacao: op, quantidade: q, observacoes: it.obs || 'Contagem de estoque (app Jaeger)', ...(Number(it.custo) > 0 ? { custo: Number(it.custo), preco: Number(it.custo) } : {}) };
    const r = await enviarBling('POST', '/estoques', corpo, token); out.push({ id: it.id, ok: r.ok, ...(r.ok ? {} : { erro: `${r.status}: ${r.txt}` }) }); }
  return { itens: out };
}
// muda nome e/ou unidade de produtos já criados (só esses campos)
async function editarProdutos(itens: { id: number; nome?: string; unidade?: string; situacao?: string }[]) {
  const token = await tokenValido(), out: any[] = [];
  for (const it of (itens || []).slice(0, 40)) { const patch: any = {}; if (it.nome) patch.nome = String(it.nome).slice(0, 120); if (it.unidade) patch.unidade = String(it.unidade).slice(0, 6); if (it.situacao === 'A' || it.situacao === 'I') patch.situacao = it.situacao;
    if (!Number(it.id) || !Object.keys(patch).length) { out.push({ id: it.id, ok: false, erro: 'nada para mudar' }); continue; }
    const r = await enviarBling('PATCH', `/produtos/${Number(it.id)}`, patch, token); out.push({ id: it.id, ok: r.ok, ...(r.ok ? {} : { erro: `${r.status}: ${r.txt}` }) }); }
  return { itens: out };
}
async function atualizarCustos(itens: { id: string | number; custo: number }[]) {
  const token = await tokenValido(), out: unknown[] = [];
  const lerCusto = async (id: string) => Number(((await chamar(`/produtos/${id}`, token) as any)?.data?.fornecedor?.precoCusto) ?? NaN);
  for (const it of (itens || []).slice(0, 50)) {
    const id = String(it.id || '').replace(/\D/g, ''), custo = Math.round(Number(it.custo) * 100) / 100, tent: unknown[] = [];
    if (!id || !(custo >= 0)) { out.push({ id, ok: false, erro: 'dados inválidos' }); continue; }
    try {
      const atual = (await chamar(`/produtos/${id}`, token) as any)?.data ?? {}, f = atual.fornecedor ?? {}, antes = Number(f.precoCusto ?? 0);
      let depois = NaN, via = '';
      // 1) PATCH parcial do produto
      let r = await enviarBling('PATCH', `/produtos/${id}`, { fornecedor: { ...(f.id ? { id: f.id } : {}), ...(f.contato?.id ? { contato: { id: f.contato.id } } : {}), precoCusto: custo } }, token); tent.push({ via: 'patch', ...r });
      if (r.ok) { depois = await lerCusto(id); if (Math.abs(depois - custo) < 0.005) via = 'patch'; }
      // 2) vínculo produto-fornecedor
      if (!via && f.id) {
        let v: any = {}; try { v = (await chamar(`/produtos/fornecedores/${f.id}`, token) as any)?.data ?? {}; } catch { /* segue */ }
        const corpo = { descricao: v.descricao ?? '', codigo: v.codigo ?? f.codigo ?? '', precoCusto: custo, precoCompra: Number(v.precoCompra ?? f.precoCompra ?? 0), padrao: v.padrao ?? true, garantia: v.garantia ?? 0,
          produto: { id: Number(id) }, fornecedor: { id: Number(v.fornecedor?.id ?? f.contato?.id ?? 0) } };
        r = await enviarBling('PUT', `/produtos/fornecedores/${f.id}`, corpo, token); tent.push({ via: 'fornecedor', ...r });
        if (r.ok) { depois = await lerCusto(id); if (Math.abs(depois - custo) < 0.005) via = 'fornecedor'; }
      }
      // 3) produto inteiro (só simples, sem variações nem estrutura)
      if (!via && atual.formato === 'S' && !(atual.variacoes?.length)) {
        const corpo = { ...atual, fornecedor: { ...f, precoCusto: custo } }; delete corpo.id; delete corpo.actionEstoque; delete corpo.variacoes; if (corpo.estoque) delete corpo.estoque.saldoVirtualTotal;
        r = await enviarBling('PUT', `/produtos/${id}`, corpo, token); tent.push({ via: 'produto', ...r });
        if (r.ok) { depois = await lerCusto(id); if (Math.abs(depois - custo) < 0.005) via = 'produto'; }
      }
      out.push({ id, nome: atual.nome, codigo: atual.codigo, antes, depois, ok: !!via, via, ...(via ? {} : { erro: 'o Bling não gravou o custo', tentativas: tent }) });
    } catch (e) { out.push({ id, ok: false, erro: String((e as Error).message || e), tentativas: tent }); }
  }
  return { itens: out };
}

// preço de venda (tabela) dos produtos: PATCH do produto e confere lendo de volta
async function atualizarPrecos(itens: { id: string | number; preco: number }[]) {
  const token = await tokenValido(), out: unknown[] = [];
  for (const it of (itens || []).slice(0, 50)) {
    const id = String(it.id || '').replace(/\D/g, ''), preco = Math.round(Number(it.preco) * 100) / 100;
    if (!id || !(preco > 0)) { out.push({ id, ok: false, erro: 'dados inválidos' }); continue; }
    try {
      const atual = (await chamar(`/produtos/${id}`, token) as any)?.data ?? {}, antes = Number(atual.preco ?? 0);
      const r = await enviarBling('PATCH', `/produtos/${id}`, { preco }, token);
      const depois = Number(((await chamar(`/produtos/${id}`, token) as any)?.data?.preco) ?? NaN);
      out.push({ id, nome: atual.nome, antes, depois, ok: Math.abs(depois - preco) < 0.005, ...(r.ok ? {} : { erro: `Bling (${r.status}): ${r.txt}` }) });
    } catch (e) { out.push({ id, ok: false, erro: String((e as Error).message || e) }); }
  }
  return { itens: out };
}

// ---------- financeiro do pedido: contas a receber, baixa e nota fiscal ----------
const hojeBR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
async function pedidoBling(pedidoId: string) {
  const { data: ped } = await db.from('pedidos').select('id, numero, bling_id, condicao, valor, criado_em').eq('id', pedidoId).maybeSingle();
  if (!ped) throw new Error('Pedido não encontrado'); if (!ped.bling_id) throw new Error('Este pedido ainda não foi enviado ao Bling'); return ped;
}
// contas a receber geradas pelo pedido (com link do boleto e do Pix)
async function contasDoPedido(bid: string, token: string, dataPed?: string, nfId?: string | number) {
  let ids: number[] = []; const origens = [String(bid), ...(nfId ? [String(nfId)] : [])];
  try { const r: any = await chamar(`/contas/receber/boletos?idOrigem=${bid}`, token); const d = r?.data ?? r; ids = (d?.contas ?? (Array.isArray(d) ? d.flatMap((x: any) => x.contas ?? []) : [])).map((c: any) => Number(c.id)).filter(Boolean); } catch { /* segue */ }
  if (!ids.length) { const base = dataPed ? new Date(dataPed).getTime() : Date.now(), de = new Date(base - 15 * 864e5).toISOString().slice(0, 10), ate = new Date(base + 340 * 864e5).toISOString().slice(0, 10); // o Bling aceita no máximo 366 dias
    for (let pg = 1; pg <= 10; pg++) { const r: any = await chamar(`/contas/receber?dataInicial=${de}&dataFinal=${ate}&pagina=${pg}&limite=100`, token); const d = r?.data ?? [];
      d.filter((c: any) => origens.includes(String(c.origem?.id ?? ''))).forEach((c: any) => ids.push(Number(c.id))); if (d.length < 100) break; } }
  const out: any[] = [];
  for (const id of [...new Set(ids)]) { try { const c: any = (await chamar(`/contas/receber/${id}`, token))?.data ?? {};
    out.push({ id: c.id, situacao: c.situacao, valor: c.valor, saldo: c.saldo, vencimento: c.vencimento, forma: c.formaPagamento?.id, conta: c.contaContabil?.descricao ?? null, historico: c.historico || null, linkBoleto: c.linkBoleto || null, linkPix: c.linkQRCodePix || null }); } catch { /* ignora */ } }
  return out;
}
// lança as contas do pedido no Bling (se ainda não tiver) e devolve as contas
async function contasPedido(pedidoId: string) {
  const token = await tokenValido(), ped = await pedidoBling(pedidoId);
  // pedido com nota fiscal: as contas são lançadas pela nota (e ficam com a nota como origem)
  const pv: any = (await chamar(`/pedidos/vendas/${ped.bling_id}`, token) as any)?.data ?? {}, nfId = pv.notaFiscal?.id ? String(pv.notaFiscal.id) : '';
  let contas = await contasDoPedido(String(ped.bling_id), token, ped.criado_em, nfId), lancou = false;
  if (!contas.length) {
    let nf: any = null; if (nfId) { try { nf = (await chamar(`/nfe/${nfId}`, token) as any)?.data ?? null; } catch { nf = null; } } // nota excluída no Bling: segue pelo pedido
    if (nf) {
      if (![5, 6, 7].includes(Number(nf.situacao))) throw new Error(`Este pedido está ligado à nota fiscal ${nf.numero || ''}, que ainda não foi autorizada (situação ${nf.situacao}). Emita a nota pelo botão "Gerar nota fiscal" (ou exclua a nota no Bling) e depois lance a conta.`);
      const r = await enviarBling('POST', `/nfe/${nfId}/lancar-contas`, {}, token);
      if (!r.ok && !/j[aá] (existem|foram|est[aã]o) (as )?contas|contas? j[aá] (foram |est[aã]o )?lan[cç]ad/i.test(r.txt)) throw new Error(`O Bling não lançou as contas da nota: ${r.txt}`);
    } else {
      const r = await enviarBling('POST', `/pedidos/vendas/${ped.bling_id}/lancar-contas`, {}, token);
      if (!r.ok && !/j[aá] (existem|foram|est[aã]o) (as )?contas|contas? j[aá] (foram |est[aã]o )?lan[cç]ad/i.test(r.txt)) throw new Error(`O Bling não lançou as contas: ${r.txt}`);
    }
    lancou = true;
    // o Bling demora alguns segundos para a conta recém-lançada aparecer na busca: tenta de novo até achar (até ~12 s)
    for (const espera of [1500, 2500, 3500, 4500]) { await new Promise(res => setTimeout(res, espera)); contas = await contasDoPedido(String(ped.bling_id), token, ped.criado_em, nfId); if (contas.length) break; }
  }
  return { pedido: ped.numero, lancou, contas };
}
// baixa (recebimento) das contas do pedido: só as que não são boleto; conta financeira pela forma (Regras e metas)
// categoria financeira das vendas de cada vendedor (regras.time[usuario].cat), para representante, PJ, CLT, distribuidor
async function categoriaVendedor(usuarioId?: string | null) {
  if (!usuarioId) return null; try { const { data } = await db.from('regras').select('valor').eq('chave', 'time').maybeSingle(); const c = data?.valor?.[usuarioId]?.cat; return c ? Number(c) : null; } catch { return null; }
}
async function baixarPedido(pedidoId: string, portadorEscolhido?: number | null, dataBx?: string | null) {
  const { data: pedV } = await db.from('pedidos').select('criado_por').eq('id', pedidoId).maybeSingle(), catVend = await categoriaVendedor(pedV?.criado_por);
  const dataOk = dataBx && /^\d{4}-\d{2}-\d{2}$/.test(dataBx) && dataBx <= hojeBR() ? dataBx : hojeBR();
  const token = await tokenValido(), { contas, lancou } = await contasPedido(pedidoId);
  const { data: rb } = await db.from('regras').select('valor').eq('chave', 'bling').maybeSingle(), { data: rp } = await db.from('regras').select('valor').eq('chave', 'fin_portadores').maybeSingle();
  const formas: Record<string, any> = rb?.valor?.formas ?? {}, port: Record<string, any> = rp?.valor ?? {}, nomeForma: Record<string, string> = {};
  Object.entries(formas).forEach(([n, id]) => nomeForma[String(id)] = n);
  let fp: any[] = []; try { fp = ((await chamar('/formas-pagamentos?limite=100', token)) as any)?.data ?? []; } catch { /* segue */ }
  const ehBoleto = (id: any) => /boleto/i.test(nomeForma[String(id)] ?? '') || fp.some((f: any) => String(f.id) === String(id) && (f.tipoPagamento === 15 || /boleto/i.test(f.descricao)));
  const nomeDe = (id: any) => nomeForma[String(id)] ?? (fp.find((f: any) => String(f.id) === String(id))?.descricao ?? '');
  let blingConta: number | null = null;
  const portadorDe = async (id: any) => { const n = nomeDe(id), k = Object.keys(port).find(x => semAc(n).startsWith(semAc(x))); if (k && port[k]) return Number(port[k]);
    if (/pix/i.test(n)) { if (blingConta == null) { try { const cs = ((await chamar('/contas-contabeis', token)) as any)?.data ?? []; blingConta = Number(cs.find((c: any) => /bling conta/i.test(c.descricao))?.id) || 0; } catch { blingConta = 0; } } return blingConta || null; }
    return null; };
  if (!contas.length) throw new Error('O Bling lançou a conta a receber, mas ela ainda não apareceu para dar baixa. Toque em "Marcar como pago" de novo em alguns segundos.');
  const out: any[] = [];
  for (const c of contas) {
    if (![1, 3].includes(Number(c.situacao))) { out.push({ id: c.id, ok: true, ja: true }); continue; }
    if (ehBoleto(c.forma)) { out.push({ id: c.id, ok: true, boleto: true }); continue; }
    // conta financeira: a escolhida na hora (app) ou a da forma em Regras e metas
    const pid = portadorEscolhido ? Number(portadorEscolhido) : await portadorDe(c.forma);
    if (blingConta == null) { try { const cs = ((await chamar('/contas-contabeis', token)) as any)?.data ?? []; blingConta = Number(cs.find((x: any) => /bling conta/i.test(x.descricao))?.id) || 0; } catch { blingConta = 0; } }
    const naBlingConta = !!pid && pid === blingConta;
    // a conta a receber passa a apontar para a conta escolhida (senão ela segue mostrando a da forma, ex.: Bling Conta) e a baixa leva a categoria,
    // para o lançamento em Caixas e bancos já vir classificado
    let det: any = null; try { det = ((await chamar(`/contas/receber/${c.id}`, token)) as any)?.data; } catch { /* segue */ }
    if (det && pid && !naBlingConta && String(det.portador?.id ?? '') !== String(pid)) {
      const corpoC: any = { vencimento: det.vencimento, valor: Number(det.valor), contato: { id: det.contato?.id }, formaPagamento: { id: det.formaPagamento?.id }, dataEmissao: det.dataEmissao, competencia: det.competencia, historico: det.historico || '', numeroDocumento: det.numeroDocumento || '', portador: { id: pid }, ...(det.categoria?.id ? { categoria: { id: det.categoria.id } } : {}), ...(det.ocorrencia ? { ocorrencia: det.ocorrencia } : {}) };
      try { await enviarBling('PUT', `/contas/receber/${c.id}`, corpoC, token); } catch { /* a baixa vai para a conta escolhida mesmo assim */ } }
    const catB = catVend || det?.categoria?.id;
    const corpo: any = { data: dataOk, valorRecebido: Number(c.saldo || c.valor), historico: `Recebido na entrega · ${c.historico || 'pedido'} (app Jaeger)`, ...(pid && !naBlingConta ? { portador: { id: pid } } : {}), ...(catB ? { categoria: { id: Number(catB) } } : {}) };
    const r = await enviarBling('POST', `/contas/receber/${c.id}/baixar`, corpo, token);
    out.push({ id: c.id, valor: corpo.valorRecebido, forma: nomeDe(c.forma), ok: r.ok, ...(r.ok ? {} : { erro: `Bling (${r.status}): ${r.txt}` }) });
  }
  // tudo recebido: o pedido passa a "Atendido" no Bling e no app
  let atendido = false;
  if (out.length && out.every((c: any) => c.ok && !c.boleto)) { try { atendido = await atenderPedido(pedidoId, token); } catch { /* segue */ } }
  return { lancou, contas: out, atendido };
}
// muda o pedido para "Atendido" (situação 9 do Bling) e grava no app
async function atenderPedido(pedidoId: string, token: string) {
  const { data: ped } = await db.from('pedidos').select('id, bling_id, bling_situacao').eq('id', pedidoId).maybeSingle();
  if (!ped?.bling_id) return false; if (/atendid/i.test(ped.bling_situacao || '')) return true;
  const r = await enviarBling('PATCH', `/pedidos/vendas/${ped.bling_id}/situacoes/9`, {}, token);
  if (!r.ok && !/mesma situa|j[aá] est/i.test(r.txt)) throw new Error(`Bling não mudou para Atendido: ${r.txt}`);
  await db.from('pedidos').update({ bling_situacao: 'Atendido' }).eq('id', pedidoId); return true;
}
// confere os pedidos em aberto: se todas as contas a receber já estão recebidas (ou o app marcou pago sem conta em aberto), vira "Atendido"
async function atenderRecebidos() {
  const token = await tokenValido(), desde = new Date(Date.now() - 150 * 864e5).toISOString();
  const { data: peds } = await db.from('pedidos').select('id, bling_id, bling_situacao, criado_em').not('bling_id', 'is', null).gte('criado_em', desde);
  const abertos = (peds ?? []).filter((o: any) => /em aberto|em andamento/i.test(o.bling_situacao || ''));
  if (!abertos.length) return { conferidos: 0, atendidos: [] };
  const { data: rf } = await db.from('regras').select('valor').eq('chave', 'pedidos_fin').maybeSingle(); const PF: Record<string, any> = rf?.valor ?? {};
  // todas as contas a receber com vencimento na janela, agrupadas pela origem (pedido ou nota)
  const porOrigem: Record<string, number[]> = {}, de = new Date(Date.now() - 200 * 864e5).toISOString().slice(0, 10), ate = new Date(Date.now() + 160 * 864e5).toISOString().slice(0, 10);
  for (let pg = 1; pg <= 30; pg++) { const r: any = await chamar(`/contas/receber?dataInicial=${de}&dataFinal=${ate}&pagina=${pg}&limite=100`, token), d = r?.data ?? [];
    d.forEach((c: any) => { const o = String(c.origem?.id ?? ''); if (o) (porOrigem[o] = porOrigem[o] || []).push(Number(c.situacao)); }); if (d.length < 100) break; }
  const atendidos: string[] = [], erros: any[] = [];
  for (const o of abertos) { try {
    let sits = porOrigem[String(o.bling_id)];
    if (!sits) { const nfId = PF[o.id]?.nfe?.id ?? ((await chamar(`/pedidos/vendas/${o.bling_id}`, token) as any)?.data?.notaFiscal?.id); if (nfId) sits = porOrigem[String(nfId)]; }
    const validas = (sits ?? []).filter(x => ![4, 5].includes(x)), tudoRecebido = validas.length > 0 && validas.every(x => x === 2), pagoSemConta = !validas.length && !!PF[o.id]?.pago;
    if ((tudoRecebido || pagoSemConta) && await atenderPedido(o.id, token)) atendidos.push(o.id);
  } catch (e) { erros.push({ id: o.id, erro: (e as Error).message }); } }
  return { conferidos: abertos.length, atendidos, erros };
}
// nota fiscal: gera a NF-e do pedido, transmite para a SEFAZ e devolve número e links
async function lerNfe(id: number | string, token: string) { const n: any = (await chamar(`/nfe/${id}`, token))?.data ?? {}; return { id: n.id, numero: n.numero, serie: n.serie, situacao: n.situacao, chave: n.chaveAcesso || null, linkDanfe: n.linkDanfe || null, linkPDF: n.linkPDF || null, valor: n.valorNota }; }
// próximo número de NF-e: o maior número já usado (autorizada, emitida, cancelada ou denegada) + 1, na mesma série
async function proximoNumeroNfe(token: string, serie?: number | string) {
  // a listagem do Bling não traz a série: considera todas as notas de saída e, se vier série, só as da mesma série
  let max = 0; const ser = serie != null && serie !== '' ? Number(serie) : null;
  for (let pg = 1; pg <= 20; pg++) {
    const r: any = await chamar(`/nfe?tipo=1&limite=100&pagina=${pg}`, token), d = r?.data ?? [];
    d.forEach((n: any) => { const num = parseInt(String(n.numero || '0'), 10) || 0, sit = Number(n.situacao), sn = n.serie === '' || n.serie == null ? null : Number(n.serie);
      if ([2, 5, 6, 7, 9].includes(sit) && (ser == null || sn == null || sn === ser) && num > max) max = num; });
    if (d.length < 100) break;
  }
  return { numero: max + 1, serie: ser, ultimo: max };
}
async function gerarNfe(pedidoId: string, nfeId?: string, numero?: number) {
  const token = await tokenValido(); let id = nfeId ? Number(nfeId) : 0;
  if (id) { try { await chamar(`/nfe/${id}`, token); } catch { id = 0; } } // a nota rejeitada foi excluída no Bling: gera outra
  if (!id) { const ped = await pedidoBling(pedidoId);
    const r = await fetchB(`${API}/pedidos/vendas/${ped.bling_id}/gerar-nfe`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'enable-jwt': '1' } });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) {
      // a venda já tem uma nota (rejeitada/pendente) ligada a ela: reaproveita essa nota em vez de gerar outra
      if (/referenciada/i.test(JSON.stringify(j))) { const pv: any = (await chamar(`/pedidos/vendas/${ped.bling_id}`, token))?.data ?? {}; id = Number(pv.notaFiscal?.id) || 0; }
      if (!id) throw new Error(`O Bling não gerou a nota (${r.status}): ${JSON.stringify(j?.error ?? j).slice(0, 600)}`);
    } else { id = Number(j?.data?.idNotaFiscal ?? j?.idNotaFiscal); if (!id) throw new Error('O Bling não devolveu o número da nota'); } }
  // numeração: usa o número informado (ou o próximo da série) antes de transmitir
  const nota: any = (await chamar(`/nfe/${id}`, token))?.data ?? {};
  const alvo = Number(numero) || (await proximoNumeroNfe(token, nota.serie)).numero, atual = parseInt(String(nota.numero || '0'), 10) || 0;
  // nota reaproveitada guarda o destinatário de quando foi gerada: atualiza com o cadastro atual do cliente no Bling (IE, CEP, endereço corrigidos depois)
  let contatoNovo: any = null;
  if (nota.contato?.id) { try { const c: any = (await chamar(`/contatos/${nota.contato.id}`, token))?.data; const g = c?.endereco?.geral || {};
    if (c) { contatoNovo = { ...nota.contato, nome: c.nome || nota.contato.nome, tipoPessoa: c.tipo || nota.contato.tipoPessoa, numeroDocumento: c.numeroDocumento || nota.contato.numeroDocumento, ie: c.ie ?? nota.contato.ie, ...(c.indicadorIe ? { contribuinte: Number(c.indicadorIe) } : {}),
      endereco: { ...(nota.contato.endereco || {}), ...(g.endereco ? { endereco: g.endereco } : {}), ...(g.numero ? { numero: g.numero } : {}), ...(g.complemento ? { complemento: g.complemento } : {}), ...(g.bairro ? { bairro: g.bairro } : {}), ...(g.cep ? { cep: g.cep } : {}), ...(g.municipio ? { municipio: g.municipio } : {}), ...(g.uf ? { uf: g.uf } : {}) } };
      if (JSON.stringify(contatoNovo) === JSON.stringify(nota.contato)) contatoNovo = null; } } catch { /* segue com o destinatário da nota */ } }
  if ((alvo && alvo !== atual) || contatoNovo) {
    const corpo: any = { ...nota, numero: String(alvo || atual).padStart(6, '0'), ...(contatoNovo ? { contato: contatoNovo } : {}) }; ['id', 'situacao', 'chaveAcesso', 'xml', 'linkDanfe', 'linkPDF'].forEach(k => delete corpo[k]);
    const u = await enviarBling('PUT', `/nfe/${id}`, corpo, token);
    if (!u.ok) throw new Error(`O Bling não aceitou atualizar a nota (número ${alvo}${contatoNovo ? ' e dados do cliente' : ''}) (${u.status}): ${u.txt}`);
  }
  const env = await enviarBling('POST', `/nfe/${id}/enviar`, {}, token);
  await new Promise(res => setTimeout(res, 1500));
  const n = await lerNfe(id, token);
  return { ...n, enviada: env.ok, ...(env.ok && ![4].includes(Number(n.situacao)) ? {} : { erro: `A nota ${n.numero || ''} não foi autorizada: ${env.ok ? 'rejeitada pela SEFAZ, veja o motivo no Bling' : env.txt}` }) };
}

// PDF da nota (DANFE) em base64, para o app compartilhar o arquivo no WhatsApp
async function pdfNfe(nfeId: string) {
  const token = await tokenValido(), n: any = (await chamar(`/nfe/${nfeId}`, token) as any)?.data ?? {};
  for (const url of [n.linkPDF, n.linkDanfe].filter(Boolean)) {
    try { const u = new URL(url); if (!/(^|\.)bling\.com\.br$/i.test(u.hostname)) continue;
      const r = await fetch(url, { redirect: 'follow' }); const tipo = r.headers.get('content-type') || ''; if (!r.ok || !/pdf/i.test(tipo)) continue;
      const b = new Uint8Array(await r.arrayBuffer()); let bin = ''; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
      return { nome: `NF ${n.numero || nfeId}.pdf`, base64: btoa(bin) };
    } catch { /* tenta o próximo link */ }
  }
  throw new Error('O Bling não devolveu o PDF da nota (só o link).');
}

// cliente novo: procura pelo nome exato e, se não existir, cria o cadastro no Bling com os dados do app
async function criarContatoBling(p: any, doc: string, token: string): Promise<number | null> {
  if (!p?.nome) return null;
  const nome = String(p.razao_social || p.nome).trim();
  try { const r = await chamar(`/contatos?limite=5&pesquisa=${encodeURIComponent(nome)}`, token); const igual = (r?.data ?? []).find((c: any) => String(c.nome || '').trim().toLowerCase() === nome.toLowerCase()); if (igual?.id) return Number(igual.id); } catch { /* segue para criar */ }
  // telefone: tira o 0 do DDD e o 55; celular (9 dígitos depois do DDD) vai em "celular", fixo vai em "telefone" (o Bling recusa fixo no celular)
  const limpa = (t: unknown) => { let x = String(t || '').replace(/\D/g, ''); if (x.startsWith('55') && x.length > 11) x = x.slice(2); if (x.startsWith('0')) x = x.replace(/^0+/, ''); return x.length === 10 || x.length === 11 ? x : ''; };
  const fones = [p.contatos?.whatsapp, p.contatos?.telefone, p.telefone].map(limpa).filter(Boolean);
  const cel = fones.find(x => x.length === 11 && x[2] === '9') || '', fixo = fones.find(x => x.length === 10) || '';
  const rua = String(p.endereco || '').replace(/,\s*\d+.*$/, '').trim();
  const corpo: Record<string, unknown> = {
    nome, fantasia: p.nome, situacao: 'A', tipo: doc.length === 11 ? 'F' : doc.length === 14 ? 'J' : (p.consumidor_final ? 'F' : 'J'), indicadorIe: p.ie ? Number(p.contribuinte_icms || 1) : Number(p.contribuinte_icms || 9), ...(p.ie ? { ie: String(p.ie) } : {}),
    ...(doc ? { numeroDocumento: doc } : {}), ...(cel ? { celular: cel } : {}), ...(fixo ? { telefone: fixo } : {}), ...(p.contatos?.email ? { email: p.contatos.email } : {}),
    endereco: { geral: { endereco: rua || undefined, numero: p.numero || (String(p.endereco || '').match(/,\s*(\d+)/)?.[1]) || 'S/N', bairro: p.bairro || undefined, municipio: p.cidade || undefined, uf: p.uf || 'RS', cep: String(p.cep || '').replace(/\D/g, '') || undefined } },
  };
  const postar = (c: unknown) => fetchB(`${API}/contatos`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'enable-jwt': '1' }, body: JSON.stringify(c) });
  let r = await postar(corpo), res: any = await r.json().catch(() => ({}));
  // cidade escrita diferente da do Bling ou telefone inválido: cria o cadastro mesmo assim, sem o campo recusado (dá para completar depois no Bling)
  if (!r.ok) { const campos = (res?.error?.fields ?? []).map((f: any) => String(f.element || '')).join(' ');
    if (/cidade|municipio|uf|cep|endereco/i.test(campos)) delete corpo.endereco;
    if (/celular/i.test(campos)) delete corpo.celular; if (/telefone/i.test(campos)) delete corpo.telefone;
    if (/cidade|municipio|uf|cep|endereco|celular|telefone/i.test(campos)) { r = await postar(corpo); res = await r.json().catch(() => ({})); } }
  if (!r.ok) throw new Error(`Cliente novo: o Bling recusou criar o cadastro (${r.status}): ${JSON.stringify(res?.error ?? res).slice(0, 500)}`);
  const id = res?.data?.id ? Number(res.data.id) : null;
  if (id) await db.from('pdvs').update({ bling_contato_id: String(id) }).eq('id', p.id);
  return id;
}

// envia um pedido do app para o Bling (configuração em regras.chave = 'bling')
// id da forma de pagamento no Bling: primeiro o que está nas regras; senão procura pelo nome (ex.: "Cartão" acha "Cartão de crédito")
const semAc = (t: string) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
async function idForma(nome: string, cfg: Record<string, any>, token: string): Promise<number | null> {
  const f = (cfg.formas ?? {})[nome]; if (f) return Number(f);
  const r = await chamar('/formas-pagamentos?limite=100', token), alvo = semAc(nome).split(' ')[0];
  const ativas = (r?.data ?? []).filter((x: any) => x.situacao === 1);
  const achou = ativas.find((x: any) => semAc(x.descricao).includes(alvo));
  return achou ? Number(achou.id) : null;
}

// cliente já existente no Bling mas sem CNPJ/endereço (cadastrado antes, incompleto): completa com os dados do app antes da venda,
// para o pedido e a nota saírem com os dados fiscais. Só preenche o que está faltando ou mudou; não apaga nada do Bling
async function completarContatoBling(contatoId: number, p: any, doc: string, token: string) {
  const atual = (await chamar(`/contatos/${contatoId}`, token))?.data; if (!atual) return { ok: false, motivo: 'contato não encontrado no Bling' };
  const g = atual.endereco?.geral || {}, rua = String(p.endereco || '').replace(/,\s*\d+.*$/, '').trim(), num = p.numero || (String(p.endereco || '').match(/,\s*(\d+)/)?.[1]) || '';
  const cep = String(p.cep || '').replace(/\D/g, ''), docB = String(atual.numeroDocumento || '').replace(/\D/g, '');
  const precisa = (doc && docB !== doc) || (rua && !g.endereco) || (cep && String(g.cep || '').replace(/\D/g, '') !== cep) || (p.bairro && !g.bairro) || (p.cidade && !g.municipio) || (p.razao_social && atual.nome !== p.razao_social) || (p.ie && String(atual.ie || '').replace(/\D/g, '') !== String(p.ie).replace(/\D/g, '')) || (p.contribuinte_icms && Number(atual.indicadorIe) !== Number(p.contribuinte_icms));
  if (!precisa) return { ok: true, mudou: false };
  const corpo: Record<string, any> = { ...atual }; delete corpo.id;
  if (!corpo.dadosAdicionais?.dataNascimento || /^0000/.test(corpo.dadosAdicionais.dataNascimento)) delete corpo.dadosAdicionais;
  if (corpo.financeiro?.categoria && !corpo.financeiro.categoria.id) delete corpo.financeiro.categoria;
  if (corpo.pais && !corpo.pais.nome) delete corpo.pais; if (!corpo.orgaoPublico) delete corpo.orgaoPublico;
  if (p.razao_social) corpo.nome = String(p.razao_social).trim(); if (p.nome) corpo.fantasia = p.nome;
  if (doc) { corpo.numeroDocumento = doc; corpo.tipo = doc.length === 11 ? 'F' : 'J'; if (!corpo.indicadorIe) corpo.indicadorIe = 9; }
  if (p.ie) { corpo.ie = String(p.ie); corpo.indicadorIe = Number(p.contribuinte_icms || 1); } else if (p.contribuinte_icms) corpo.indicadorIe = Number(p.contribuinte_icms);
  corpo.endereco = { ...(atual.endereco || {}), geral: { ...g, ...(rua ? { endereco: rua } : {}), ...(num ? { numero: String(num) } : {}), ...(p.bairro ? { bairro: p.bairro } : {}), ...(p.cidade ? { municipio: p.cidade } : {}), uf: p.uf || g.uf || 'RS', ...(cep ? { cep } : {}) } };
  const put = (c: unknown) => fetchB(`${API}/contatos/${contatoId}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'enable-jwt': '1' }, body: JSON.stringify(c) });
  let r = await put(corpo);
  if (!r.ok) { const res = await r.json().catch(() => ({})); throw new Error(`O Bling recusou completar o cadastro do cliente (${r.status}): ${JSON.stringify(res?.error ?? res).slice(0, 400)}`); }
  return { ok: true, mudou: true };
}
async function sincronizarCliente(pdvId: string) {
  const token = await tokenValido();
  const { data: p } = await db.from('pdvs').select('*, contatos!pdvs_contato_id_fkey(nome, telefone, whatsapp, email)').eq('id', pdvId).single();
  if (!p) throw new Error('Negócio não encontrado');
  const doc = String(p.cnpj ?? '').replace(/\D/g, '');
  let id = p.bling_contato_id ? Number(p.bling_contato_id) : null;
  if (!id && doc) { const r = await chamar(`/contatos?limite=1&numeroDocumento=${doc}`, token); id = r?.data?.[0]?.id ?? null; if (id) await db.from('pdvs').update({ bling_contato_id: String(id) }).eq('id', p.id); }
  if (!id) { id = await criarContatoBling(p, doc, token); return { ok: true, criado: true, bling_contato_id: id }; }
  return { ...(await completarContatoBling(id, p, doc, token)), bling_contato_id: id };
}

// CNPJ → dados da Receita e do Sintegra (gratuitos): endereço, inscrição estadual ativa na UF, contribuinte do ICMS e regime.
// publica.cnpj.ws traz a IE; BrasilAPI completa o que faltar. Contribuinte: com IE ativa = 1; sem IE = 9 (não contribuinte)
async function consultarCnpj(cnpjIn: string) {
  const c = String(cnpjIn || '').replace(/\D/g, ''); if (c.length !== 14) throw new Error('CNPJ precisa ter 14 números');
  const pega = async (u: string) => { try { const r = await fetch(u, { headers: { Accept: 'application/json' } }); return r.ok ? await r.json() : null; } catch { return null; } };
  const [ws, ba]: any[] = await Promise.all([pega(`https://publica.cnpj.ws/cnpj/${c}`), pega(`https://brasilapi.com.br/api/cnpj/v1/${c}`)]);
  if (!ws && !ba) throw new Error('CNPJ não encontrado na Receita');
  const e = ws?.estabelecimento || {}, uf = e.estado?.sigla || ba?.uf || '';
  const ies = (e.inscricoes_estaduais || []).filter((i: any) => !uf || i.estado?.sigla === uf), ieAt = ies.find((i: any) => i.ativo) || null;
  const simples = ws?.simples ? (ws.simples.mei === 'Sim' ? 'MEI' : ws.simples.simples === 'Sim' ? 'Simples Nacional' : 'Regime normal') : ba ? (ba.opcao_pelo_mei ? 'MEI' : ba.opcao_pelo_simples ? 'Simples Nacional' : 'Regime normal') : null;
  const cap = (x: string) => String(x || '').toLowerCase().replace(/(^|\s)\S/g, (m) => m.toUpperCase());
  const rua = [e.tipo_logradouro, e.logradouro].filter(Boolean).join(' ') || [ba?.descricao_tipo_de_logradouro, ba?.logradouro].filter(Boolean).join(' ');
  return {
    cnpj: c, razao_social: ws?.razao_social || ba?.razao_social || '', nome_fantasia: e.nome_fantasia || ba?.nome_fantasia || '', descricao_situacao_cadastral: e.situacao_cadastral || ba?.descricao_situacao_cadastral || '',
    descricao_tipo_de_logradouro: '', logradouro: cap(rua), numero: e.numero || ba?.numero || '', complemento: e.complemento || ba?.complemento || '', bairro: cap(e.bairro || ba?.bairro || ''),
    municipio: e.cidade?.nome || ba?.municipio || '', uf, cep: String(e.cep || ba?.cep || '').replace(/\D/g, ''),
    ie: ieAt?.inscricao_estadual || null, ie_situacao: ieAt ? 'ativa' : ies.length ? 'inativa' : (ws ? 'sem IE' : 'não consultada'), contribuinte_icms: ieAt ? 1 : (ws ? 9 : null), regime_tributario: simples,
    atividade: e.atividade_principal?.descricao || ba?.cnae_fiscal_descricao || '',
  };
}

async function enviarPedido(pedidoId: string, atualizar = false) { // atualizar: reescreve no Bling o pedido já enviado (mesmo número), sem excluir
  const token = await tokenValido();
  const { data: ped, error } = await db.from('pedidos').select('*, pdvs(*, contatos!pdvs_contato_id_fkey(nome, telefone, whatsapp, email)), pedido_itens(quantidade, bonificado, preco_unit, produtos(id, linha, sabor, preco, bling_produto_id, bling_codigo))').eq('id', pedidoId).single();
  if (error || !ped) { const msg = 'Não consegui ler o pedido no banco: ' + (error?.message || 'pedido não encontrado'); await db.from('pedidos').update({ bling_status: 'erro', bling_erro: msg }).eq('id', pedidoId); throw new Error(msg); }
  if (ped.bling_id && !atualizar) return { ja_enviado: true, bling_id: ped.bling_id, numero: ped.bling_pedido_id };
  if (atualizar && !ped.bling_id) atualizar = false;
  const { data: rg } = await db.from('regras').select('valor').eq('chave', 'bling').maybeSingle();
  const cfg = (rg?.valor ?? {}) as Record<string, any>;
  // contato no Bling: id guardado ou busca pelo CNPJ/CPF
  let contatoId = ped.pdvs?.bling_contato_id ? Number(ped.pdvs.bling_contato_id) : null;
  const doc = String(ped.pdvs?.cnpj ?? '').replace(/\D/g, '');
  if (!contatoId && doc) { const r = await chamar(`/contatos?limite=1&numeroDocumento=${doc}`, token); contatoId = r?.data?.[0]?.id ?? null; }
  if (!contatoId) contatoId = await criarContatoBling(ped.pdvs, doc, token);
  else if (doc) { try { await completarContatoBling(contatoId, ped.pdvs, doc, token); } catch (e) { console.warn('completar contato', (e as Error).message); } }
  if (!contatoId) throw new Error('Não consegui achar nem criar o cliente no Bling.');
  // data do pedido: hoje, ou a data de venda informada no app (pedido lançado depois, com data anterior)
  const dVenda = new Date(new Date(ped.criado_em || Date.now()).getTime() - 3 * 3600e3).toISOString().slice(0, 10), hoje = dVenda < hojeBR() ? dVenda : hojeBR();
  // categoria financeira pelo vendedor (Time → categoria das vendas); sem ela, a padrão das Regras do Bling
  const catVend = await categoriaVendedor(ped.criado_por);
  // vencimento antes da data do pedido o Bling não aceita ao lançar as contas: vira a data de hoje
  const maxD = (a: string, b: string) => String(a) < String(b) ? b : a;
  // preço abaixo da tabela vai como preço de tabela + desconto no pedido (o Bling mostra o desconto)
  let descontoReais = 0;
  const itens = (ped.pedido_itens ?? []).filter((i: any) => i.quantidade > 0).map((i: any) => {
    const pr = i.produtos ?? {};
    const tabela = Number(pr.preco) || 0, cobrado = Number(i.preco_unit) || 0;
    const valorItem = tabela && cobrado < tabela ? tabela : cobrado;
    if (valorItem > cobrado) descontoReais += (valorItem - cobrado) * i.quantidade;
    if (!pr.bling_produto_id && !pr.bling_codigo) throw new Error(`Produto sem vínculo com o Bling: ${pr.linha} ${pr.sabor}`);
    return { ...(pr.bling_produto_id ? { produto: { id: Number(pr.bling_produto_id) } } : {}), ...(pr.bling_codigo ? { codigo: pr.bling_codigo } : {}),
      descricao: `${pr.linha} - ${pr.sabor}`.trim(), quantidade: i.quantidade, valor: valorItem, ...(cfg.unidade ? { unidade: cfg.unidade } : {}), ...(cfg.natureza_id ? { naturezaOperacao: { id: Number(cfg.natureza_id) } } : {}) };
  });
  if (!itens.length) throw new Error('Pedido sem itens');
  descontoReais = Math.round(descontoReais * 100) / 100;
  // entrega terceirizada: cobrada do cliente soma no total (frete por conta do destinatário); por nossa conta só fica registrada
  const frete = Number(ped.frete) || 0, freteCobrado = frete > 0 && ped.frete_cobrado !== false;
  const total = itens.reduce((a: number, i: any) => a + i.quantidade * i.valor, 0) - descontoReais + (freteCobrado ? frete : 0);
  // parcelas: pagamento dividido (ex.: Pix + Cartão) ou uma forma só; a soma acompanha o total do pedido
  let parcelas: any[] = [];
  const lista = Array.isArray(ped.pagamentos) && ped.pagamentos.length ? ped.pagamentos : null;
  if (lista) {
    const soma = lista.reduce((a: number, x: any) => a + Number(x.valor || 0), 0) || 1, fator = total / soma;
    for (const x of lista) {
      const id = await idForma(x.forma, cfg, token);
      if (!id) throw new Error(`Não existe a forma de pagamento "${x.forma}" no Bling. Crie em Cadastros → Formas de pagamento e tente de novo.`);
      parcelas.push({ dataVencimento: maxD(x.vencimento ?? ped.vencimento ?? hoje, hoje), valor: Math.round(Number(x.valor) * fator * 100) / 100, formaPagamento: { id } });
    }
    const dif = Math.round((total - parcelas.reduce((a, x) => a + x.valor, 0)) * 100) / 100; parcelas[parcelas.length - 1].valor = Math.round((parcelas[parcelas.length - 1].valor + dif) * 100) / 100;
  } else {
    const forma = (await idForma(ped.condicao, cfg, token).catch(() => null)) ?? (cfg.forma_padrao ? Number(cfg.forma_padrao) : null);
    if (forma) parcelas = [{ dataVencimento: maxD(ped.vencimento ?? hoje, hoje), valor: Math.round(total * 100) / 100, formaPagamento: { id: forma } }];
  }
  const corpo: Record<string, unknown> = {
    data: hoje, dataSaida: hoje, dataPrevista: hoje,
    contato: { id: contatoId },
    itens,
    ...(descontoReais > 0 ? { desconto: { valor: descontoReais, unidade: 'REAL' } } : {}),
    ...(parcelas.length ? { parcelas } : {}),
    ...(cfg.loja_id ? { loja: { id: Number(cfg.loja_id) } } : {}),
    ...(cfg.vendedor_id ? { vendedor: { id: Number(cfg.vendedor_id) } } : {}),
    ...(cfg.situacao_id ? { situacao: { id: Number(cfg.situacao_id) } } : {}),
    ...(catVend || cfg.categoria_id ? { categoria: { id: Number(catVend || cfg.categoria_id) } } : {}),
    transporte: frete > 0 ? (freteCobrado ? { fretePorConta: 1, frete } : { fretePorConta: 0 }) : { fretePorConta: Number(cfg.frete ?? 9) },
    observacoes: cfg.observacoes ?? undefined,
    observacoesInternas: `Lançado pelo app Jaeger Comercial · pedido ${ped.numero} · ${ped.condicao}${frete > 0 ? ` · entrega terceirizada R$ ${frete.toFixed(2).replace('.', ',')} ${freteCobrado ? 'cobrada do cliente' : 'por nossa conta'}` : ''}`,
  };
  try {
    if (atualizar) { const dOrig = new Date(new Date(ped.criado_em).getTime() - 3 * 3600e3).toISOString().slice(0, 10); corpo.data = dOrig; corpo.dataSaida = dOrig; corpo.dataPrevista = dOrig; if (ped.bling_pedido_id) corpo.numero = Number(ped.bling_pedido_id) || undefined;
      // data e hora da edição: o Bling ignora o PUT quando acha as "informações idênticas", e a observação diferente evita isso
      const quando = new Date(Date.now() - 3 * 3600e3).toISOString().replace('T', ' ').slice(0, 16).split(' '), quandoTxt = quando[0].split('-').reverse().slice(0, 2).join('/') + ' ' + quando[1];
      corpo.observacoesInternas = String(corpo.observacoesInternas) + ' · editado no app em ' + quandoTxt;
      // itens que já existem no Bling vão com o id deles (o Bling atualiza esses e tira os que não vierem)
      const atual: any = (await chamar(`/pedidos/vendas/${ped.bling_id}`, token))?.data ?? {};
      const exist: any[] = atual.itens ?? [], usados = new Set<number>();
      (corpo.itens as any[]).forEach((it: any) => { const e = exist.find((x: any) => !usados.has(x.id) && ((it.produto?.id && Number(x.produto?.id) === Number(it.produto.id)) || (it.codigo && x.codigo === it.codigo))); if (e) { usados.add(e.id); it.id = e.id; } });
      const put = async () => { const r = await fetchB(`${API}/pedidos/vendas/${ped.bling_id}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'enable-jwt': '1' }, body: JSON.stringify(corpo) });
        const res = await r.json().catch(() => ({})); if (!r.ok && !/id[eê]nticas a [uú]ltima venda/i.test(JSON.stringify(res))) throw new Error(`Bling recusou a edição (${r.status}): ${JSON.stringify(res?.error ?? res).slice(0, 600)}`); return { ok: r.ok, res }; };
      const quer = Math.round(((corpo.itens as any[]).reduce((a, i: any) => a + i.quantidade * i.valor, 0) - descontoReais + (freteCobrado ? frete : 0)) * 100) / 100;
      // estoque já lançado trava a mudança dos itens: estorna antes e lança de novo depois
      const pfE = (await lerPF())[pedidoId]?.estoque; if (pfE) { await enviarBling('POST', `/pedidos/vendas/${ped.bling_id}/estornar-estoque`, {}, token).catch(() => null); }
      let tent = await put(), depois: any = (await chamar(`/pedidos/vendas/${ped.bling_id}`, token))?.data ?? {};
      // o Bling trava os itens quando o pedido já tem contas a receber lançadas: estorna as contas (só se nenhuma foi recebida), edita e lança de novo
      let contasRefeitas = false;
      if (Math.abs(Number(depois.total) - quer) > 0.05) {
        const nfId = depois.notaFiscal?.id ? String(depois.notaFiscal.id) : '', cts = await contasDoPedido(String(ped.bling_id), token, ped.criado_em, nfId).catch(() => []);
        if (cts.length && cts.some((c: any) => Number(c.situacao) !== 1 || (c.saldo != null && Math.abs(Number(c.saldo) - Number(c.valor)) > 0.01))) throw new Error('A conta a receber deste pedido já foi recebida (total ou parcial), e o Bling não deixa mudar os itens. Estorne o recebimento no Bling e edite de novo.');
        if (cts.length) { const e = await enviarBling('POST', `/pedidos/vendas/${ped.bling_id}/estornar-contas`, {}, token);
          if (e.ok || /n[aã]o.*lan[cç]ad|estornad/i.test(e.txt)) { contasRefeitas = true; tent = await put(); depois = (await chamar(`/pedidos/vendas/${ped.bling_id}`, token))?.data ?? {}; } }
      }
      if (Math.abs(Number(depois.total) - quer) > 0.05) { // segunda tentativa: itens sem id (o Bling troca a lista inteira)
        corpo.observacoesInternas = String(corpo.observacoesInternas) + '.'; (corpo.itens as any[]).forEach((it: any) => delete it.id); tent = await put(); depois = (await chamar(`/pedidos/vendas/${ped.bling_id}`, token))?.data ?? {}; }
      if (contasRefeitas) { const l = await enviarBling('POST', `/pedidos/vendas/${ped.bling_id}/lancar-contas`, {}, token); if (!l.ok && !/j[aá].*lan[cç]ad/i.test(l.txt)) console.warn('lancar-contas', l.status, l.txt); }
      if (pfE) { const dep = await depositoVenda(token); await enviarBling('POST', dep ? `/pedidos/vendas/${ped.bling_id}/lancar-estoque/${dep}` : `/pedidos/vendas/${ped.bling_id}/lancar-estoque`, {}, token).catch(() => null); }
      const resTxt = tent.ok ? '' : ` · resposta do Bling: ${JSON.stringify(tent.res?.error ?? tent.res).slice(0, 300)}`;
      if (Math.abs(Number(depois.total) - quer) > 0.05) { const sobras = (depois.itens ?? []).filter((x: any) => !(corpo.itens as any[]).some((i: any) => i.id === x.id)).map((x: any) => `${x.descricao || x.codigo} (${x.quantidade})`);
        throw new Error(`O Bling ficou com R$ ${Number(depois.total).toFixed(2)} em vez de R$ ${quer.toFixed(2)}${sobras.length ? ` · manteve itens que você tirou: ${sobras.join(', ')}. Tire esses itens direto no Bling.` : '. Ajuste as quantidades direto no Bling.'}${resTxt}`); }
      await db.from('pedidos').update({ bling_status: 'enviado', bling_erro: null }).eq('id', pedidoId);
      let contas: any = null; try { contas = await ajustarContasPedido(ped.bling_id, ped.criado_em, parcelas, token); } catch (e) { contas = { aviso: 'Não consegui conferir as contas a receber: ' + (e as Error).message }; }
      let freteConta: any = null; try { freteConta = await contaFrete(pedidoId, token); } catch (e) { freteConta = { aviso: 'Conta do frete: ' + (e as Error).message }; }
      return { ok: true, atualizado: true, bling_id: ped.bling_id, numero: ped.bling_pedido_id, contas, frete: freteConta };
    }
    const r = await fetchB(`${API}/pedidos/vendas`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'enable-jwt': '1' }, body: JSON.stringify(corpo) });
    const res = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Bling recusou o pedido (${r.status}): ${JSON.stringify(res?.error ?? res).slice(0, 600)}`);
    const id = res?.data?.id;
    let numero: string | null = null;
    try { numero = String((await chamar(`/pedidos/vendas/${id}`, token))?.data?.numero ?? ''); } catch { /* sem número */ }
    await db.from('pedidos').update({ bling_id: id, bling_pedido_id: numero, bling_status: 'enviado', bling_erro: null, bling_situacao: 'Em aberto' }).eq('id', pedidoId);
    await db.from('pdvs').update({ bling_contato_id: String(contatoId) }).eq('id', ped.pdvs.id).is('bling_contato_id', null);
    let freteConta: any = null; if (frete > 0 && !freteCobrado) { try { freteConta = await contaFrete(pedidoId, token); } catch (e) { freteConta = { aviso: 'Conta do frete: ' + (e as Error).message }; } }
    return { ok: true, bling_id: id, numero, alertas: res?.data?.alertas ?? [], enviado: corpo, frete: freteConta };
  } catch (e) {
    if (!atualizar) await db.from('pedidos').update({ bling_status: 'erro', bling_erro: String((e as Error).message).slice(0, 900) }).eq('id', pedidoId);
    else await db.from('pedidos').update({ bling_erro: 'Edição não foi para o Bling: ' + String((e as Error).message).slice(0, 860) }).eq('id', pedidoId);
    throw e;
  }
}

// link curto do Google Maps do celular (maps.app.goo.gl): segue os redirecionamentos e devolve o link completo e as coordenadas
// rota de prospecção: lê um link de rota do Google Maps (/maps/dir/...) e devolve as paradas com coordenadas
async function resolverRota(url: string) {
  if (!/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.|www\.google\.[a-z.]+\/maps|google\.[a-z.]+\/maps)/i.test(url)) throw new Error('Esse não é um link do Google Maps');
  const ua = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', 'Accept-Language': 'pt-BR' };
  let u = url;
  for (let i = 0; i < 8; i++) { const r = await fetch(u, { redirect: 'manual', headers: ua }); const loc = r.headers.get('location');
    if (loc && r.status >= 300 && r.status < 400) { u = new URL(loc, u).toString(); const cont = u.match(/[?&]continue=([^&]+)/); if (/consent\.google/.test(u) && cont) u = decodeURIComponent(cont[1]); continue; }
    break; }
  const dir = u.match(/\/maps\/dir\/(.*?)(?:\/@|\/data=|\?|$)/);
  if (!dir) { const um = await resolverLinkMaps(url); return { url: u, paradas: um.lat ? [{ nome: um.nome || 'Ponto', lat: um.lat, lng: um.lng }] : [] }; }
  const segs = dir[1].split('/').map(x => decodeURIComponent(x.replace(/\+/g, ' ')).trim());
  const dados = decodeURIComponent((u.match(/\/data=([^?]*)/) || [])[1] || '');
  const pares = [...dados.matchAll(/!1d(-?\d+\.\d+)!2d(-?\d+\.\d+)/g)].map(m => ({ lng: +m[1], lat: +m[2] }));
  const paradas: any[] = []; let k = 0;
  for (const sg of segs) {
    if (!sg) continue;
    const c = sg.match(/^(-?\d+\.\d+),\s*(-?\d+\.\d+)$/);
    if (c) { paradas.push({ nome: null, lat: +c[1], lng: +c[2] }); continue; }
    const p = pares[k++]; paradas.push({ nome: sg.split(',')[0].trim(), endereco: sg, ...(p || {}) });
  }
  // parada só com nome (link digitado, sem coordenadas): procura no mapa aberto (OpenStreetMap)
  for (const p of paradas) { if (p.lat != null || !p.endereco) continue;
    try { const q = /,/.test(p.endereco) ? p.endereco : p.endereco + ', RS';
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(q)}`, { headers: { 'User-Agent': 'JaegerComercial/1.0 (app interno)', 'Accept-Language': 'pt-BR' } });
      const j = await r.json(); if (j?.[0]) { p.lat = +j[0].lat; p.lng = +j[0].lon; p.aprox = true; }
      await new Promise(res => setTimeout(res, 1100)); } catch (_) { /* segue sem coordenada */ } }
  return { url: u, paradas };
}
// cria o login de uma pessoa nova do time (só administrador)
async function convidar(email: string, nome: string, papel: string, senha: string) {
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('E-mail inválido');
  if (!nome) throw new Error('Informe o nome');
  if (!senha || senha.length < 6) throw new Error('A senha precisa ter pelo menos 6 caracteres');
  const { data, error } = await db.auth.admin.createUser({ email, password: senha, email_confirm: true });
  if (error) throw new Error(/registered|exists/i.test(error.message) ? 'Já existe um login com esse e-mail' : error.message);
  const { error: e2 } = await db.from('perfis').insert({ id: data.user!.id, nome, papel: papel === 'admin' ? 'admin' : 'comercial' });
  if (e2) throw new Error(e2.message);
  return { ok: true, id: data.user!.id };
}
async function resolverLinkMaps(url: string) {
  if (!/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs|maps\.google\.|www\.google\.[a-z.]+\/maps)/i.test(url)) throw new Error('Esse não é um link do Google Maps');
  const ua = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Mobile Safari/537.36', 'Accept-Language': 'pt-BR' };
  let u = url, corpo = '';
  for (let i = 0; i < 8; i++) { const r = await fetch(u, { redirect: 'manual', headers: ua }); const loc = r.headers.get('location');
    if (loc && r.status >= 300 && r.status < 400) { u = new URL(loc, u).toString(); const cont = u.match(/[?&]continue=([^&]+)/); if (/consent\.google/.test(u) && cont) u = decodeURIComponent(cont[1]); continue; }
    corpo = await r.text().catch(() => ''); break; }
  const de = (s: string) => s.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || s.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || s.match(/[?&](?:q|query|ll|center)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i);
  let m = de(u) || de(decodeURIComponent(u)); if (!m && corpo) m = corpo.match(/center=(-?\d+\.\d+)%2C(-?\d+\.\d+)/) || corpo.match(/\[null,null,(-?\d+\.\d{4,}),(-?\d+\.\d{4,})\]/) || de(corpo);
  const nm = decodeURIComponent((u.match(/\/place\/([^\/@?]+)/) || [])[1] || '').replace(/\+/g, ' ');
  // endereço do lugar, quando a página traz no padrão do Google ("R. X, 123 - Bairro, Cidade - UF, 00000-000")
  const em = (corpo || '').replace(/\\u0026/g, '&').match(/([A-ZÀ-Ú][^"\\<>\[\]]{2,80}?,\s*\d+[^"\\<>\[\]]{0,80}?-\s*[A-Z]{2},\s*\d{5}-\d{3})/);
  return { url: u, ...(m ? { lat: +m[1], lng: +m[2] } : {}), nome: nm || null, endereco: em ? em[1] : null };
}

// NFC-e (cupom de supermercado): lê a consulta pública da Sefaz pelo link do QR code (portal SVRS, usado pelo RS) e devolve os itens
async function consultarNfce(url: string) {
  const m = url.match(/[?&]p=([^&\s]+)/); if (!m) throw new Error('Esse link não é o QR code de uma NFC-e');
  const p = decodeURIComponent(m[1]), chave = p.split('|')[0].replace(/\D/g, '');
  const ua = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', Accept: 'text/html' };
  const tenta = [`https://dfe-portal.svrs.rs.gov.br/Dfe/QrCodeNFce?p=${encodeURIComponent(p)}`, url.startsWith('http') ? url : 'https://' + url];
  let html = '';
  for (const x of tenta) { try { const r = await fetch(x, { headers: ua }); const t = await r.text(); if (/txtTit|tabResult/i.test(t)) { html = t; break; }
      const ifr = t.match(/<iframe[^>]+src=["']([^"']+)["']/i); if (ifr) { const r2 = await fetch(new URL(ifr[1].replace(/&amp;/g, '&'), x).toString(), { headers: ua }); const t2 = await r2.text(); if (/txtTit|tabResult/i.test(t2)) { html = t2; break; } } } catch (_) { /* tenta o próximo */ } }
  if (!html) throw new Error('A Sefaz não devolveu a nota agora. Tente de novo em alguns minutos ou use o XML.');
  const txt = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();
  const num = (s: string) => Number(String(s).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.')) || 0;
  const pega = (re: RegExp) => (html.match(re) || [])[1] || '';
  const itens: any[] = []; const blocos = html.split(/<tr[^>]*id=["']Item/i).slice(1);
  for (const b0 of blocos) { const b = b0.split(/<\/tr>/i)[0], g = (cls: string) => txt((b.match(new RegExp(`class=["']${cls}["'][^>]*>([\\s\\S]*?)<\\/span>`, 'i')) || [])[1] || '');
    itens.push({ descricao: g('txtTit2?'), codigo: g('RCod').replace(/[^\dA-Za-z]/g, '').replace(/^C[oó]digo/i, ''), qtd: num(g('Rqtd').replace(/Qtde\.?:?/i, '')), un: g('RUN').replace(/UN:?/i, '').trim(), vUnit: num(g('RvlUnit').replace(/Vl\.?\s*Unit\.?:?/i, '')), vTotal: num(g('valor')) }); }
  const emit = txt(pega(/id=["']u20["'][^>]*>([\s\S]*?)<\/div>/i)) || txt(pega(/class=["']txtTopo["'][^>]*>([\s\S]*?)<\/div>/i));
  const cnpj = pega(/CNPJ:\s*([\d./-]{14,18})/i).replace(/\D/g, '') || chave.slice(6, 20);
  const total = num(txt(pega(/Valor a pagar R\$:?\s*<\/label>\s*<span[^>]*>([\s\S]*?)<\/span>/i))) || num(txt(pega(/Valor total R\$:?\s*<\/label>\s*<span[^>]*>([\s\S]*?)<\/span>/i)));
  const desconto = num(txt(pega(/Descontos R\$:?\s*<\/label>\s*<span[^>]*>([\s\S]*?)<\/span>/i)));
  const dt = pega(/Emiss[ãa]o:?\s*<\/strong>\s*([\d/]{10})/i) || pega(/(\d{2}\/\d{2}\/\d{4})\s+\d{2}:\d{2}/);
  const numero = pega(/N[úu]mero:?\s*<\/strong>\s*(\d+)/i) || String(Number(chave.slice(25, 34)) || '');
  if (!itens.length) return { erro: 'Não achei os itens na página da Sefaz', trecho: txt(html).slice(0, 600) };
  return { fonte: 'nfce', chave, emitente: { nome: emit, cnpj }, numero, data: dt ? dt.split('/').reverse().join('-') : null, itens, desconto, total };
}

// frete por nossa conta: vira conta a pagar da transportadora (regras.frete_cfg); a ligação pedido → conta fica em regras.frete_contas
async function contaFrete(pedidoId: string, token?: string) {
  const { data: ped } = await db.from('pedidos').select('id, numero, bling_pedido_id, bling_id, frete, frete_cobrado, criado_em, pdvs(nome)').eq('id', pedidoId).maybeSingle();
  if (!ped) throw new Error('Pedido não encontrado');
  const frete = Math.round((Number(ped.frete) || 0) * 100) / 100, nosso = frete > 0 && ped.frete_cobrado === false;
  const { data: rc } = await db.from('regras').select('valor').eq('chave', 'frete_cfg').maybeSingle(), cfg: any = rc?.valor ?? {};
  const { data: rm } = await db.from('regras').select('valor').eq('chave', 'frete_contas').maybeSingle(), mapa: Record<string, any> = rm?.valor ?? {}, ja = mapa[pedidoId];
  if (!nosso && !ja) return { nada: true };
  const num = ped.bling_pedido_id || ped.numero, nomeCli = (ped as any).pdvs?.nome || '';
  if (ja && !nosso) return { aviso: `O frete saiu do pedido ${num}, mas a conta a pagar do frete (R$ ${Number(ja.valor).toFixed(2).replace('.', ',')}) continua no Bling: exclua em Contas a pagar se não for pagar.` };
  if (!cfg.contato_id) return { aviso: 'Frete por nossa conta: escolha a transportadora em Regras e metas → Frete por nossa conta, para o app lançar a conta a pagar.' };
  token = token || await tokenValido();
  const salvar = async (v: any) => { mapa[pedidoId] = v; await db.from('regras').upsert({ chave: 'frete_contas', valor: mapa }, { onConflict: 'chave' }); };
  if (ja) {
    if (Math.abs(Number(ja.valor) - frete) < 0.01) return { ja: true, conta: ja.conta };
    const c: any = (await chamar(`/contas/pagar/${ja.conta}`, token))?.data ?? {};
    if (Number(c.situacao) !== 1) return { aviso: `O frete do pedido ${num} mudou para R$ ${frete.toFixed(2).replace('.', ',')}, mas a conta a pagar já foi paga: ajuste no Bling.` };
    const corpo: Record<string, any> = { vencimento: c.vencimento, valor: frete, ...(c.contato?.id ? { contato: { id: c.contato.id } } : {}), dataEmissao: c.dataEmissao, competencia: c.competencia, historico: c.historico || '', numeroDocumento: c.numeroDocumento || '', ...(c.portador?.id ? { portador: { id: c.portador.id } } : {}), ...(c.categoria?.id ? { categoria: { id: c.categoria.id } } : {}) };
    Object.keys(corpo).forEach(k => corpo[k] === undefined && delete corpo[k]);
    const r = await enviarBling('PUT', `/contas/pagar/${ja.conta}`, corpo, token); if (!r.ok) return { aviso: `Não consegui atualizar a conta do frete: ${r.status} ${r.txt.slice(0, 200)}` };
    await salvar({ ...ja, valor: frete }); return { atualizada: true, conta: ja.conta };
  }
  const hoje = hojeBR(), dPed = new Date(new Date(ped.criado_em).getTime() - 3 * 3600e3).toISOString().slice(0, 10), venc = new Date(new Date(dPed + 'T12:00Z').getTime() + (Number(cfg.dias) || 0) * 864e5).toISOString().slice(0, 10);
  const corpo = { contato: { id: Number(cfg.contato_id) }, valor: frete, vencimento: venc < hoje && !cfg.dias ? hoje : venc, competencia: dPed, dataEmissao: dPed, numeroDocumento: `FRETE ${num}`, historico: `Frete do pedido ${num}${nomeCli ? ' · ' + nomeCli : ''} (entrega por nossa conta)`,
    ...(cfg.categoria_id ? { categoria: { id: Number(cfg.categoria_id) } } : {}), ...(cfg.portador_id ? { portador: { id: Number(cfg.portador_id) } } : {}) };
  const r = await enviarBling('POST', '/contas/pagar', corpo, token);
  if (!r.ok) return { aviso: `O Bling não criou a conta a pagar do frete: ${r.status} ${r.txt.slice(0, 200)}` };
  let id: any = null; try { id = JSON.parse(r.txt)?.data?.id ?? null; } catch { /* */ }
  await salvar({ conta: id, valor: frete, em: new Date().toISOString() }); return { criada: true, conta: id, valor: frete };
}

// pedido editado: as contas a receber que o Bling já lançou não mudam sozinhas → atualiza forma, vencimento e valor das que estão em aberto
async function ajustarContasPedido(bid: any, criado: string, parcelas: any[], token: string) {
  if (!parcelas?.length) return { atualizadas: 0 };
  const pv: any = (await chamar(`/pedidos/vendas/${bid}`, token))?.data ?? {}, nfId = pv.notaFiscal?.id ? String(pv.notaFiscal.id) : '';
  const contas = await contasDoPedido(String(bid), token, criado, nfId);
  if (!contas.length) return { atualizadas: 0 }; // ainda não lançou contas: quando lançar, já sai com a forma nova
  const abertas = contas.filter((c: any) => Number(c.situacao) === 1 && (c.saldo == null || Math.abs(Number(c.saldo) - Number(c.valor)) < 0.01));
  if (abertas.length !== contas.length) return { atualizadas: 0, aviso: 'Uma conta a receber deste pedido já foi recebida (total ou parcial): ajuste a forma de pagamento direto no Bling.' };
  if (contas.length !== parcelas.length) return { atualizadas: 0, aviso: `No Bling há ${contas.length} conta(s) a receber deste pedido e agora ele tem ${parcelas.length} parcela(s): ajuste as contas a receber no Bling (ou exclua e lance de novo).` };
  const cs = [...contas].sort((a: any, b: any) => String(a.vencimento).localeCompare(String(b.vencimento)) || Number(a.id) - Number(b.id)), ps = [...parcelas].sort((a, b) => String(a.dataVencimento).localeCompare(String(b.dataVencimento)));
  let n = 0; const erros: string[] = [];
  for (let i = 0; i < cs.length; i++) {
    const c: any = (await chamar(`/contas/receber/${cs[i].id}`, token))?.data ?? {}, p = ps[i];
    if (Number(c.formaPagamento?.id) === Number(p.formaPagamento?.id) && c.vencimento === p.dataVencimento && Math.abs(Number(c.valor) - Number(p.valor)) < 0.01) continue;
    const corpo: Record<string, any> = { vencimento: p.dataVencimento, valor: p.valor, formaPagamento: { id: p.formaPagamento.id }, ...(c.contato?.id ? { contato: { id: c.contato.id } } : {}),
      dataEmissao: c.dataEmissao, competencia: c.competencia, historico: c.historico || '', numeroDocumento: c.numeroDocumento || '', ...(c.portador?.id ? { portador: { id: c.portador.id } } : {}), ...(c.categoria?.id ? { categoria: { id: c.categoria.id } } : {}) };
    Object.keys(corpo).forEach(k => corpo[k] === undefined && delete corpo[k]);
    const r = await enviarBling('PUT', `/contas/receber/${c.id}`, corpo, token); if (r.ok) n++; else erros.push(`${r.status}: ${r.txt.slice(0, 200)}`);
  }
  return { atualizadas: n, ...(erros.length ? { aviso: 'O Bling não aceitou mudar a conta a receber: ' + erros[0] } : {}) };
}

// atualiza no Bling o contato dos negócios em que esta pessoa é o contato principal:
// nome no app → "Pessoa de contato" no Bling · cargo no app → "Informações do contato"
async function atualizarContatoBling(contatoId: string) {
  const { data: c } = await db.from('contatos').select('id, nome, cargo').eq('id', contatoId).maybeSingle();
  if (!c) throw new Error('Contato não encontrado');
  const { data: pdvs } = await db.from('pdvs').select('nome, bling_contato_id').eq('contato_id', contatoId).not('bling_contato_id', 'is', null);
  if (!pdvs?.length) return { ok: true, atualizados: 0 };
  const token = await tokenValido(), feitos: string[] = [], erros: string[] = [];
  for (const p of pdvs) {
    try {
      const atual = (await chamar(`/contatos/${p.bling_contato_id}`, token))?.data;
      if (!atual) throw new Error('não achei o contato no Bling');
      const corpo: Record<string, any> = { ...atual }; delete corpo.id;
      // campos que o Bling devolve vazios mas recusa de volta
      if (!corpo.dadosAdicionais?.dataNascimento || /^0000/.test(corpo.dadosAdicionais.dataNascimento)) delete corpo.dadosAdicionais;
      if (corpo.financeiro?.categoria && !corpo.financeiro.categoria.id) delete corpo.financeiro.categoria;
      if (corpo.pais && !corpo.pais.nome) delete corpo.pais;
      if (!corpo.orgaoPublico) delete corpo.orgaoPublico;
      const pessoas = Array.isArray(atual.pessoasContato) ? atual.pessoasContato : [];
      corpo.pessoasContato = [{ ...(pessoas[0]?.id ? { id: pessoas[0].id } : {}), descricao: c.nome }, ...pessoas.slice(1)];
      if (c.cargo) corpo.informacoesContato = c.cargo;
      const r = await fetchB(`${API}/contatos/${p.bling_contato_id}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'enable-jwt': '1' }, body: JSON.stringify(corpo) });
      if (!r.ok) { const res = await r.json().catch(() => ({})); throw new Error(`(${r.status}) ${JSON.stringify(res?.error ?? res).slice(0, 300)}`); }
      feitos.push(p.nome); await esperar(350);
    } catch (e) { erros.push(`${p.nome}: ${(e as Error).message}`); }
  }
  return { ok: !erros.length, atualizados: feitos.length, feitos, erros };
}

// exclui no Bling o pedido de venda gerado pelo app (usado ao reabrir uma reposição para corrigir)
// estoque do pedido de venda no Bling: baixa no depósito de venda. Só pedidos criados a partir de 01/12/2026 17:30 (combinado: daqui pra frente).
const ESTOQUE_DESDE = '2026-12-01T20:30:00Z';
async function lerPF() { const { data } = await db.from('regras').select('valor').eq('chave', 'estoque_pedidos').maybeSingle(); return (data?.valor ?? {}) as Record<string, any>; }
async function gravarPF(pid: string, patch: any) { const pf = await lerPF(); pf[pid] = { ...(pf[pid] || {}), ...patch }; await db.from('regras').upsert({ chave: 'estoque_pedidos', valor: pf }); }
async function depositoVenda(token: string) {
  const { data } = await db.from('regras').select('valor').eq('chave', 'bling_deposito_venda').maybeSingle(); if (data?.valor?.id) return Number(data.valor.id);
  try { const ds: any[] = (await chamar('/depositos?limite=100', token))?.data ?? []; const d = ds.find((x: any) => /venda/i.test(x.descricao)) ?? null; if (d) { await db.from('regras').upsert({ chave: 'bling_deposito_venda', valor: { id: d.id, nome: d.descricao } }); return Number(d.id); } } catch { /* sem escopo de depósitos: usa o padrão */ }
  return null;
}
async function estoquePedido(pedidoId: string, modo: string) {
  const { data: ped } = await db.from('pedidos').select('id, bling_id, criado_em').eq('id', pedidoId).maybeSingle();
  if (!ped?.bling_id) return { ok: false, motivo: 'sem pedido no Bling' };
  const pf = await lerPF(), feito = pf[pedidoId]?.estoque, token = await tokenValido();
  const estornar = async () => { const r = await enviarBling('POST', `/pedidos/vendas/${ped.bling_id}/estornar-estoque`, {}, token); if (!r.ok && !/n[aã]o.*lan[cç]ad|j[aá].*estorn/i.test(r.txt)) throw new Error(`O Bling não estornou o estoque (${r.status}): ${r.txt}`); };
  const lancar = async () => { const dep = await depositoVenda(token); const r = await enviarBling('POST', dep ? `/pedidos/vendas/${ped.bling_id}/lancar-estoque/${dep}` : `/pedidos/vendas/${ped.bling_id}/lancar-estoque`, {}, token);
    if (!r.ok && !/j[aá].*lan[cç]ad/i.test(r.txt)) throw new Error(`O Bling não baixou o estoque (${r.status}): ${r.txt}`); await gravarPF(pedidoId, { estoque: { dep, em: new Date().toISOString() }, estoque_erro: null }); return dep; };
  try {
    if (modo === 'estornar') { if (feito) { await estornar(); await gravarPF(pedidoId, { estoque: null }); } return { ok: true, estornado: !!feito }; }
    if (modo === 'relancar') { if (!feito) return { ok: true, nada: true }; await estornar(); return { ok: true, deposito: await lancar(), relancado: true }; }
    if (feito) return { ok: true, ja_lancado: true };
    if (String(ped.criado_em) < ESTOQUE_DESDE) return { ok: true, antigo: true };
    return { ok: true, deposito: await lancar() };
  } catch (e) { await gravarPF(pedidoId, { estoque_erro: (e as Error).message.slice(0, 400) }); throw e; }
}
async function excluirPedido(pedidoId: string) {
  try { await estoquePedido(pedidoId, 'estornar'); } catch { /* segue com a exclusão */ }
  const { data: ped } = await db.from('pedidos').select('id, bling_id').eq('id', pedidoId).maybeSingle();
  if (!ped?.bling_id) return { ok: true, sem_bling: true };
  const token = await tokenValido();
  const r = await fetchB(`${API}/pedidos/vendas/${ped.bling_id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'enable-jwt': '1' } });
  let r2 = r; if (!r.ok && r.status !== 404) { // pedido Atendido/faturado: volta para Em aberto e tenta de novo
    await enviarBling('PATCH', `/pedidos/vendas/${ped.bling_id}/situacoes/6`, {}, token).catch(() => null);
    r2 = await fetchB(`${API}/pedidos/vendas/${ped.bling_id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'enable-jwt': '1' } }); }
  if (!r2.ok && r2.status !== 404) { const res = await r2.json().catch(() => ({})); throw new Error(`O Bling não excluiu o pedido (${r2.status}): ${JSON.stringify(res?.error ?? res).slice(0, 400)}`); }
  await db.from('pedidos').update({ bling_id: null, bling_pedido_id: null, bling_status: 'pendente', bling_situacao: null }).eq('id', pedidoId);
  return { ok: true, excluido: ped.bling_id };
}

// itens dos pedidos do Bling que ainda não têm itens no app (de 25 em 25)
async function puxarItens() {
  const token = await tokenValido();
  const { data: peds, error } = await db.from('pedidos').select('id, bling_id, bling_itens(ordem)').not('bling_id', 'is', null).order('criado_em', { ascending: false }).limit(2000);
  if (error) throw error;
  const falta = (peds ?? []).filter((p: any) => !(p.bling_itens ?? []).length);
  const lote = falta.slice(0, 25), lista: unknown[] = []; let erros = 0;
  for (const p of lote) {
    try { const d = (await chamar(`/pedidos/vendas/${p.bling_id}`, token))?.data ?? {};
      lista.push({ pedido_id: p.id, itens: (d.itens ?? []).map((i: any) => ({ codigo: i.codigo, descricao: i.descricao, quantidade: i.quantidade, valor: i.valor, desconto: i.desconto ?? 0 })) });
    } catch { erros++; }
  }
  if (lista.length) { const { error: e2 } = await db.rpc('bling_gravar_itens', { lista }); if (e2) throw e2; }
  return { feitos: lista.length, erros, faltam: Math.max(0, falta.length - lote.length), fim: falta.length <= lote.length };
}

// ---------- lembretes de tarefa por notificação push (SQL 039) ----------
// as chaves VAPID nascem aqui na primeira vez e ficam na tabela config_privada (sem acesso pelo app)
async function chavesVapid() {
  const { data } = await db.from('config_privada').select('chave, valor').in('chave', ['vapid_publica', 'vapid_privada']);
  const m = Object.fromEntries((data || []).map((x: any) => [x.chave, x.valor]));
  if (m.vapid_publica && m.vapid_privada) return { publica: m.vapid_publica, privada: m.vapid_privada };
  const k = webpush.generateVAPIDKeys();
  await db.from('config_privada').upsert([{ chave: 'vapid_publica', valor: k.publicKey }, { chave: 'vapid_privada', valor: k.privateKey }]);
  return { publica: k.publicKey, privada: k.privateKey };
}
async function enviarLembretes(token: string) {
  const { data: cfg } = await db.from('config_privada').select('valor').eq('chave', 'cron_token').maybeSingle();
  if (!cfg?.valor || token !== cfg.valor) return { erro: 'token inválido' };
  const v = await chavesVapid(); webpush.setVapidDetails('mailto:contato@jaegersdoces.com.br', v.publica, v.privada);
  const agora = Date.now(), dia = (t: number) => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
  const { data: ts } = await db.from('tarefas').select('id, dono, titulo, data, hora, pdv_id, pdvs(nome)').eq('concluida', false).is('lembrete_enviado', null).not('hora', 'is', null).in('data', [dia(agora), dia(agora + 864e5)]);
  let enviados = 0;
  for (const t of (ts || []) as any[]) {
    const ini = new Date(`${t.data}T${String(t.hora).slice(0, 5)}:00-03:00`).getTime(), falta = ini - agora;
    if (falta > 5.5 * 60000 || falta < -3 * 60000) continue;
    const { data: subs } = await db.from('push_subs').select('endpoint, dados').eq('dono', t.dono);
    const min = Math.max(0, Math.round(falta / 60000)), hr = String(t.hora).slice(0, 5);
    const corpo = JSON.stringify({ titulo: '⏰ ' + t.titulo, texto: `${min ? 'Em ' + min + ' min' : 'Agora'} · ${hr}${t.pdvs?.nome ? ' · ' + t.pdvs.nome : ''}`, tag: 'tarefa-' + t.id });
    for (const sb of (subs || []) as any[]) {
      try { await webpush.sendNotification(sb.dados, corpo, { TTL: 600 }); enviados++; }
      catch (e: any) { if ([404, 410].includes(e?.statusCode)) await db.from('push_subs').delete().eq('endpoint', sb.endpoint); }
    }
    await db.from('tarefas').update({ lembrete_enviado: new Date().toISOString() }).eq('id', t.id);
  }
  return { ok: true, enviados };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = new URL(req.url);

  // volta do Bling depois que você autoriza
  if (req.method === 'GET') {
    const app = env('APP_URL') || 'https://jaeger-comercial-app.vercel.app';
    const code = url.searchParams.get('code'), state = url.searchParams.get('state');
    try {
      if (!code || !state) throw new Error('retorno sem código');
      const { data: st } = await db.from('bling_estados').delete().eq('state', state).select().maybeSingle();
      if (!st || Date.now() - new Date(st.criado_em).getTime() > 15 * 60000) throw new Error('autorização expirada, tente de novo');
      await pedirToken({ grant_type: 'authorization_code', code });
      await db.from('bling_conexao').update({ conectado_em: new Date().toISOString() }).eq('id', 1);
      return Response.redirect(`${app}/#bling=ok`, 302);
    } catch (e) {
      return Response.redirect(`${app}/#bling=erro&msg=${encodeURIComponent(String((e as Error).message).slice(0, 200))}`, 302);
    }
  }

  // cron do banco (a cada minuto): lembretes de tarefa
  if (req.method === 'POST') { const c0 = await req.clone().json().catch(() => ({})); if (c0?.acao === 'lembretes') { try { return json(await enviarLembretes(String(c0.token || ''))); } catch (e) { return json({ erro: String((e as Error).message) }, 500); } } }

  // ações do app: só para quem está logado
  const jwt = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
  const { data: u } = await db.auth.getUser(jwt);
  if (!u?.user) return json({ erro: 'não autorizado' }, 401);
  // acessos (SQL 038): desativado não usa; representante não mexe no financeiro, nos cadastros do Bling nem na conexão
  const { data: perf } = await db.from('perfis').select('*').eq('id', u.user.id).maybeSingle();
  if (perf && perf.ativo === false) return json({ erro: 'Seu acesso está desativado' }, 403);
  const { count: nAdm } = await db.from('perfis').select('id', { count: 'exact', head: true }).eq('papel', 'admin');
  const ehAdmin = perf?.papel === 'admin' || (!nAdm && /^(gustavo|mois)/i.test(String(perf?.nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
  const corpoReq = await req.json().catch(() => ({}));
  if (!ehAdmin) {
    const SO_ADMIN = ['sondar_boleto', 'sondar_boleto2', 'cancelar_boleto', 'conectar', 'sincronizar', 'criar_depositos', 'contas_detalhes', 'editar_produtos', 'criar_produtos', 'caixa_categoria', 'caixas_categorias', 'fin_escrever', 'atualizar_custos', 'atualizar_precos', 'contatos', 'itens', 'convidar'];
    const cam = String(corpoReq?.caminho || '');
    const finProibido = ['ler', 'fin_listar'].includes(corpoReq?.acao) && /^\/(contas\/|caixas|borderos|pedidos\/compras|notas-fiscais-entrada|nfe\/entrada)/.test(cam);
    if (SO_ADMIN.includes(corpoReq?.acao) || finProibido) return json({ erro: 'Seu acesso não inclui essa parte' }, 403);
  }
  const { acao, inicio, caminho, pedido_id, pdv_id, portador_id, cnpj, contato_id, metodo, corpo, paginas, itens, nfe_id, numero, serie, url: linkNfce, email, nome, papel, senha } = corpoReq;
  try {
    if (acao === 'status') {
      const { data } = await db.from('bling_conexao').select('conectado_em, ultima_sync, ultimo_resultado, ultimo_erro, refresh_token').eq('id', 1).maybeSingle();
      return json({ conectado: !!data?.refresh_token, conectado_em: data?.conectado_em, ultima_sync: data?.ultima_sync, ultimo_resultado: data?.ultimo_resultado, ultimo_erro: data?.ultimo_erro, configurado: !!(env('BLING_CLIENT_ID') && env('BLING_CLIENT_SECRET')) });
    }
    if (acao === 'conectar') {
      if (!env('BLING_CLIENT_ID') || !env('BLING_CLIENT_SECRET')) return json({ erro: 'Falta cadastrar BLING_CLIENT_ID e BLING_CLIENT_SECRET nos segredos do Supabase' }, 400);
      const state = crypto.randomUUID();
      await db.from('bling_estados').delete().lt('criado_em', new Date(Date.now() - 3600000).toISOString());
      await db.from('bling_estados').insert({ state });
      const q = new URLSearchParams({ response_type: 'code', client_id: env('BLING_CLIENT_ID'), state, redirect_uri: redirectUri() });
      return json({ url: `${BLING}/oauth/authorize?${q}` });
    }
    if (acao === 'sincronizar') return json(await sincronizar());
    if (acao === 'contatos') return json(await puxarContatos(Number(inicio) || 0));
    if (acao === 'estoque_pedido') return json(await estoquePedido(String(pedido_id || ''), String(metodo || 'lancar')));
    if (acao === 'criar_depositos') return json(await criarDepositos(itens));
    // teste sem efeito: procura uma rota de cancelamento de boleto mandando pedidos para contas que não existem (id 1)
    // variações do corpo para POST /contas/receber/boletos/cancelar, só com ids que não existem (nenhum número acima de 1000)
    if (acao === 'sondar_boleto2') { const token = await tokenValido(), corpos: any[] = Array.isArray(itens) ? itens.slice(0, 20) : [];
      if (corpos.some(b => (JSON.stringify(b).match(/\d+/g) || []).some(n => Number(n) > 1000))) return json({ erro: 'só ids de teste (até 1000)' }, 400);
      // cada item: { q: 'idsContas[]=1', b: {...} } (query e corpo) ou só o corpo
      const out: any[] = []; for (const it of corpos) { const q = typeof it?.q === 'string' ? it.q : '', b = it && 'b' in it ? it.b : it, m = it?.m || 'POST';
        const r = await fetchB(`${API}/contas/receber/boletos/cancelar${q ? '?' + q : ''}`, { method: m, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'enable-jwt': '1' }, ...(b === undefined || b === null ? {} : { body: JSON.stringify(b) }) }); out.push({ q, b, m, status: r.status, txt: (await r.text()).slice(0, 600) }); await new Promise(r => setTimeout(r, 400)); }
      return json(out); }
    // cancela o boleto de UMA conta a receber, só se o recebimento já foi lançado em outra conta pelo app (fin_subst) e a conta ainda está em aberto
    if (acao === 'cancelar_boleto') { const token = await tokenValido(), id = String(contato_id || ''); if (!/^\d+$/.test(id)) return json({ erro: 'conta inválida' }, 400);
      const { data: rs } = await db.from('regras').select('valor').eq('chave', 'fin_subst').maybeSingle(); if (!rs?.valor?.[id]?.nova) return json({ erro: 'Lance antes o recebimento por outra forma (o app só cancela o boleto depois disso)' }, 400);
      const c: any = ((await chamar(`/contas/receber/${id}`, token)) as any)?.data; if (!c) return json({ erro: 'conta não encontrada' }, 404); if (Number(c.situacao) === 5) return json({ ok: true, ja: true });
      if (![1, 3].includes(Number(c.situacao))) return json({ erro: 'a conta não está em aberto (situação ' + c.situacao + ')' }, 400);
      const fq = String(corpoReq?.q || '').replace(/\{id\}/g, id), fb = corpoReq?.b === undefined ? undefined : JSON.parse(JSON.stringify(corpoReq.b).replace(/"\{id\}"/g, id).replace(/\{id\}/g, id));
      const r = await fetchB(`${API}/contas/receber/boletos/cancelar${fq ? '?' + fq : ''}`, { method: corpoReq?.m || 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'enable-jwt': '1' }, ...(fb === undefined ? {} : { body: JSON.stringify(fb) }) });
      const txt = await r.text(); const dep: any = ((await chamar(`/contas/receber/${id}`, token).catch(() => null)) as any)?.data; return json({ ok: r.ok, status: r.status, txt: txt.slice(0, 600), situacao: dep?.situacao ?? null }); }
    if (acao === 'sondar_boleto') { const token = await tokenValido(), tenta: [string, string, unknown][] = [
        ['GET', '/contas/receber/1', undefined], ['GET', '/rota-que-nao-existe/1', undefined],
        ['POST', '/contas/receber/1/cancelar', {}], ['PATCH', '/contas/receber/1/cancelar', {}], ['PUT', '/contas/receber/1/cancelar', {}],
        ['PATCH', '/contas/receber/1/situacoes/5', {}], ['POST', '/contas/receber/1/boletos/cancelar', {}], ['POST', '/contas/receber/1/boleto/cancelar', {}],
        ['DELETE', '/contas/receber/1/boleto', undefined], ['POST', '/contas/receber/boletos/cancelar', { idsContas: [1], motivo: 'teste' }],
        ['POST', '/contas/receber/cancelar', { idsContas: [1] }], ['POST', '/boletos/1/cancelar', {}], ['POST', '/contas/receber/1/estornar', {}] ];
      const out: any[] = []; for (const [m, c, b] of tenta) { try { const r = await fetchB(`${API}${c}`, { method: m, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'enable-jwt': '1' }, ...(b === undefined ? {} : { body: JSON.stringify(b) }) }); out.push({ m, c, status: r.status, txt: (await r.text()).slice(0, 300) }); } catch (e) { out.push({ m, c, erro: (e as Error).message }); } await new Promise(r => setTimeout(r, 400)); }
      return json(out); }
    if (acao === 'contas_detalhes') return json(await contasDetalhes(String(caminho || 'pagar'), itens));
    if (acao === 'lancar_estoque') return json(await lancarEstoque(itens));
    if (acao === 'editar_produtos') return json(await editarProdutos(itens));
    if (acao === 'criar_produtos') return json(await criarProdutos(itens));
    if (acao === 'caixa_categoria') return json(await caixaCategoria(String(caminho || ''), Number(numero) || 0));
    if (acao === 'caixas_categorias') return json(await caixasCategorias(itens));
    if (acao === 'ler') return json(await ler(String(caminho || '')));
    if (acao === 'fin_listar') return json(await listarTudo(String(caminho || ''), Math.min(50, Number(paginas) || 20)));
    if (acao === 'fin_escrever') return json(await escreverFin(String(metodo || ''), String(caminho || ''), corpo));
    if (acao === 'itens') return json(await puxarItens());
    if (acao === 'atualizar_custos') return json(await atualizarCustos(itens));
    if (acao === 'atualizar_precos') return json(await atualizarPrecos(itens));
    if (acao === 'contas_pedido') return json(await contasPedido(String(pedido_id || '')));
    if (acao === 'atender_recebidos') return json(await atenderRecebidos());
    if (acao === 'baixar_pedido') return json(await baixarPedido(String(pedido_id || ''), portador_id ? Number(portador_id) : null, corpoReq?.data_baixa ? String(corpoReq.data_baixa) : null));
    if (acao === 'gerar_nfe') return json(await gerarNfe(String(pedido_id || ''), nfe_id ? String(nfe_id) : undefined, Number(numero) || undefined));
    if (acao === 'nfe_pdf') return json(await pdfNfe(String(nfe_id || '')));
    if (acao === 'nfe_proximo') return json(await proximoNumeroNfe(await tokenValido(), serie ?? undefined));
    if (acao === 'nfe') return json(await lerNfe(String(nfe_id || ''), await tokenValido()));
    if (acao === 'enviar_pedido') return json(await enviarPedido(String(pedido_id || '')));
    if (acao === 'conta_frete') return json(await contaFrete(String(pedido_id || '')));
    if (acao === 'nfce') return json(await consultarNfce(String(linkNfce || '')));
    if (acao === 'vapid_publica') return json({ publica: (await chavesVapid()).publica });
    if (acao === 'resolver_rota') return json(await resolverRota(String(linkNfce || '')));
    if (acao === 'convidar') return json(await convidar(String(email || '').trim().toLowerCase(), String(nome || '').trim(), String(papel || ''), String(senha || '')));
    if (acao === 'resolver_link') return json(await resolverLinkMaps(String(linkNfce || '')));
    if (acao === 'atualizar_pedido') return json(await enviarPedido(String(pedido_id || ''), true));
    if (acao === 'excluir_pedido') return json(await excluirPedido(String(pedido_id || '')));
    if (acao === 'consultar_cnpj') return json(await consultarCnpj(String(cnpj || '')));
    if (acao === 'sincronizar_cliente') return json(await sincronizarCliente(String(pdv_id || '')));
    if (acao === 'atualizar_contato') return json(await atualizarContatoBling(String(contato_id || '')));
    return json({ erro: 'ação desconhecida' }, 400);
  } catch (e) {
    const msg = String((e as Error).message ?? e);
    await db.from('bling_conexao').update({ ultimo_erro: msg.slice(0, 500) }).eq('id', 1);
    return json({ erro: msg }, 500);
  }
});
