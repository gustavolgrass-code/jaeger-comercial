// Jaeger's Comercial · app web
import * as db from './db.js';

/* =================== utilidades =================== */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString('pt-BR');
const brl = n => 'R$ ' + Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dstr = d => d ? new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '—';
const dec = n => Number(n || 0).toFixed(1).replace('.', ',');
const DIA = 864e5;
function toast(t) { const e = $('#toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(e._t); e._t = setTimeout(() => e.style.display = 'none', 4200); }
function erro(e) { console.error(e); const m = String(e.message || e); toast(/janela_periodo_check/.test(m) ? 'Para marcar mais de um período, rode o 029_periodos_multiplos.sql no Supabase' : /'(numero|uf|cep)' column|column pdvs\.(numero|uf|cep)|(numero|uf|cep)" of relation/.test(m) ? 'Para salvar número, UF e CEP separados, rode o 033_endereco_campos.sql no Supabase' : /consumidor_final/.test(m) ? 'Para usar consumidor final, rode o 030_consumidor_final.sql no Supabase' : 'Erro: ' + m); }
function modal(html, largo) { $('#modalBox').classList.toggle('largo', !!largo || /^<h3[^>]*>(Novo pedido de compra|Receber pedido de compra|Registrar perda|OP |Produção ·|Nova conta a)/.test(html.trim())); $('#modalBox').innerHTML = '<button class="modalX" type="button" aria-label="Fechar" onclick="fecharModal()">✕</button>' + html; $('#modal').classList.add('on'); }
function fecharModal() { $('#modal').classList.remove('on'); }
window.fecharModal = fecharModal;

/* =================== catálogos =================== */
const ETAPAS = [
  { k: 'mapeado', n: 'Mapeado', c: '#8C7E74' }, { k: 'visitado', n: 'Visitado', c: '#3F6FA8' },
  { k: 'negociacao', n: 'Em negociação', c: '#D08A3C' }, { k: 'perdido', n: 'Perdido', c: '#9A8F86' }, { k: 'consignado', n: 'Consignado', c: '#C9A46A' }, { k: 'avaliacao', n: 'Em avaliação', c: '#6B4FA0' },
  { k: 'revisao', n: 'Revisão comercial', c: '#A23B72' }, { k: 'ativo', n: 'Ativo', c: '#2F7D4E' },
  { k: 'risco', n: 'Em risco', c: '#B8402A' }, { k: 'inativo', n: 'Inativo', c: '#4A3A31' },
  { k: 'fechado', n: 'Estabelecimento fechado', c: '#6E6E6E' }];
const NO_MAPA = e => e.k !== 'fechado'; // estabelecimento fechado não aparece no mapa
const etapa = k => ETAPAS.find(e => e.k === k) || ETAPAS[0];
const CANAIS = ['Minimercado', 'Minimercado de autoatendimento', 'Padaria', 'Fruteira', 'Cantina', 'Conveniência', 'Cafeteria', 'Restaurante', 'Lancheria', 'Outro'];
const CONDICOES = ['À vista · dinheiro', 'À vista · Pix', 'A prazo · 7 dias', 'A prazo · 14 dias', 'A prazo · 28 dias', 'Consignado', 'Bonificação na abertura'];
const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const ROTA_ETAPAS = ['ativo', 'avaliacao', 'risco', 'revisao', 'consignado'];
// consumidor final: cliente que compra, mas não entra na reposição automática
const repoe = p => !!p && ROTA_ETAPAS.includes(p.etapa) && !p.consumidor_final;
const FORMAS = ['Boleto', 'Pix', 'Cartão', 'Dinheiro'];
// prazo padrão: só boleto tem prazo (7 dias, com atalho para 14); Pix, cartão e dinheiro vencem hoje
const prazoDe = f => f === 'Boleto' ? 7 : 0, vencPadrao = (f, dias) => isoDe(new Date(Date.now() + (dias ?? prazoDe(f)) * DIA));
const atalhoPrazo = cls => `<span class="przb ${cls}"><button type="button" class="mini" data-prz="7">7 dias</button><button type="button" class="mini" data-prz="14">14 dias</button></span>`;
// kits mais pedidos (pelos pedidos do Bling): código do produto no Bling → quantidade
// também são as caixas da carga do carro: 1 cx de brownie = 32, de cookie = 36, de palha = 45
const KITS = [{ n: 'Brownie 32', q: { B1: 8, B2: 8, B3: 8, B4: 8 } }, { n: 'Cookies 36', q: { C1: 9, C2: 9, C3: 9, C4: 9 } }, { n: 'Palha 45', q: { P1: 18, P2: 18, P3: 9 } }];
const prazoDias = c => { const m = /(\d+) dias/.exec(c || ''); return m ? +m[1] : 0; };

/* =================== estado =================== */
const S = { contatos: [], eu: null, base: null, pdvs: [], sellouts: {}, aba: null, sel: null, rotaReg: null, contando: null, abPdv: null, sugestoes: [], legOculta: true, etapasMapa: new Set(['consignado', 'avaliacao', 'ativo', 'risco', 'revisao', 'inativo']) }; // legenda do mapa começa minimizada
const regraAval = () => S.base.regras.avaliacao || { reposicoes: 13, meta_minima_sellout: 6 };
const cadPadrao = () => S.base.regras.cadencia_padrao || {};
// região de um ponto: caixa [lngMin, latMax, lngMax, latMin] ou centro do quadrante (o mais perto, até o raio)
const regiaoDe = (lng, lat) => {
  for (const r of S.base.regioes) { const b = r.limites; if (Array.isArray(b) && lng >= b[0] && lng < b[2] && lat <= b[1] && lat > b[3]) return r.codigo; }
  let best = null, bd = 1e9;
  S.base.regioes.forEach(r => { const c = r.limites?.centro; if (!c) return; const dk = Math.hypot((lat - c[1]) * 111.2, (lng - c[0]) * 96.3); if (dk <= (r.limites.raio || 8) && dk < bd) { bd = dk; best = r.codigo; } });
  return best;
};
const semAcento = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const CORES = ['#3F6FA8', '#2F7D4E', '#C27A2C', '#B8402A', '#6B4FA0', '#8A4E17', '#2C7F8C', '#9A3B6E', '#5E6B2E'];
// endereço no padrão do Google: "Av. Benjamin Constant, 76 - São João, Porto Alegre - RS, 90550-003"
const ABREV_RUA = [[/^avenida\s/i, 'Av. '], [/^rua\s/i, 'R. '], [/^travessa\s/i, 'Tv. '], [/^estrada\s/i, 'Estr. '], [/^rodovia\s/i, 'Rod. '], [/^alameda\s/i, 'Al. '], [/^praça\s/i, 'Pç. ']];
const abreviarRua = r => { let t = String(r || '').trim(); ABREV_RUA.forEach(([re, a]) => t = t.replace(re, a)); return t; };
const linhaEndereco = a => { const l1 = [a.rua, a.num].filter(Boolean).join(', '), l2 = [a.cidade, a.uf].filter(Boolean).join(' - ');
  return [[l1, a.bairro].filter(Boolean).join(' - '), [l2, a.cep].filter(Boolean).join(', ')].filter(Boolean).join(', '); };
// separa "Av. Benjamin Constant, 76" em rua e número (para quem foi cadastrado com tudo junto)
const separarRua = p => { if (p.numero) return { rua: String(p.endereco || '').replace(new RegExp(',\\s*' + String(p.numero).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$'), ''), num: p.numero };
  const m = String(p.endereco || '').match(/^(.*?),\s*(\d+[A-Za-z]?)\s*$/); return m ? { rua: m[1], num: m[2] } : { rua: p.endereco || '', num: '' }; };
// endereço completo de um ponto do mapa (rua, número, bairro, cidade, UF, CEP)
async function enderecoDoPonto(lat, lng) {
  try { const a = (await (await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=pt-BR&lat=${lat}&lon=${lng}`)).json()).address || {};
    const UFS = { 'Rio Grande do Sul': 'RS', 'Santa Catarina': 'SC', 'Paraná': 'PR', 'São Paulo': 'SP' }, uf = (a['ISO3166-2-lvl4'] || '').replace('BR-', '') || UFS[a.state] || '';
    return { rua: abreviarRua(a.road || ''), num: a.house_number || '', bairro: a.suburb || a.neighbourhood || a.quarter || a.city_district || '', cidade: a.city || a.town || a.village || a.municipality || '', uf, cep: a.postcode || '' };
  } catch { return null; } }
async function geoReverso(lat, lng) {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&accept-language=pt-BR&lat=${lat}&lon=${lng}`);
    const a = (await r.json()).address || {};
    const uf = String(a['ISO3166-2-lvl4'] || '').replace(/^BR-/, '') || '', cidade = a.city || a.town || a.village || a.municipality || '';
    let cep = String(a.postcode || '').replace(/\D/g, '');
    if (cep.length !== 8 && a.road && cidade) cep = await cepPorRua(uf || 'RS', cidade, a.road, a.house_number);
    return { cidade, bairro: a.suburb || a.neighbourhood || a.quarter || a.city_district || '', rua: [a.road, a.house_number].filter(Boolean).join(', '), uf, cep: cep.length === 8 ? cep.slice(0, 5) + '-' + cep.slice(5) : '' };
  } catch { return { cidade: '', bairro: '', rua: '', uf: '', cep: '' }; }
}
// CEP pelo endereço (ViaCEP, gratuito): rua longa tem vários CEPs por faixa de número ("de 901 a 1999", "lado par"); escolhe a faixa do número
async function cepPorRua(uf, cidade, rua, numero) {
  try { const limpa = x => String(x || '').replace(/[\/#?]/g, ' ').trim(); if (limpa(rua).length < 3) return '';
    const ls = await (await fetch(`https://viacep.com.br/ws/${encodeURIComponent(uf)}/${encodeURIComponent(limpa(cidade))}/${encodeURIComponent(limpa(rua))}/json/`)).json();
    if (!Array.isArray(ls) || !ls.length) return '';
    const n = parseInt(numero, 10), cabe = c => { const t = semAcento(String(c.complemento || '')).toLowerCase(); if (!t || !n) return 0;
      if (/lado par/.test(t) && n % 2) return -1; if (/lado impar/.test(t) && !(n % 2)) return -1;
      const ate = t.match(/ate (\d+)/), de = t.match(/de (\d+)/), fim = /ao fim/.test(t);
      if (de && n < +de[1]) return -1; if (ate && n > +ate[1]) return -1; if (de || ate || fim) return 2; return 0; };
    const alvo = semAcento(String(rua)).toLowerCase(), mesmas = ls.filter(c => semAcento(String(c.logradouro || '')).toLowerCase() === alvo), base = mesmas.length ? mesmas : ls;
    const best = base.map(c => ({ c, sc: cabe(c) })).filter(x => x.sc >= 0).sort((a, b) => b.sc - a.sc)[0]?.c || base[0];
    return String(best?.cep || '').replace(/\D/g, '');
  } catch { return ''; }
}
// completa CEP/UF do negócio que tem localização mas não tem CEP (cadastro pela localização, ponto mapeado…)
async function garantirCep(id) {
  const p = S.pdvs.find(x => x.id === id); if (!p || soDig(p.cep || '').length === 8) return p?.cep || '';
  let cep = '', uf = p.uf || '';
  const sp = separarRua(p); if (sp.rua && p.cidade) cep = await cepPorRua(uf || 'RS', p.cidade, sp.rua, sp.num);
  if (soDig(cep).length !== 8 && p.lat && p.lng) { const g = await geoReverso(p.lat, p.lng); cep = g.cep; uf = uf || g.uf; }
  cep = soDig(cep); if (cep.length !== 8) return '';
  const fmt = cep.slice(0, 5) + '-' + cep.slice(5); try { await db.atualizarPdv(id, { cep: fmt, ...(uf ? { uf } : {}) }); await atualizarUm(id); } catch (e) { return ''; } return fmt;
}
// região: as 6 zonas de POA e Canoas; fora delas, uma região por cidade (criada na hora)
async function garantirRegiao(lng, lat, cidade) {
  const z = regiaoDe(lng, lat); if (z) return z;
  if (!cidade) return null;
  const codigo = semAcento(cidade).toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 24);
  if (!S.base.regioes.some(g => g.codigo === codigo)) {
    const nova = { codigo, nome: cidade, cor: CORES[S.base.regioes.length % CORES.length], dia_rota: null, limites: null };
    await db.criarRegiao(nova); S.base.regioes.push(nova); S.base.regioes.sort((a, b) => a.codigo.localeCompare(b.codigo));
  }
  return codigo;
}
const regNome = c => (S.base.regioes.find(r => r.codigo === c) || {}).nome || 'sem região';
const atraso = p => p.proxima_reposicao ? Math.floor((Date.now() - new Date(p.proxima_reposicao)) / DIA) : null;
// entrega postergada até uma data (ex.: escola que só volta em março): guardado em regras.adiados = { pdvId: 'AAAA-MM-DD' }
const adiadoAte = (p, d = hoje()) => { const a = (S.base?.regras?.adiados || {})[p?.id]; return a && a > d ? a : null; };
// meses para postergar (a partir do próximo) e o dia da semana em que mais se atende a região do cliente
const mesesAdiar = d0 => { const a = new Date(d0 + 'T12:00'), out = []; for (let i = 1; i <= 8; i++) { const m = new Date(a.getFullYear(), a.getMonth() + i, 1); out.push({ v: `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`, n: m.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) }); } return out; };
function diaDaRegiao(p, mes, sem, min) {
  const cont = [0, 0, 0, 0, 0, 0, 0]; let n = 0;
  S.pdvs.filter(x => x.regiao && x.regiao === p.regiao && x.ultima_visita).forEach(x => { const d = new Date(x.ultima_visita).getDay(); if (d > 0 && d < 6) { cont[d]++; n++; } });
  let dow, por;
  if (n >= 3) { dow = cont.indexOf(Math.max(...cont)); por = `dia em que mais se atende ${p.regiao} (${Math.round(cont[dow] / n * 100)}% das visitas)`; }
  else { const r = S.base.regioes.find(g => g.codigo === p.regiao); if (r?.dia_rota != null && r.dia_rota > 0 && r.dia_rota < 6) { dow = r.dia_rota; por = `dia de rota de ${p.regiao}`; } else { dow = 1; por = 'sem histórico da região: segunda'; } }
  const [y, m] = mes.split('-').map(Number), ini = new Date(y, m - 1, 1, 12), ultimo = new Date(y, m, 0, 12).getDate();
  // semana k = dias (k-1)*7+1 … k*7; "última" = os 7 últimos dias do mês
  const d1 = sem === 5 ? ultimo - 6 : (sem - 1) * 7 + 1; let d = new Date(y, m - 1, d1, 12);
  while (d.getDay() !== dow) d = new Date(d.getTime() + DIA);
  let iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (iso <= min) iso = min;
  return { data: iso, dow: new Date(iso + 'T12:00').getDay(), por };
}
// dia em que o cliente foi colocado na rota à mão (vale de hoje em diante)
const agendadoRota = p => { const d = (S.base?.regras?.agendados_rota || {})[p?.id]; return d && d >= hojeISO() ? d : null; };
const proxRepTxt = p => { const ag = agendadoRota(p); return ag ? `${dstr(ag + 'T12:00')} · na rota ${ag === hojeISO() ? 'de hoje' : 'agendada'}` : p.proxima_reposicao ? dstr(p.proxima_reposicao) + ' · ' + prazoTxt(p) : '—'; };
const prazoTxt = p => { const a = atraso(p); if (agendadoRota(p)) return 'na rota de ' + dstr(agendadoRota(p) + 'T12:00'); if (p.consumidor_final) return 'consumidor final'; if (adiadoAte(p)) return 'postergada até ' + dstr(adiadoAte(p) + 'T12:00'); if (a === null) return repoe(p) ? '1ª reposição' : '—'; return a > 0 ? `atrasada ${a} dia${a > 1 ? 's' : ''}` : a === 0 ? 'vence hoje' : `em ${-a} dia${a < -1 ? 's' : ''}`; };
const expo = id => S.base.expositores.find(e => e.id === id) || S.base.expositores[0];
const alvo = (expoId, prodId) => (S.base.alvo.find(a => a.expositor_id === expoId && a.produto_id === prodId) || {}).quantidade || 0;

// quem comprou pelo Bling (sem visita de reposição no app) não tinha próxima reposição e aparecia como "1ª reposição" pendente.
// Agora a próxima reposição também conta a última compra: última compra + o ritmo de compra do cliente (7 a 45 dias; sem histórico, 14)
async function estimarProximas() {
  let ds; try { ds = await db.datasPedidos(); } catch (e) { return; }
  const por = {}; ds.forEach(o => (por[o.pdv_id] = por[o.pdv_id] || []).push(new Date(o.criado_em).getTime()));
  S.compraTs = {}; Object.entries(por).forEach(([id, ts]) => S.compraTs[id] = ts.sort((a, b) => a - b));
  S.pdvs.forEach(estimarUm);
}
// ritmo de compra do cliente (mediana entre compras, 7 a 45 dias); null sem histórico
function ritmoCompra(id) { const ts = S.compraTs?.[id] || []; const dias = []; for (let i = 1; i < ts.length; i++) { const d = (ts[i] - ts[i - 1]) / DIA; if (d >= 3) dias.push(d); }
  if (!dias.length) return null; dias.sort((a, b) => a - b); return Math.max(7, Math.min(45, Math.round(dias[Math.floor(dias.length / 2)]))); }
// frequência escolhida no perfil manda; sem ela, o ritmo de compra
function estimarUm(p) { const ts = S.compraTs?.[p.id] || []; if (!ts.length) return;
  const inter = +p.cadencia_dias || ritmoCompra(p.id) || 14, est = new Date(ts[ts.length - 1] + inter * DIA), atual = p.proxima_reposicao ? new Date(p.proxima_reposicao) : null;
  p.ultima_compra_em = new Date(ts[ts.length - 1]).toISOString();
  if (!atual || est > atual) { p.proxima_reposicao = isoDe(est); p.prox_por_compra = true; } }
async function recarregar() {
  const [pdvs, so, cts] = await Promise.all([db.carregarPdvs(), db.carregarSellouts(), db.listarContatos().catch(() => [])]);
  S.pdvs = pdvs; S.contatos = cts;
  await estimarProximas();
  S.sellouts = {};
  so.forEach(s => (S.sellouts[s.pdv_id] = S.sellouts[s.pdv_id] || []).push(s));
}

/* =================== login =================== */
async function iniciar() {
  try {
    const s = await db.sessao();
    if (!s) return telaLogin();
    let p = await db.perfil(s.user.id);
    if (!p) return telaPrimeiroAcesso(s.user);
    S.eu = p;
    S.base = await db.carregarBase();
    setTimeout(sincCustos, 2000);
    await recarregar();
    montar();
    avaliarRisco();
    limparPedidook();
    setTimeout(gerarLigacoesEstoque, 4000);
    abrirPeloLink();
    if (location.hash.startsWith('#bling=')) { const h = new URLSearchParams(location.hash.slice(1)); history.replaceState(null, '', location.pathname); if (h.get('bling') === 'ok') { toast('Bling conectado! Lendo os pedidos…'); irPara('regras'); try { const r = await db.bling('sincronizar'); S.blingSync = Date.now(); await recarregar(); toast('Bling: ' + resumoSync(r)); irPara('regras'); } catch (e) { erro(e); } } else { irPara('regras'); toast('Não conectou ao Bling: ' + (h.get('msg') || 'erro')); } }
    else setTimeout(syncBlingAuto, 3000);
  } catch (e) { $('#raiz').innerHTML = `<div class="loading">Não foi possível carregar: ${esc(e.message)}</div>`; }
}
// Ctrl+clique (ou botão do meio) num negócio ou num item do menu abre em outra aba do navegador
const ATTR_PDV = ['perfil', 'pdv', 'cli', 'gper', 'alab', 'ab', 'id', 'abrir', 'sel'];
function alvoNovaAba(t) {
  for (let el = t; el && el !== document.body; el = el.parentElement) {
    if (el.dataset?.a && el.classList?.contains('sb-it')) return '#aba=' + el.dataset.a;
    for (const k of ATTR_PDV) { const v = el.dataset?.[k]; if (v && S.pdvs?.some(p => p.id === v)) return '#perfil=' + v; }
  }
  return null;
}
function novaAba(e) { if (!(e.ctrlKey || e.metaKey || e.button === 1)) return; const h = alvoNovaAba(e.target); if (!h) return; e.preventDefault(); e.stopImmediatePropagation(); window.open(location.pathname + h, '_blank'); }
document.addEventListener('click', novaAba, true); document.addEventListener('auxclick', novaAba, true);
document.addEventListener('mousedown', e => { if (e.button === 1 && alvoNovaAba(e.target)) e.preventDefault(); }, true); // sem o "rolar" do botão do meio
function abrirPeloLink() {
  const h = new URLSearchParams(location.hash.slice(1)), per = h.get('perfil'), aba = h.get('aba'); if (!per && !aba) return;
  history.replaceState(null, '', location.pathname);
  if (per && S.pdvs.some(p => p.id === per)) abrirPerfil(per); else if (aba) { try { irPara(aba); } catch (e) { } }
}
function telaLogin() {
  $('#raiz').innerHTML = `<div class="login"><form class="box" id="fLogin"><h3>Jaeger’s Administração</h3>
  <label>E-mail</label><input id="lEmail" type="email" autocomplete="username" required>
  <label>Senha</label><input id="lSenha" type="password" autocomplete="current-password" required>
  <div class="err" id="lErr"></div>
  <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn pri">Entrar</button></div></form></div>`;
  $('#fLogin').onsubmit = async e => {
    e.preventDefault();
    try { await db.entrar($('#lEmail').value.trim(), $('#lSenha').value); iniciar(); }
    catch (er) { const x = $('#lErr'); x.style.display = 'block'; x.textContent = 'E-mail ou senha incorretos.'; }
  };
}
function telaPrimeiroAcesso(user) {
  $('#raiz').innerHTML = `<div class="login"><form class="box" id="fPerfil"><h3>Primeiro acesso</h3>
  <p style="color:var(--soft);margin:0">Conectado como ${esc(user.email)}.</p>
  <label>Seu nome</label><input id="pNome" required>
  <label>Sua área</label><select id="pPapel"><option value="comercial">Comercial (prospecção e clientes)</option><option value="operacao">Operação (reposição e entregas)</option></select>
  <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn pri">Continuar</button></div></form></div>`;
  $('#fPerfil').onsubmit = async e => { e.preventDefault(); try { await db.criarPerfil(user.id, $('#pNome').value.trim(), $('#pPapel').value); iniciar(); } catch (er) { erro(er); } };
}

/* =================== estrutura =================== */
const ABAS = {
  comercial: [['mapa', 'Mapa'], ['funil', 'Funil'], ['tarefas', 'Tarefas'], ['agenda', 'Agenda'], ['carteira', 'Negócios'], ['contatos', 'Contatos'], ['abertura', 'Cadastrar venda'], ['painel', 'Painel'], ['uploads', 'Uploads'], ['regras', 'Regras e metas'], ['pedidos', 'Pedidos']],
  operacao: [['rota', 'Dia de rota'], ['reposicao', 'Reposição'], ['resumo', 'Resumo do dia'], ['estoque', 'Estoque']],
  financeiro: [['fpainel', 'Painel financeiro'], ['freceber', 'Contas a receber'], ['fpagar', 'Contas a pagar'], ['fcaixa', 'Caixas e bancos'], ['fficha', 'Ficha do cliente'], ['ffat', 'Faturamento'], ['fdia', 'Controle do dia'], ['fcomis', 'Comissões']] };
let lado = 'comercial';
// menu lateral: grupos (CRM, Reposição, Ajustes) com ícones; recolhe para só os ícones e lembra a escolha
const ICO = {
  mapa: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z"/><path d="M9 4v14M15 6v14"/>',
  funil: '<path d="M3 4h18l-7 8v6l-4 2v-8L3 4Z"/>',
  agenda: '<rect x="3" y="5" width="18" height="16"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  tarefas: '<rect x="4" y="3" width="16" height="18"/><path d="m8 9 2 2 4-4M8 15h8"/>',
  carteira: '<rect x="3" y="7" width="18" height="13"/><path d="M8 7V4h8v3M3 13h18"/>',
  contatos: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c2 .7 3.2 2.4 3.5 5.2"/>',
  abertura: '<rect x="3" y="3" width="18" height="18"/><path d="M12 8v8M8 12h8"/>',
  painel: '<path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-6"/>',
  uploads: '<path d="M12 15V3M7 8l5-5 5 5M4 15v6h16v-6"/>',
  regras: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  rota: '<circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H17a3.5 3.5 0 0 0 0-7H7a3.5 3.5 0 0 1 0-7h8.5"/>',
  reposicao: '<path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  resumo: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>', lua: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
  sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  recolher: '<rect x="3" y="3" width="18" height="18"/><path d="M9 3v18M15 9l-3 3 3 3"/>', abrir: '<rect x="3" y="3" width="18" height="18"/><path d="M9 3v18M13 9l3 3-3 3"/>',
  seta: '<path d="m6 9 6 6 6-6"/>', pedidos: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z"/><path d="M9 8h6M9 12h6"/>', estoque: '<path d="M3 21V9l9-6 9 6v12"/><path d="M7 21v-8h10v8M7 17h10"/>', freceber: '<path d="M12 3v14M6 11l6 6 6-6M4 21h16"/>', fpainel: '<path d="M3 3v18h18"/><path d="M7 14l3-3 3 3 5-6"/><circle cx="18" cy="8" r="1.5"/>', fpagar: '<path d="M12 17V3M6 9l6-6 6 6M4 21h16"/>', fcaixa: '<rect x="3" y="6" width="18" height="13"/><path d="M3 10h18M7 15h4"/>', lupa: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>', filtro: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  pino: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>',
  fficha: '<rect x="4" y="3" width="16" height="18"/><circle cx="12" cy="9" r="2.5"/><path d="M8 16c.6-2 2.1-3 4-3s3.4 1 4 3"/>', ffat: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  fdia: '<rect x="3" y="6" width="18" height="13"/><circle cx="12" cy="12.5" r="2.5"/><path d="M3 10h2M19 10h2M3 15h2M19 15h2"/>', fcomis: '<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>' };
const ico = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter">${ICO[k] || ''}</svg>`;
const MENU = [{ g: 'CRM', lado: 'comercial', it: ['funil', 'mapa', 'tarefas', 'agenda', 'carteira', 'contatos', 'abertura', 'pedidos', 'painel', 'uploads'] },
  { g: 'Reposição', lado: 'operacao', it: ['rota', 'reposicao', 'resumo'] }, { g: 'Estoque', lado: 'operacao', it: ['estoque'] }, { g: 'Financeiro', lado: 'comercial', it: ['fpainel', 'freceber', 'fpagar', 'fcaixa', 'fficha', 'ffat', 'fdia', 'fcomis'] }, { g: 'Ajustes', lado: 'comercial', it: ['regras'] }];
const TABS = [['rota', 'Rota'], ['tarefas', 'Tarefas'], ['abertura', 'Venda'], ['pedidos', 'Pedidos'], ['mais', 'Mais']];
const nomeAba = k => (Object.values(ABAS).flat().find(([x]) => x === k) || [, k])[1];
const grupoDe = k => MENU.find(m => m.it.includes(k));
const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { } };
const lerG = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
function aplicarTema(t) { document.documentElement.dataset.tema = t; guardar('jg-tema', t); const b = $('#bTema'); if (b) { b.innerHTML = ico(t === 'escuro' ? 'sol' : 'lua'); b.title = t === 'escuro' ? 'Modo claro' : 'Modo escuro'; } }
function aplicarSb(v) { document.documentElement.dataset.sb = v; guardar('jg-sb', v); const b = $('#sbTog'); if (b) { b.innerHTML = ico(v === 'fechada' ? 'abrir' : 'recolher'); b.title = v === 'fechada' ? 'Expandir menu' : 'Recolher menu'; } }
function montar() {
  lado = 'comercial'; // todos abrem no CRM; a Reposição fica no mesmo menu
  const ini = (S.eu.nome || '?').trim().split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
  $('#raiz').innerHTML = `<div class="shell">
   <div class="sb" id="sb"><div class="sb-top"><button class="sb-ic" id="sbTog"></button><span class="sb-brand">Jaeger’s<small>Administração</small></span></div>
    <div class="sb-nav" id="nav"></div>
    <div class="sb-bot"><div class="sb-user" title="${esc(S.eu.nome)}"><span class="sb-av">${esc(ini)}</span><b>${esc(S.eu.nome)}</b><button id="bSair">Sair</button></div></div></div>
   <div class="sb-veu" id="sbVeu"></div>
   <div class="corpo"><div class="topo"><button class="sb-ic mob" id="sbMob" title="Menu">${ico('menu')}</button><span class="trilha" id="tTri"></span><h1 id="tTit"></h1><div class="tacoes" id="tAcoes"></div>
    <div class="dir"><button class="sb-ic" id="bTema"></button></div></div><main id="main"></main></div>
   <nav class="tabbar" id="tabbar">${TABS.map(([k, n]) => `<button class="tab ${k === 'abertura' ? 'tabvenda' : ''}" data-tab="${k}">${k === 'abertura' ? `<span class="tabmais">${ico('abertura')}</span>` : ico(k === 'mais' ? 'menu' : k)}<span>${n}</span></button>`).join('')}</nav></div>`;
  aplicarTema(document.documentElement.dataset.tema || 'claro'); aplicarSb(document.documentElement.dataset.sb || 'aberta');
  $('#bTema').onclick = () => aplicarTema(document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro');
  $('#sbTog').onclick = () => aplicarSb(document.documentElement.dataset.sb === 'fechada' ? 'aberta' : 'fechada');
  const fechaMob = () => { $('#sb').classList.remove('aberta'); $('#sbVeu').classList.remove('on'); };
  $('#sbMob').onclick = () => { $('#sb').classList.add('aberta'); $('#sbVeu').classList.add('on'); };
  $('#sbVeu').onclick = fechaMob;
  if (!$('#sbAtualizar') && $('#sb')) $('#sb').insertAdjacentHTML('beforeend', `<button class="sb-it" id="sbAtualizar" style="margin:6px 10px 10px;opacity:.85">↻ <span>Atualizar o app</span></button>`);
  if ($('#sbAtualizar')) $('#sbAtualizar').onclick = () => { toast('Atualizando…'); (window.atualizarApp || (() => location.reload()))(); };
  // celular: barra de abas embaixo (as telas mais usadas na rua); "Mais" abre o menu completo
  $('#tabbar').onclick = e => { const b = e.target.closest('[data-tab]'); if (!b) return; const k = b.dataset.tab;
    if (k === 'mais') { $('#sb').classList.add('aberta'); $('#sbVeu').classList.add('on'); return; }
    fechaMob(); S.vendaVolta = null; S.repVolta = null; S.hist = []; if (k === 'abertura') S.abPdv = null; irPara(k, true); };
  $('#nav').onclick = e => { const g = e.target.closest('.sb-g'); if (g) { const f = JSON.parse(lerG('jg-grupos') || '{}'); f[g.dataset.g] = !f[g.dataset.g]; guardar('jg-grupos', JSON.stringify(f)); return pintarMenu(); }
    const b = e.target.closest('.sb-it'); if (!b) return; fechaMob(); S.vendaVolta = null; S.repVolta = null; S.hist = []; irPara(b.dataset.a, true); };
  $('#bSair').onclick = async () => { await db.sair(); location.reload(); };
  irPara(ABAS.comercial[0][0]);
}
function pintarMenu() {
  const a = S.aba, ativo = grupoDe(a)?.g, fech = JSON.parse(lerG('jg-grupos') || '{}');
  $('#nav').innerHTML = MENU.map(m => `<button class="sb-g ${fech[m.g] && m.g !== ativo ? 'fech' : ''}" data-g="${m.g}"><span>${m.g}</span><span class="sb-car">${ico('seta')}</span></button>
    <div class="sb-grp" ${fech[m.g] && m.g !== ativo ? 'style="display:none"' : ''}>${m.it.map(k => `<button class="sb-it ${k === a ? 'on' : ''}" data-a="${k}" title="${esc(nomeAba(k))}">${ico(k)}<span class="sb-lbl">${esc(nomeAba(k))}</span></button>`).join('')}</div>`).join('');
  const g = grupoDe(a); if (g) lado = g.lado; $('#tAcoes').innerHTML = '';
  const naTab = TABS.some(([k]) => k === a); document.querySelectorAll('#tabbar [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === a || (!naTab && b.dataset.tab === 'mais')));
  $('#tTri').textContent = g ? g.g : (lado === 'operacao' ? 'Reposição' : 'CRM');
  $('#tTit').textContent = a === 'carteiramet' ? 'Detalhes da carteira' : a === 'perfil' ? 'Perfil do negócio' : a === 'contato' ? 'Contato' : a === 'pedcli' ? 'Detalhes dos pedidos' : nomeAba(a);
}
// navegação com "voltar" de verdade: cada tela guarda de onde veio (aba + cliente/contato aberto)
S.hist = []; S.fil = {};
// posição de rolagem de cada tela: ao sair guarda, ao voltar devolve para onde estava
const ROLA = {};
const chaveRola = (a, c = {}) => a + (['perfil', 'contato', 'pedcli'].includes(a) ? ':' + (c.perfilId || '') + ':' + (c.contatoId || '') : '');
const selRola = el => el.id ? '#' + CSS.escape(el.id) : el.tagName.toLowerCase() + [...el.classList].map(c => '.' + CSS.escape(c)).join('');
function guardarRola() { const m = $('#main'); if (!m || !S.aba) return; const ls = [];
  [m, ...m.querySelectorAll('*')].forEach(el => { if (el.scrollTop > 0 || el.scrollLeft > 0) { const sel = selRola(el), n = el === m ? 0 : [...m.querySelectorAll(sel)].indexOf(el); ls.push({ sel, n, t: el.scrollTop, l: el.scrollLeft, raiz: el === m }); } });
  ROLA[chaveRola(S.aba, S.histEnt)] = ls; }
function restaurarRola(k) { const ls = ROLA[k]; if (!ls?.length) return; let tent = 0;
  const vai = () => { const m = $('#main'); let falta = 0;
    ls.forEach(x => { const el = x.raiz ? m : m.querySelectorAll(x.sel)[x.n]; if (!el || el.scrollHeight - el.clientHeight < x.t - 2) { falta++; return; } el.scrollTop = x.t; el.scrollLeft = x.l; });
    if (falta && ++tent < 30) setTimeout(vai, 100); };
  requestAnimationFrame(vai); }
function irPara(a, semHist) {
  guardarRola();
  const ctx = { perfilId: S.perfilId, contatoId: S.contatoId }, mesmo = S.aba === a && S.histEnt && S.histEnt.perfilId === ctx.perfilId && S.histEnt.contatoId === ctx.contatoId;
  const topo = S.hist[S.hist.length - 1], ehTopo = topo && topo.aba === a && (!['perfil', 'contato', 'pedcli'].includes(a) || (topo.perfilId === ctx.perfilId && topo.contatoId === ctx.contatoId));
  if (!semHist && ehTopo) S.hist.pop(); // voltando para a tela anterior (ex.: depois de salvar uma venda): não empilha de novo
  else if (!semHist && S.aba && !mesmo) { S.hist.push({ aba: S.aba, ...(S.histEnt || {}) }); if (S.hist.length > 40) S.hist.shift(); }
  S.aba = a; S.histEnt = ctx;
  pintarMenu();
  ({ tarefas: telaTarefas, agenda: telaAgenda, perfil: telaPerfil, contato: telaContato, contatos: telaContatos, uploads: telaUploads, mapa: telaMapa, funil: telaFunil, carteira: telaCarteira, abertura: telaAbertura, painel: telaPainel, regras: telaRegras, rota: telaRota, reposicao: telaReposicao, pedcli: telaPedidosCliente, resumo: telaResumo, carteiramet: telaCarteiraMet, estoque: telaEstoque, pedidos: telaPedidos, fpainel: telaFinPainel, freceber: () => telaContas('receber'), fpagar: () => telaContas('pagar'), fcaixa: telaCaixas, fficha: telaFicha, ffat: telaFaturamento, fdia: telaControleDia, fcomis: telaComissoes })[a]();
  restaurarRola(chaveRola(a, S.histEnt));
}
window.irPara = irPara;
// celular: tabela larga (4+ colunas) vira uma lista de cartões, um por linha, com o nome de cada coluna ao lado do valor;
// assim se rola só para baixo. Tabelas de digitar (com campos) e grades de números pequenas ficam como estão
const ehCel = () => matchMedia('(max-width:820px)').matches;
function tabelasEmCartoes(raiz) {
  if (!raiz || !ehCel()) return;
  raiz.querySelectorAll('table:not(.tcard):not(.coh):not(.bo):not(.sem-cartao)').forEach(t => {
    if (t.querySelector('input:not([type=checkbox]),select,textarea')) return;
    const linhas = [...t.rows], cab = linhas.find(r => r.querySelector('th') && !r.querySelector('td')); if (!cab) return;
    const nomes = []; [...cab.cells].forEach(c => { for (let i = 0; i < (c.colSpan || 1); i++) nomes.push(c.textContent.replace(/[↑↓▲▼]/g, '').trim()); });
    if (nomes.length < 4) return;
    t.classList.add('tcard'); cab.classList.add('tcab');
    linhas.forEach(r => { if (r === cab) return; let i = 0; [...r.cells].forEach(c => { if (!c.dataset.lb) c.dataset.lb = nomes[i] || ''; c.classList.toggle('tvazio', /^[—–-]?$/.test(c.textContent.trim()) && !c.querySelector('button,a,img,svg,i')); i += c.colSpan || 1; }); if (r.cells.length === 1) r.classList.add('tsolo'); });
  });
}
let _tcT = null; new MutationObserver(() => { clearTimeout(_tcT); _tcT = setTimeout(() => { tabelasEmCartoes(document.getElementById('main')); tabelasEmCartoes(document.getElementById('modalBox')); }, 60); })
  .observe(document.body, { childList: true, subtree: true });
// texto do botão Voltar: diz para onde vai (ex.: "← Almeida 68" quando veio do perfil do negócio)
function rotuloVoltar(padrao) { const t = S.hist[S.hist.length - 1];
  if (!t) return padrao;
  if (t.aba === 'perfil') return S.pdvs.find(x => x.id === t.perfilId)?.nome || 'Perfil do negócio';
  if (t.aba === 'contato') return S.contatos.find(x => x.id === t.contatoId)?.nome || 'Contato';
  if (t.aba === 'pedcli') return 'Detalhes dos pedidos';
  return (Object.values(ABAS).flat().find(([k]) => k === t.aba) || [, padrao])[1]; }
function voltar(padrao) { const h = S.hist.pop(); if (!h) return irPara(padrao, true); S.perfilId = h.perfilId; S.contatoId = h.contatoId; if (h.aba === 'perfil') S.sel = h.perfilId; irPara(h.aba, true); }
// mantém os filtros de uma tela quando você sai e volta: restaura os valores e guarda a cada mudança
function manter(tela, ids) { const f = S.fil[tela] = S.fil[tela] || {};
  ids.forEach(id => { const el = document.getElementById(id); if (!el) return; if (f[id] != null) el.type === 'checkbox' ? (el.checked = f[id]) : (el.value = f[id]);
    const salva = () => { f[id] = el.type === 'checkbox' ? el.checked : el.value; }; el.addEventListener('input', salva); el.addEventListener('change', salva); }); }

/* =================== mapa =================== */
// desenho livre no mapa: círculo, quadrado e pincel; fica salvo para todos (regra 'desenhos_mapa')
const CORES_DES = ['#d03b3b', '#2a78d6', '#1baf7a', '#fab219', '#18181B'];
function ligarDesenho(m) {
  const D = S.desenho = S.desenho || { modo: null, cor: CORES_DES[0], formas: null };
  if (!D.formas) D.formas = (S.base.regras.desenhos_mapa || []).slice();
  const camadaD = L.layerGroup().addTo(m);
  const fmtRaio = r => r < 1000 ? `${Math.round(r)} m` : `${(r / 1000).toFixed(r < 10000 ? 2 : 1).replace('.', ',')} km`;
  const rotulo = f => L.tooltip({ permanent: true, direction: 'top', className: 'dsrot', interactive: false }).setLatLng([f.lat + f.r / 111320, f.lng]).setContent('raio ' + fmtRaio(f.r));
  const forma = f => f.t === 'c' ? L.circle([f.lat, f.lng], { radius: f.r, color: f.cor, weight: 3, fillOpacity: .12, interactive: false })
    : f.t === 'r' ? L.rectangle(f.b, { color: f.cor, weight: 3, fillOpacity: .12, interactive: false })
    : L.polyline(f.pts, { color: f.cor, weight: 5, opacity: .8, lineCap: 'round', lineJoin: 'round', interactive: false });
  // círculos e quadrados viram áreas clicáveis: tocar abre as buscas do Outscraper para aquela área
  const redesenhar = () => { camadaD.clearLayers(); D.formas.forEach((f, i) => { const l = forma(f);
    if (f.t !== 'p') { l.options.interactive = true; l.on('click', e => { if (D.modo) return; L.DomEvent.stop(e); S.sel = null; painelArea(f, i); }); l.bindTooltip('Toque para extrair esta área no Outscraper', { sticky: true }); }
    l.addTo(camadaD); if (f.t === 'c') rotulo(f).addTo(camadaD); }); };
  const mostraRaio = t => { const e = m.getContainer().querySelector('.dsraio'); if (e) { e.textContent = t || ''; e.hidden = !t; } };
  const salvar = async () => { try { await db.salvarRegra('desenhos_mapa', D.formas); S.base.regras.desenhos_mapa = D.formas.slice(); } catch (e) { erro(e); } };
  redesenhar();
  const Ctrl = L.Control.extend({ options: { position: 'bottomright' }, onAdd() {
    const d = L.DomUtil.create('div', 'leaflet-bar desenho');
    d.innerHTML = `<div class="dsbarra" hidden>
      <a href="#" data-m="c" title="Círculo">◯</a><a href="#" data-m="r" title="Quadrado">▢</a><a href="#" data-m="p" title="Pincel">✎</a>
      <span class="dscores">${CORES_DES.map(c => `<a href="#" data-cor="${c}" title="Cor" style="--c:${c}"><i></i></a>`).join('')}</span>
      <a href="#" data-a="desfazer" title="Desfazer o último">↶</a><a href="#" data-a="limpar" title="Apagar todos os desenhos">🗑</a></div>
      <a href="#" class="bt-cheia dsabre" title="Desenhar no mapa">🖌</a>`;
    const raio = L.DomUtil.create('div', 'dsraio'); raio.hidden = true; setTimeout(() => d.parentNode && d.parentNode.insertBefore(raio, d), 0);
    L.DomEvent.disableClickPropagation(d); L.DomEvent.disableScrollPropagation(d);
    const barra = d.querySelector('.dsbarra');
    const marcar = () => { d.querySelectorAll('[data-m]').forEach(a => a.classList.toggle('on', a.dataset.m === D.modo)); d.querySelectorAll('[data-cor]').forEach(a => a.classList.toggle('on', a.dataset.cor === D.cor));
      d.querySelector('.dsabre').classList.toggle('on', !barra.hidden); m.getContainer().classList.toggle('desenhando', !!D.modo); D.modo ? m.dragging.disable() : m.dragging.enable(); };
    d.querySelector('.dsabre').onclick = e => { e.preventDefault(); barra.hidden = !barra.hidden; if (barra.hidden) D.modo = null; marcar(); };
    d.querySelectorAll('[data-m]').forEach(a => a.onclick = e => { e.preventDefault(); D.modo = D.modo === a.dataset.m ? null : a.dataset.m; marcar(); });
    d.querySelectorAll('[data-cor]').forEach(a => a.onclick = e => { e.preventDefault(); D.cor = a.dataset.cor; marcar(); });
    d.querySelector('[data-a=desfazer]').onclick = e => { e.preventDefault(); if (!D.formas.length) return; D.formas.pop(); redesenhar(); mostraRaio(''); salvar(); };
    d.querySelector('[data-a=limpar]').onclick = e => { e.preventDefault(); if (!D.formas.length) return; modal(`<h3>Apagar todos os desenhos do mapa?</h3><p style="color:var(--soft)">São ${D.formas.length} desenho(s). Some para todos que usam o app.</p><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="dsOk">Apagar</button></div>`); $('#dsOk').onclick = () => { D.formas = []; redesenhar(); mostraRaio(''); salvar(); fecharModal(); }; };
    marcar(); return d; } });
  new Ctrl().addTo(m);
  // traço com o dedo ou o mouse (pointer events servem para os dois)
  const el = m.getContainer(); let atual = null, ini = null, temp = null;
  const ll = e => m.mouseEventToLatLng(e);
  el.addEventListener('pointerdown', e => { if (!D.modo || e.target.closest('.leaflet-control')) return; e.preventDefault(); el.setPointerCapture(e.pointerId); ini = ll(e);
    atual = D.modo === 'p' ? { t: 'p', cor: D.cor, pts: [[ini.lat, ini.lng]] } : D.modo === 'c' ? { t: 'c', cor: D.cor, lat: ini.lat, lng: ini.lng, r: 1 } : { t: 'r', cor: D.cor, b: [[ini.lat, ini.lng], [ini.lat, ini.lng]] };
    temp = forma(atual).addTo(m); });
  el.addEventListener('pointermove', e => { if (!atual) return; const p = ll(e);
    if (atual.t === 'p') { atual.pts.push([p.lat, p.lng]); temp.addLatLng(p); }
    else if (atual.t === 'c') { atual.r = ini.distanceTo(p); temp.setRadius(atual.r); mostraRaio('Raio ' + fmtRaio(atual.r)); }
    else { atual.b = [[ini.lat, ini.lng], [p.lat, p.lng]]; temp.setBounds(atual.b); } });
  const fim = () => { if (!atual) return; m.removeLayer(temp);
    const ok = atual.t === 'p' ? atual.pts.length > 2 : atual.t === 'c' ? atual.r > 5 : Math.abs(atual.b[0][0] - atual.b[1][0]) + Math.abs(atual.b[0][1] - atual.b[1][1]) > 1e-5;
    if (ok) { if (atual.t === 'p') atual.pts = atual.pts.filter((q, i) => i % 2 === 0 || i === atual.pts.length - 1).map(q => [+q[0].toFixed(6), +q[1].toFixed(6)]); D.formas.push(atual); redesenhar(); salvar(); }
    if (atual.t === 'c' && ok) mostraRaio('Raio ' + fmtRaio(atual.r)); atual = null; };
  el.addEventListener('pointerup', fim); el.addEventListener('pointercancel', fim);
  // enquanto desenha, o clique não seleciona nem marca ponto no mapa
  el.addEventListener('click', e => { if (D.modo && !e.target.closest('.leaflet-control')) e.stopPropagation(); }, true);
}
let camadaTraco = null, aoMarcar = null, mapa = null, camada = null, camadaSug = null, marcando = false, mostrarReg = true;
function telaMapa() {
  if (S.prosp) return telaProspeccao();
  $('#main').innerHTML = `<section class="view on" style="display:flex;height:100%"><div id="mapa"><div id="lmap"></div>
   <div class="hint" id="hint">Toque no mapa onde fica o ponto</div>
   <div class="rotabox" id="rotaBox" hidden></div>
   <div class="legend ${S.legOculta ? 'oculta' : ''}" id="legend"></div><button class="legdot" id="legDot" title="${S.legOculta ? 'Mostrar legenda' : 'Esconder legenda'}"></button></div><aside id="side"></aside></section>`;
  // controles na faixa de cima: lupa que abre a busca, ações e um botão de filtros com o resto
  $('#tAcoes').innerHTML = `<div class="tmbar">
   <div class="mbusca" id="mBusca"><button class="ticon" id="bBuscaIc" title="Buscar cliente">${ico('lupa')}</button><input id="bBusca" autocomplete="off" placeholder="Buscar cliente…"><div id="bSug" class="sugs"></div></div>
   <button class="tbtn pri" id="bAdd" title="Cadastrar ponto">${ico('abertura')}<span>Cadastrar ponto</span></button>
   <button class="tbtn" id="bPend" title="Reposições pendentes">${ico('reposicao')}<span>Pendentes</span> <b id="nPend"></b></button>
   <button class="ticon" id="bLoc" title="Minha localização">${ico('pino')}</button>
   <div class="mfiltro"><button class="tbtn" id="bFiltro" title="Filtros e camadas">${ico('filtro')}<span>Filtros</span> <b id="nFil"></b></button>
    <div class="mfpanel" id="fPanel" hidden>
     <small>Status</small><div class="msel" id="fEt"><button type="button" class="msbtn" id="fEtBtn"></button><div class="msmenu" id="fEtMenu" hidden>
      <div class="msatalhos"><button type="button" data-ms="todas">Todas</button><button type="button" data-ms="nenhuma">Nenhuma</button><button type="button" data-ms="carteira">Carteira</button><button type="button" data-ms="prosp">Prospecção</button></div>
      ${ETAPAS.filter(NO_MAPA).map(e => `<label><input type="checkbox" value="${e.k}" ${S.etapasMapa.has(e.k) ? 'checked' : ''}><i class="dot" style="background:${e.c}"></i>${e.n}</label>`).join('')}</div></div>
     <small>Tipo de negócio</small><div class="msel" id="fCa"><button type="button" class="msbtn" id="fCaBtn"></button><div class="msmenu" id="fCaMenu" hidden>
      <div class="msatalhos"><button type="button" data-mc="todos">Todos</button><button type="button" data-mc="nenhum">Nenhum</button></div>
      ${(() => { const cnt = {}; S.pdvs.forEach(p => { const c = p.canal || 'Sem tipo'; cnt[c] = (cnt[c] || 0) + 1; }); return Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([c, n]) => `<label><input type="checkbox" value="${esc(c)}" ${!S.canaisMapa || S.canaisMapa.has(c) ? 'checked' : ''}>${esc(c)} <small style="color:var(--mute)">${n}</small></label>`).join(''); })()}</div></div>
     <small>Região</small><select id="fReg"><option value="">Todas as regiões</option>${S.base.regioes.map(r => `<option value="${r.codigo}">${r.codigo} · ${esc(r.nome)}</option>`).join('')}</select>
     <small>Camadas</small><label class="regchk"><input type="checkbox" id="tReg" ${mostrarReg ? 'checked' : ''}> Contorno das regiões</label>
     <small>Rota no mapa</small><select id="fRota"><option value="">— nenhuma —</option></select><button class="btn ${S.nuvens ? 'car' : ''}" id="bNuvem">☁️ Nuvens de potencial</button><button class="btn ${S.quad ? 'car' : ''}" id="bQuad">▦ Quadrantes</button><button class="btn ${S.areasOn ? 'car' : ''}" id="bAreas">🗺 Áreas mapeadas</button>
    </div></div></div>`;
  { const mb = $('#mBusca'), inp = $('#bBusca');
    $('#bBuscaIc').onclick = () => { mb.classList.toggle('aberta'); if (mb.classList.contains('aberta')) inp.focus(); };
    inp.addEventListener('blur', () => setTimeout(() => { if (!inp.value) mb.classList.remove('aberta'); }, 200));
    inp.addEventListener('keydown', e => { if (e.key === 'Escape') { inp.value = ''; inp.blur(); mb.classList.remove('aberta'); } });
    const contaFil = () => { const n = ($('#fReg').value ? 1 : 0) + (S.canaisMapa ? 1 : 0) + (S.rotaVer ? 1 : 0) + (S.nuvens ? 1 : 0) + (S.quad ? 1 : 0) + (S.areasOn ? 1 : 0); $('#nFil').textContent = n ? n : ''; };
    $('#bFiltro').onclick = e => { e.stopPropagation(); $('#fPanel').hidden = !$('#fPanel').hidden; contaFil(); };
    $('#fPanel').addEventListener('click', e => { e.stopPropagation(); const m = $('#fEtMenu'); if (m && !e.target.closest('#fEt')) m.hidden = true; const mc = $('#fCaMenu'); if (mc && !e.target.closest('#fCa')) mc.hidden = true; setTimeout(contaFil, 50); }); $('#fPanel').addEventListener('change', () => setTimeout(contaFil, 50));
    if (!S.fechaFp) { S.fechaFp = true; document.addEventListener('click', () => { const p = $('#fPanel'); if (p) p.hidden = true; }); }
    setTimeout(contaFil, 0); }
  if (mapa) { mapa.remove(); mapa = null; }
  mapa = L.map('lmap', { zoomControl: false }).setView([-29.98, -51.18], 12);
  const Cheia = L.Control.extend({ options: { position: 'bottomright' }, onAdd() { const d = L.DomUtil.create('div', 'leaflet-bar'); d.innerHTML = '<a href="#" class="bt-cheia" title="Tela cheia" role="button">⛶</a>'; L.DomEvent.disableClickPropagation(d); d.firstChild.onclick = e => { e.preventDefault(); const sec = $('#mapa').parentElement; if (document.fullscreenElement) document.exitFullscreen(); else (sec.requestFullscreen || sec.webkitRequestFullscreen)?.call(sec); }; return d; } });
  new Cheia().addTo(mapa);
  L.control.zoom({ position: 'bottomright' }).addTo(mapa);
  ligarDesenho(mapa);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mapa);
  camada = L.layerGroup().addTo(mapa); camadaSug = L.layerGroup().addTo(mapa); camadaTraco = L.layerGroup().addTo(mapa); S.rotaDe = null; S.rotaPar = null;
  camadaRotaHoje = L.layerGroup().addTo(mapa); opcoesRotaMapa(); if (S.rotaVer) setTimeout(() => mostrarRotaHoje(false), 300);
  $('#fRota').onchange = e => { S.rotaVer = e.target.value || null; if (S.rotaVer) mostrarRotaHoje(true); else camadaRotaHoje.clearLayers(); };
  mapa.on('click', e => { if (!marcando) return; marcando = false; $('#hint').style.display = 'none'; const f = aoMarcar || (ll => abrirCadastro(ll)); aoMarcar = null; f([e.latlng.lng, e.latlng.lat]); });
  { const bu = $('#bBusca'), sug = $('#bSug');
    const listar = () => { const q = norm(bu.value).trim(); if (!q) { sug.style.display = 'none'; return; }
      const ls = S.pdvs.filter(x => x.etapa !== 'fechado' && norm([x.nome, x.razao_social, x.bairro, x.cidade].filter(Boolean).join(' ')).includes(q)).slice(0, 12);
      sug.innerHTML = ls.map(x => `<div data-pick="${x.id}"><b>${esc(x.nome)}</b> <small style="color:${etapa(x.etapa).c};font-weight:700">${etapa(x.etapa).n}</small><br><small style="color:var(--mute)">${esc([x.bairro, x.cidade].filter(Boolean).join(' · '))}${x.lat ? '' : ' · sem localização'}</small></div>`).join('') || '<div style="color:var(--mute)">Nenhum cliente encontrado</div>';
      sug.style.display = 'block';
      sug.querySelectorAll('[data-pick]').forEach(d => d.onmousedown = e => { e.preventDefault(); const x = S.pdvs.find(y => y.id === d.dataset.pick); bu.value = ''; sug.style.display = 'none'; bu.blur(); if (!S.etapasMapa.has(x.etapa)) { S.etapasMapa.add(x.etapa); document.querySelectorAll('#fEtMenu input').forEach(i => i.checked = S.etapasMapa.has(i.value)); rotEt(); } // mostra a etapa do cliente buscado
        S.sel = x.id; if (x.lat) mapa.setView([x.lat, x.lng], Math.max(mapa.getZoom(), 16)); else toast('Esse cliente ainda não tem localização no mapa'); desenhar(); painel(); }); };
    bu.oninput = listar; bu.onfocus = listar; bu.onblur = () => setTimeout(() => { sug.style.display = 'none'; }, 150);
    bu.onkeydown = e => { if (e.key === 'Enter') sug.querySelector('[data-pick]')?.dispatchEvent(new MouseEvent('mousedown')); if (e.key === 'Escape') { bu.value = ''; listar(); } }; }
  $('#bAdd').onclick = () => abrirCadastro(null);
  $('#bPend').onclick = () => { S.modoPend = !S.modoPend; S.pendMin = false; S.sel = null; desenhar(); painel(); };
  $('#bLoc').onclick = () => alternarLocalizacao();
  if (S.rastreando) { mostrarEu(false); $('#bLoc').classList.add('pri'); }
  manter('mapa', ['fReg']);
  $('#fReg').onchange = desenhar;
  // etapas no mapa: várias de uma vez (começa só com Ativo)
  const rotEt = () => { const n = S.etapasMapa.size, tot = ETAPAS.filter(NO_MAPA).length; $('#fEtBtn').textContent = n === 0 ? 'Nenhuma etapa' : n === tot ? 'Todas as etapas' : n === 1 ? etapa([...S.etapasMapa][0]).n : `${n} etapas`; };
  const marcaEt = ks => { S.etapasMapa = new Set(ks); document.querySelectorAll('#fEtMenu input').forEach(i => i.checked = S.etapasMapa.has(i.value)); rotEt(); desenhar(); };
  $('#fEtBtn').onclick = e => { e.stopPropagation(); $('#fEtMenu').hidden = !$('#fEtMenu').hidden; };
  $('#fEtMenu').onclick = e => e.stopPropagation();
  document.querySelectorAll('#fEtMenu input').forEach(i => i.onchange = () => { i.checked ? S.etapasMapa.add(i.value) : S.etapasMapa.delete(i.value); rotEt(); desenhar(); });
  // tipo de negócio (canal): várias de uma vez; sem escolha = todos
  const todosCa = () => [...document.querySelectorAll('#fCaMenu input')].map(i => i.value);
  const rotCa = () => { const n = S.canaisMapa ? S.canaisMapa.size : todosCa().length, tot = todosCa().length; $('#fCaBtn').textContent = n === tot ? 'Todos os tipos' : n === 0 ? 'Nenhum tipo' : n === 1 ? [...S.canaisMapa][0] : `${n} tipos`; };
  const marcaCa = ks => { S.canaisMapa = ks.length === todosCa().length ? null : new Set(ks); document.querySelectorAll('#fCaMenu input').forEach(i => i.checked = !S.canaisMapa || S.canaisMapa.has(i.value)); rotCa(); desenhar(); };
  $('#fCaBtn').onclick = e => { e.stopPropagation(); $('#fCaMenu').hidden = !$('#fCaMenu').hidden; $('#fEtMenu').hidden = true; }; $('#fCaMenu').onclick = e => e.stopPropagation();
  document.querySelectorAll('#fCaMenu input').forEach(i => i.onchange = () => marcaCa([...document.querySelectorAll('#fCaMenu input:checked')].map(x => x.value)));
  document.querySelectorAll('[data-mc]').forEach(b => b.onclick = () => marcaCa(b.dataset.mc === 'todos' ? todosCa() : [])); rotCa();
  if (!S.fechaCa) { S.fechaCa = true; document.addEventListener('click', () => { const m = $('#fCaMenu'); if (m) m.hidden = true; }); }
  document.querySelectorAll('[data-ms]').forEach(b => b.onclick = () => marcaEt({ todas: ETAPAS.filter(NO_MAPA).map(e => e.k), nenhuma: [], carteira: CART, prosp: PROSP }[b.dataset.ms]));
  if (!S.fechaMs) { S.fechaMs = true; document.addEventListener('click', () => { const m = $('#fEtMenu'); if (m) m.hidden = true; }); }
  rotEt();
  $('#tReg').onchange = e => { mostrarReg = e.target.checked; desenhar(); };
  $('#legDot').onclick = () => { S.legOculta = !S.legOculta; $('#legend').classList.toggle('oculta', S.legOculta); $('#legDot').title = S.legOculta ? 'Mostrar legenda' : 'Esconder legenda'; };
  if (!S.cheiaLigado) { S.cheiaLigado = true; document.addEventListener('fullscreenchange', () => { const b = document.querySelector('.bt-cheia'); if (b) { b.innerHTML = document.fullscreenElement ? '✕' : '⛶'; b.title = document.fullscreenElement ? 'Sair da tela cheia' : 'Tela cheia'; } setTimeout(() => mapa && mapa.invalidateSize(), 150); }); }
  $('#bNuvem').onclick = () => { S.nuvens = !S.nuvens; $('#bNuvem').classList.toggle('car', S.nuvens); if (S.nuvens) { S.sel = null; desenharNuvens(true); } else { camadaNuvem?.clearLayers(); painel(); } };
  camadaNuvem = null; if (S.nuvens) setTimeout(() => desenharNuvens(false), 0);
  camadaQuad = null; if (S.quad) setTimeout(() => desenharQuad(), 0);
  camadaAreas = null; if (S.areasOn) setTimeout(() => desenharAreas(), 0);
  $('#bAreas').onclick = () => { S.areasOn = !S.areasOn; $('#bAreas').classList.toggle('car', S.areasOn); S.areaSel = null; if (S.areasOn) { S.sel = null; desenharAreas(true); } else { camadaAreas?.clearLayers(); painel(); } };
  $('#bQuad').onclick = () => { S.quad = !S.quad; $('#bQuad').classList.toggle('car', S.quad); if (S.quad) { S.sel = null; desenharQuad(); } else { camadaQuad?.clearLayers(); painel(); } };
  desenhar(); painel();
}
function pino(cor, k = 1, tracejado = false) {
  const w = Math.round(30 * k), h = Math.round(40 * k);
  return L.divIcon({ className: '', iconSize: [w, h], iconAnchor: [w / 2, h], tooltipAnchor: [0, -h * .8], popupAnchor: [0, -h * .85],
    html: `<svg width="${w}" height="${h}" viewBox="0 0 30 40" style="filter:drop-shadow(0 2px 2px rgba(0,0,0,.35))"><path d="M15 1C7.3 1 1 7.2 1 14.9 1 25.3 15 39 15 39s14-13.7 14-24.1C29 7.2 22.7 1 15 1z" fill="${tracejado ? 'var(--card)' : cor}" stroke="${tracejado ? cor : 'rgba(0,0,0,.25)'}" stroke-width="${tracejado ? 2.5 : 1}" ${tracejado ? 'stroke-dasharray="4 3"' : ''}/><circle cx="15" cy="14.5" r="6" fill="var(--card)" ${tracejado ? `stroke="${cor}" stroke-width="2"` : ''}/></svg>` });
}
// rota de hoje por cima do mapa (os filtros continuam valendo para os outros pinos): paradas numeradas na ordem e o caminho pelas ruas
let camadaRotaHoje = null;
// rotas montadas de hoje até daqui a 6 dias, uma opção por pessoa e dia (S.rotaVer = "data|motorista")
async function opcoesRotaMapa() {
  const sel = $('#fRota'); if (!sel) return; const fim = isoDe(new Date(Date.now() + 6 * DIA));
  let rs = [], pf = RT.perfis || []; try { [rs, pf] = await Promise.all([db.rotasEntre(hojeISO(), fim), pf.length ? pf : db.perfisTodos().catch(() => [])]); RT.perfis = pf; } catch (e) { return; }
  const nome = id => (pf.find(u => u.id === id)?.nome || 'Sem nome').split(' ')[0], dia = d => d === hojeISO() ? 'Hoje' : d === isoDe(new Date(Date.now() + DIA)) ? 'Amanhã' : dstr(d + 'T12:00');
  const ops = rs.map(r => ({ v: r.data + '|' + r.motorista, n: new Set([...(r.paradas || []).map(x => x?.id || x).filter(v => typeof v === 'string'), ...(r.incluir || [])]).size, t: `${dia(r.data)} · ${nome(r.motorista)}` })).filter(o => o.n).sort((a, b) => a.v.localeCompare(b.v));
  if (!$('#fRota')) return; sel.innerHTML = `<option value="">— nenhuma —</option>${ops.map(o => `<option value="${o.v}" ${S.rotaVer === o.v ? 'selected' : ''}>${esc(o.t)} (${o.n} parada${o.n > 1 ? 's' : ''})</option>`).join('')}${ops.length ? '' : '<option disabled>nenhuma rota montada nos próximos dias</option>'}`;
}
async function mostrarRotaHoje(enquadrar) {
  if (!camadaRotaHoje || !mapa || !S.rotaVer) return; camadaRotaHoje.clearLayers(); const [dRota, mot] = S.rotaVer.split('|');
  let rs = []; try { rs = await db.rotasEntre(dRota, dRota); } catch (e) { return toast('Não deu para ler a rota: ' + e.message); }
  const r = rs.find(x => x.motorista === mot);
  const ids = r ? [...new Set([...(r.paradas || []).map(x => x?.id || x).filter(v => typeof v === 'string'), ...(r.incluir || [])])].filter(id => !(r.tirar || []).includes(id)) : [];
  const ps = ids.map(id => S.pdvs.find(p => p.id === id)).filter(p => p && p.lat);
  if (!ps.length) { toast('Essa rota não tem paradas com localização'); return; }
  const dono = ` (${dRota === hojeISO() ? 'hoje' : dstr(dRota + 'T12:00')} · ${esc(((RT.perfis || []).find(u => u.id === r.motorista)?.nome || '').split(' ')[0])})`;
  ps.forEach((p, k) => { const cor = etapa(p.etapa).c;
    L.marker([p.lat, p.lng], { zIndexOffset: 1000, icon: L.divIcon({ className: '', iconSize: [28, 28], iconAnchor: [14, 14], html: `<div style="width:28px;height:28px;border-radius:50%;background:#18181B;color:#fff;border:3px solid ${cor};display:flex;align-items:center;justify-content:center;font:700 13px system-ui;box-shadow:0 2px 6px #0006">${k + 1}</div>` }) })
      .bindTooltip(`${k + 1}. ${esc(p.nome)}${dono}`).on('click', () => { S.sel = p.id; desenhar(); painel(); }).addTo(camadaRotaHoje); });
  const pts = ps.map(p => [p.lat, p.lng]); const reta = L.polyline(pts, { color: '#18181B', weight: 3, opacity: .6, dashArray: '6 6', interactive: false }).addTo(camadaRotaHoje);
  if (pts.length > 1) caminhoRuas(pts).then(g => { if (!g || S.rotaVer !== dRota + '|' + mot) return; reta.remove(); L.polyline(g.coords, { color: '#2a78d6', weight: 5, opacity: .85, interactive: false }).addTo(camadaRotaHoje); }).catch(() => { });
  if (enquadrar) mapa.fitBounds(L.latLngBounds(pts).pad(0.25)); toast(`Rota: ${ps.length} parada${ps.length > 1 ? 's' : ''}${dono}`);
}
function desenhar() {
  camada.clearLayers();
  if (mostrarReg) S.base.regioes.forEach(r => { const b = r.limites; if (b?.centro) { const g = S.pdvs.filter(p => p.regiao === r.codigo && p.lat && p.etapa !== 'fechado'), h = casca(g); if (h.length >= 3) L.polygon(h.map(x => [x.lat, x.lng]), { color: r.cor, weight: 2, dashArray: '8 6', fillOpacity: .05, interactive: false }).addTo(camada); return; } if (!Array.isArray(b)) return; L.rectangle([[b[1], b[0]], [b[3], b[2]]], { color: r.cor, weight: 2, dashArray: '8 6', fillOpacity: .04, interactive: false }).addTo(camada).bindTooltip(`${r.codigo} · ${r.nome}`, { permanent: false }); });
  const fr = $('#fReg').value;
  const pend = repPendentes();
  $('#nPend').textContent = pend.length ? `(${pend.length})` : '';
  $('#bPend').classList.toggle('car', !!S.modoPend);
  // Pendentes: quem precisa de reposição fica roxo e maior; o resto segue o filtro de status e região, nas cores de sempre
  const pendIds = new Set(pend.map(p => p.id)), ROXO = '#7E22CE';
  const visiveis = S.pdvs.filter(p => p.lat && p.etapa !== 'fechado' && (S.etapasMapa.has(p.etapa) || (S.modoPend && pendIds.has(p.id))) && (!fr || p.regiao === fr) && (!S.canaisMapa || S.canaisMapa.has(p.canal || 'Sem tipo')));
  // pontos no mesmo lugar (mesmo prédio/galeria): abre em leque para nenhum pino ficar escondido embaixo do outro
  const pos = {}, grupos = []; visiveis.forEach(p => { const g = grupos.find(g => Math.abs(g[0].lat - p.lat) < 0.00025 && Math.abs(g[0].lng - p.lng) < 0.00025); g ? g.push(p) : grupos.push([p]); });
  grupos.forEach(g => g.forEach((p, i) => { if (g.length < 2) return pos[p.id] = [p.lat, p.lng]; const ang = 2 * Math.PI * i / g.length, r = 0.00018; pos[p.id] = [p.lat + r * Math.sin(ang), p.lng + r * Math.cos(ang) / Math.cos(p.lat * Math.PI / 180)]; }));
  visiveis.forEach(p => {
    const ehP = S.modoPend && pendIds.has(p.id), cor = ehP ? ROXO : etapa(p.etapa).c;
    const m = L.marker(pos[p.id] || [p.lat, p.lng], { icon: pino(cor, S.sel === p.id ? 1.35 : ehP ? 1.2 : S.modoPend ? 0.85 : p.classe === 'A' ? 1.15 : 1), zIndexOffset: S.sel === p.id ? 1000 : ehP ? 500 : 0 });
    m.on('click', () => { if (S.rotaDe && S.rotaDe !== p.id) return tracarRota(S.rotaDe, p.id); S.sel = p.id; desenhar(); painel(); });
    const dias = p.proxima_reposicao ? Math.round((new Date(p.proxima_reposicao) - new Date(hojeISO() + 'T00:00')) / DIA) : null;
    m.bindTooltip(esc(p.nome) + (S.modoPend ? (ehP ? ' · reposição pendente' : dias != null ? ` · próxima reposição ${dias <= 0 ? 'hoje' : 'em ' + dias + ' dia' + (dias === 1 ? '' : 's')}` : '') : '')); m.addTo(camada);
  });
  $('#legend').innerHTML = (S.modoPend ? `<span><i class="dot" style="background:${ROXO}"></i><b>Reposição pendente (${pend.length})</b></span>` : '') + ETAPAS.filter(NO_MAPA).map(e => `<span><i class="dot" style="background:${e.c}"></i>${e.n} (${S.pdvs.filter(p => p.etapa === e.k).length})</span>`).join('');
}
function ultimos6(p) {
  const so = (S.sellouts[p.id] || []).slice(-6);
  if (!so.length) return '';
  const mx = Math.max(1, ...so.map(s => s.sellout)), media = so.reduce((a, s) => a + s.sellout, 0) / so.length, vm = so.reduce((a, s) => a + Number(s.valor_sellout), 0) / so.length;
  return `<div class="sect"><h3>Últimos ${so.length} sell-outs</h3><div style="display:flex;gap:6px;align-items:flex-end;height:150px;background:var(--sand);border-radius:10px;padding:10px 8px 6px">${so.map((s, i) => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:3px"><b style="font-size:13px">${s.sellout}</b><div style="width:100%;max-width:34px;height:${Math.max(3, s.sellout / mx * 80)}px;border-radius:5px 5px 2px 2px;background:${i === so.length - 1 ? '#D08A3C' : '#8C6B55'}"></div><small style="font-size:10.5px;color:var(--soft);white-space:nowrap">${brl(s.valor_sellout).replace('R$ ', 'R$')}</small><small style="font-size:10px;color:var(--mute)">${dstr(s.em)}</small></div>`).join('')}</div>
  <p style="margin:6px 0 0;color:var(--soft)">Média por reposição: <b>${dec(media)} un.</b> · ticket médio por sell-out <b>${brl(vm)}</b></p></div>`;
}
function caixaEsteira(p) {
  const r = regraAval();
  if (p.etapa === 'avaliacao') {
    const n = p.aval_reposicoes || 0, m = Number(p.aval_media || 0);
    return `<div class="esteira"><h3 style="margin:0;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#6B4FA0">Em avaliação</h3><p><b>${n} de ${r.reposicoes}</b> reposições</p><div class="prog"><i style="width:${Math.min(100, n / r.reposicoes * 100)}%"></i></div><p>Sell-out médio: <b>${dec(m)} un.</b> por reposição · meta ${r.meta_minima_sellout} un.</p><p>${n ? (m >= r.meta_minima_sellout ? 'No ritmo atual, <b>passa</b>.' : 'No ritmo atual, <b>não passa</b>.') : 'Aguardando a primeira reposição.'}</p></div>`;
  }
  if (p.etapa === 'revisao') return `<div class="esteira rev"><h3 style="margin:0;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#A23B72">Revisão comercial</h3><p>Fechou a avaliação com sell-out médio de <b>${dec(p.aval_media)} un.</b>, abaixo da meta. O que fazer?</p><div class="actions" style="margin-top:8px"><button class="btn" data-rev="preco">Negociar preço e reavaliar</button><button class="btn" data-rev="minimo">Subir pedido mínimo e reavaliar</button><button class="btn" data-rev="retirar">Recolher expositor</button></div></div>`;
  return '';
}
/* ---------- reposições pendentes ---------- */
function repPendentes() {
  return S.pdvs.filter(p => repoe(p) && !adiadoAte(p) && (!p.proxima_reposicao || atraso(p) >= 0))
    .sort((a, b) => (atraso(b) ?? 999) - (atraso(a) ?? 999));
}
function listaPendentes(s) {
  const l = repPendentes();
  document.getElementById('pendPill')?.remove();
  // minimizada: some a lista e fica só uma etiqueta no mapa para abrir de novo
  if (S.pendMin) { s.classList.remove('open'); s.innerHTML = ''; setTimeout(() => mapa && mapa.invalidateSize(), 0);
    $('#mapa').insertAdjacentHTML('beforeend', `<button class="pendpill" id="pendPill" title="Abrir a lista"><i style="background:#7E22CE"></i>${l.length} pendente${l.length === 1 ? '' : 's'} <b>▸ lista</b></button>`);
    $('#pendPill').onclick = () => { S.pendMin = false; painel(); }; return; }
  s.classList.add('open');
  s.innerHTML = `<div style="float:right;display:flex;gap:6px"><button class="btn" style="padding:4px 10px" id="mPend" title="Minimizar a lista e ver o mapa inteiro">—</button><button class="btn" style="padding:4px 10px" id="xPend" title="Sair das pendentes">✕</button></div><h2>Reposições pendentes</h2>
  <p style="color:var(--soft);margin-top:0">${l.length} cliente${l.length === 1 ? '' : 's'} com reposição para hoje ou atrasada (roxos e maiores no mapa). Os outros pinos seguem o filtro de status, para ver quem dá para antecipar na mesma rota.</p>
  ${l.map(p => { const a = atraso(p); return `<div class="stop" style="padding:10px;align-items:flex-start"><div class="info"><b>${esc(p.nome)}</b><br><small style="color:var(--mute)">${p.regiao || '—'} · ${esc(p.bairro || p.cidade || '')} · ${etapa(p.etapa).n}</small><br><span class="badge" style="background:${(a ?? 1) > 0 ? 'var(--bg-bad)' : 'var(--bg-warn)'};margin-top:4px;display:inline-block">${prazoTxt(p)}${p.proxima_reposicao ? ' · era ' + dstr(p.proxima_reposicao) : ''}</span></div>
   <div style="display:flex;flex-direction:column;gap:4px"><button class="btn" data-ver="${p.id}" style="padding:5px 10px">Ver</button><button class="btn pri" data-repor="${p.id}" style="padding:5px 10px">Repor</button></div></div>`; }).join('') || '<p class="empty">Nada pendente. 🎉</p>'}`;
  $('#xPend').onclick = () => { S.modoPend = false; S.pendMin = false; desenhar(); painel(); };
  $('#mPend').onclick = () => { S.pendMin = true; painel(); };
  s.querySelectorAll('[data-ver]').forEach(b => b.onclick = () => { const p = S.pdvs.find(x => x.id === b.dataset.ver); S.modoPend = false; S.sel = p.id; desenhar(); painel(); if (p.lat) mapa.setView([p.lat, p.lng], 16); });
  s.querySelectorAll('[data-repor]').forEach(b => b.onclick = () => { S.contando = b.dataset.repor; S.modoPend = false; lado = 'operacao'; irPara('reposicao'); });
}

/* ---------- minha localização em tempo real ---------- */
let euMarcador = null, euCirculo = null;
const iconeEu = () => L.icon({ iconUrl: 'img/boneco.png', iconSize: [37, 80], iconAnchor: [18, 78], tooltipAnchor: [0, -70] });
function mostrarEu(centralizar) {
  if (!S.minhaPos || !mapa) return;
  const ll = [S.minhaPos.lat, S.minhaPos.lng];
  if (!euMarcador || !mapa.hasLayer(euMarcador)) { euMarcador = L.marker(ll, { icon: iconeEu(), zIndexOffset: 2000, interactive: true }).bindTooltip('Você está aqui').addTo(mapa); euCirculo = L.circle(ll, { radius: S.minhaPos.prec, color: '#D08A3C', weight: 1, fillOpacity: .08, interactive: false }).addTo(mapa); }
  else { euMarcador.setLatLng(ll); euCirculo.setLatLng(ll).setRadius(S.minhaPos.prec); }
  if (centralizar) mapa.setView(ll, Math.max(mapa.getZoom(), 15));
}
function alternarLocalizacao() {
  if (S.rastreando) { navigator.geolocation.clearWatch(S.watchId); S.rastreando = false; if (euMarcador) { mapa.removeLayer(euMarcador); mapa.removeLayer(euCirculo); euMarcador = null; } $('#bLoc').classList.remove('pri'); toast('Localização desligada'); return; }
  if (!navigator.geolocation) return toast('Este aparelho não informa a localização.');
  let primeira = true; toast('Buscando sua localização…');
  S.rastreando = true;
  S.watchId = navigator.geolocation.watchPosition(g => { S.minhaPos = { lat: g.coords.latitude, lng: g.coords.longitude, prec: g.coords.accuracy }; if (S.aba === 'mapa') mostrarEu(primeira); primeira = false; },
    e => { toast(e.code === 1 ? 'Permita o acesso à localização no navegador para usar essa função.' : 'Não foi possível obter a localização.'); navigator.geolocation.clearWatch(S.watchId); S.rastreando = false; $('#bLoc')?.classList.remove('pri'); },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  $('#bLoc').classList.add('pri');
}

/* ---------- nuvens de potencial: onde já vendemos bem, num raio de 2 km ---------- */
let camadaNuvem = null, camadaQuad = null;
/* ---- área desenhada → buscas para o Outscraper ---- */
// pontos de busca espalhados dentro da área (a cada ~1,2 km), cada um vira um link de busca do Google Maps por categoria
function pontosDaArea(f) {
  const passo = 1.2, dLa = passo / 111.2, dLo = passo / 96.3, pts = [];
  if (f.t === 'c') { const n = Math.ceil(f.r / 1000 / passo); for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) { const q = { lat: f.lat + i * dLa, lng: f.lng + j * dLo }; if (distM(q, f) <= f.r) pts.push(q); } if (!pts.length) pts.push({ lat: f.lat, lng: f.lng }); }
  else { const [a, b] = f.b, la0 = Math.min(a[0], b[0]), la1 = Math.max(a[0], b[0]), lo0 = Math.min(a[1], b[1]), lo1 = Math.max(a[1], b[1]);
    for (let la = la0 + dLa / 2; la < la1; la += dLa) for (let lo = lo0 + dLo / 2; lo < lo1; lo += dLo) pts.push({ lat: la, lng: lo }); if (!pts.length) pts.push({ lat: (la0 + la1) / 2, lng: (lo0 + lo1) / 2 }); }
  return pts;
}
const dentroDaArea = (f, p) => f.t === 'c' ? distM(p, f) <= f.r : (() => { const [a, b] = f.b; return p.lat >= Math.min(a[0], b[0]) && p.lat <= Math.max(a[0], b[0]) && p.lng >= Math.min(a[1], b[1]) && p.lng <= Math.max(a[1], b[1]); })();
// bairros da área: os dos pontos já cadastrados + consulta ao mapa (OpenStreetMap) nos pontos espalhados pela área
async function descobrirBairros(f, pts, dentro) {
  const m = new Map(); dentro.forEach(p => { if (p.bairro?.trim()) m.set(norm(p.bairro.trim()), [p.bairro.trim(), p.cidade || 'Porto Alegre']); });
  const amostra = pts.length <= 12 ? pts : pts.filter((_, k) => k % Math.ceil(pts.length / 12) === 0);
  const borda = f.t === 'c' ? [0, 90, 180, 270].map(a => ({ lat: f.lat + Math.cos(a * Math.PI / 180) * f.r * 0.85 / 111200, lng: f.lng + Math.sin(a * Math.PI / 180) * f.r * 0.85 / 96300 }))
    : [[f.b[0][0], f.b[0][1]], [f.b[0][0], f.b[1][1]], [f.b[1][0], f.b[0][1]], [f.b[1][0], f.b[1][1]]].map(([la, lo]) => ({ lat: la + (f.b[1][0] > f.b[0][0] ? 1 : -1) * 0.0015, lng: lo + (f.b[1][1] > f.b[0][1] ? 1 : -1) * 0.0015 }));
  for (const q of [...amostra, ...borda]) {
    try { const r = await (await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&accept-language=pt-BR&lat=${q.lat}&lon=${q.lng}`)).json(), a = r.address || {};
      const b = a.suburb || a.neighbourhood || a.quarter || a.city_district, c = a.city || a.town || a.municipality || 'Porto Alegre';
      if (b && !m.has(norm(b))) m.set(norm(b), [b, c]); } catch { }
    await new Promise(r => setTimeout(r, 1100)); // o mapa gratuito pede 1 consulta por segundo
  }
  return [...m.values()];
}
function painelArea(f, i) {
  const s = $('#side'); s.classList.add('open'); mapa.invalidateSize();
  const c = f.t === 'c' ? { lat: f.lat, lng: f.lng } : { lat: (f.b[0][0] + f.b[1][0]) / 2, lng: (f.b[0][1] + f.b[1][1]) / 2 };
  const larg = f.t === 'r' ? Math.abs(f.b[0][1] - f.b[1][1]) * 96.3 : 0, alt = f.t === 'r' ? Math.abs(f.b[0][0] - f.b[1][0]) * 111.2 : 0;
  const km2a = f.t === 'c' ? Math.PI * (f.r / 1000) ** 2 : larg * alt, raioKm = f.t === 'c' ? f.r / 1000 : Math.hypot(larg, alt) / 2;
  const zoom = raioKm <= 1 ? 15 : raioKm <= 2.5 ? 14 : raioKm <= 5 ? 13 : 12, fmtO = `@${c.lat.toFixed(5)},${c.lng.toFixed(5)},${zoom}z`;
  const pts = pontosDaArea(f), dentro = S.pdvs.filter(p => p.lat && dentroDaArea(f, p)), cli = dentro.filter(p => CART.includes(p.etapa)), pro = dentro.filter(p => PROSP.includes(p.etapa));
  const bairros = [...new Set(dentro.map(p => p.bairro?.trim()).filter(Boolean))], cidade = dentro.find(p => p.cidade)?.cidade || 'Porto Alegre';
  const cats = S.areaCats || BUSCAS_PDV.slice();
  // o Outscraper ignora a coordenada do link, então as buscas vão por bairro: "categoria, bairro, cidade, RS"
  const chaveA = JSON.stringify(f.t === 'c' ? [f.lat, f.lng, f.r] : f.b); S.areaBairros = S.areaBairros || {};
  const achados = S.areaBairros[chaveA], bairrosA = achados ? achados.filter(x => !(S.areaFora || []).includes(x[0])) : null, nLinks = bairrosA ? bairrosA.length * cats.length : 0;
  s.innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Área desenhada</h2><button class="btn" id="xArea" style="padding:4px 10px">✕</button></div>
   <p style="color:var(--soft);font-size:13px;margin-top:6px">${f.t === 'c' ? `Círculo de raio ${dec(raioKm)} km` : `Quadrado de ${dec(larg)} × ${dec(alt)} km`} · ${dec(km2a)} km²</p>
   <div class="zkv"><div><small>Clientes dentro</small><b>${cli.length}</b></div><div><small>Prospects dentro</small><b>${pro.length}</b></div><div><small>Bairros na área</small><b>${achados ? bairrosA.length : '…'}</b></div><div><small>Buscas no total</small><b>${achados ? nLinks : '…'}</b></div></div>
   <div class="zcoord"><div><small>Formato do Outscraper (centro e zoom)</small><b>${fmtO}</b></div>${bairros.length ? `<div><small>Bairros com pontos já cadastrados</small><b style="font-weight:600">${esc(bairros.join(', '))}</b></div>` : ''}</div>
   <h3 style="margin:14px 0 6px">Bairros dentro da área</h3><div class="acats" id="aBairros">${achados ? achados.map(([b, c]) => `<label><input type="checkbox" value="${esc(b)}" ${(S.areaFora || []).includes(b) ? '' : 'checked'}>${esc(b)} <small style="color:var(--mute)">${esc(c)}</small></label>`).join('') || '<span style="color:var(--mute)">Não achei bairros nesta área.</span>' : '<span style="color:var(--mute)">Descobrindo os bairros pelo mapa…</span>'}</div>
   <h3 style="margin:14px 0 6px">Categorias</h3><div class="acats">${BUSCAS_PDV.map(t => `<label><input type="checkbox" value="${esc(t)}" ${cats.includes(t) ? 'checked' : ''}>${esc(t)}</label>`).join('')}</div>
   <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:12px"><button class="btn pri" id="aLinks">Baixar buscas da área (.txt)</button><button class="btn" id="aCopia">Copiar ${fmtO}</button><a class="btn" style="text-decoration:none" target="_blank" rel="noopener" href="https://www.google.com/maps/${fmtO}">Ver no Google Maps ↗</a></div>
   <p style="color:var(--mute);font-size:12px;margin-top:10px">Cada linha é uma busca "categoria, bairro, cidade, RS". No Outscraper (Raspador do Google Maps), cole em Consultas, coloque o limite máximo de resultados maior que o número de buscas × 20, exporte em CSV e suba em Uploads → Google Maps: os pontos entram como Mapeado.</p>
   <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px"><button class="btn" id="aMapeada">✓ Marcar como área mapeada</button><button class="mini" id="aExcluir">apagar este desenho</button></div>`;
  $('#xArea').onclick = () => { s.classList.remove('open'); painel(); };
  s.querySelectorAll('.acats:not(#aBairros) input').forEach(x => x.onchange = () => { S.areaCats = [...s.querySelectorAll('.acats:not(#aBairros) input:checked')].map(i => i.value); painelArea(f, i); });
  s.querySelectorAll('#aBairros input').forEach(x => x.onchange = () => { const fora = new Set(S.areaFora || []); x.checked ? fora.delete(x.value) : fora.add(x.value); S.areaFora = [...fora]; painelArea(f, i); });
  if (!achados) descobrirBairros(f, pts, dentro).then(l => { S.areaBairros[chaveA] = l; if ($('#xArea')) painelArea(f, i); });
  $('#aCopia').onclick = async () => { try { await navigator.clipboard.writeText(fmtO); toast('Copiado: ' + fmtO); } catch { prompt('Copie:', fmtO); } };
  $('#aLinks').onclick = () => { if (!cats.length) return toast('Escolha pelo menos uma categoria');
    if (!bairrosA?.length) return toast(achados ? 'Marque pelo menos um bairro' : 'Espere terminar de descobrir os bairros');
    const ls = []; cats.forEach(t => bairrosA.forEach(([b, c]) => ls.push(`${t}, ${b}, ${c}, RS`)));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([ls.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' })); a.download = `buscas_area_${cidade.replace(/\s+/g, '_')}_${dec(raioKm).replace(',', '-')}km.txt`; document.body.appendChild(a); a.click(); a.remove();
    toast(`${ls.length} buscas (${bairrosA.length} bairros × ${cats.length} categorias)`); };
  $('#aMapeada').onclick = () => { modal(`<h3>Salvar como área mapeada</h3><p style="color:var(--soft)">O desenho sai dos rabiscos e passa a aparecer no botão <b>🗺 Áreas mapeadas</b>, com o avanço da prospecção dentro dele.</p><label>Nome da área<input id="amNome" value="${esc(bairros[0] || 'Área ' + (((S.base.regras.areas_mapeadas || []).length) + 1))}"></label><label>Como foi mapeada<input id="amMet" value="Google Maps (48 categorias)"></label><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="amOk">Salvar</button></div>`);
    $('#amOk').onclick = async () => { const nome = $('#amNome').value.trim() || 'Área'; const { cor, ...geo } = f; const nova = { id: Date.now().toString(36), nome, ...geo, em: new Date().toISOString().slice(0, 10), metodo: $('#amMet').value.trim(), base: dentro.length };
      try { const lista = [...(S.base.regras.areas_mapeadas || []), nova]; await db.salvarRegra('areas_mapeadas', lista); S.base.regras.areas_mapeadas = lista;
        const D = S.desenho; D.formas.splice(i, 1); await db.salvarRegra('desenhos_mapa', D.formas); S.base.regras.desenhos_mapa = D.formas.slice();
        fecharModal(); toast('Área mapeada salva'); S.areasOn = true; S.areaSel = nova.id; s.classList.remove('open'); irPara('mapa', true); } catch (e) { erro(e); } }; };
  $('#aExcluir').onclick = () => { const D = S.desenho; D.formas.splice(i, 1); db.salvarRegra('desenhos_mapa', D.formas).then(() => { S.base.regras.desenhos_mapa = D.formas.slice(); }).catch(erro); s.classList.remove('open'); irPara('mapa', true); };
}

/* ---- áreas mapeadas: regiões já varridas (ex.: extração do Google Maps) e o avanço da prospecção dentro delas ---- */
let camadaAreas = null;
function statsArea(a) {
  const ps = S.pdvs.filter(p => p.lat && dentroDaArea(a, p)), n = k => ps.filter(p => k.includes(p.etapa)).length;
  const mapeados = n(['mapeado']), contato = n(['visitado', 'negociacao']), clientes = n(CART), descartados = n(['perdido', 'fechado']);
  const total = ps.length, trabalhados = total - mapeados;
  const canais = {}; ps.filter(p => p.etapa === 'mapeado').forEach(p => { canais[p.canal || 'Outro'] = (canais[p.canal || 'Outro'] || 0) + 1; });
  return { ps, total, mapeados, contato, clientes, descartados, trabalhados, pct: total ? Math.round(trabalhados / total * 100) : 0, canais };
}
const limArea = a => a.t === 'c' ? L.latLngBounds([a.lat - a.r / 111200, a.lng - a.r / 96300], [a.lat + a.r / 111200, a.lng + a.r / 96300]) : L.latLngBounds(a.b);
function desenharAreas(ajustar) {
  if (camadaAreas) camadaAreas.clearLayers(); else camadaAreas = L.layerGroup().addTo(mapa);
  const As = S.base.regras.areas_mapeadas || [];
  As.forEach(a => { const st = statsArea(a), sel = S.areaSel === a.id, cor = '#1baf7a';
    const g = a.t === 'c' ? L.circle([a.lat, a.lng], { radius: a.r, color: cor, weight: sel ? 4 : 3, dashArray: '10 6', fillColor: cor, fillOpacity: .08 + st.pct / 100 * .25 })
      : L.rectangle(a.b, { color: cor, weight: sel ? 4 : 3, dashArray: '10 6', fillColor: cor, fillOpacity: .08 + st.pct / 100 * .25 });
    g.bindTooltip(`${esc(a.nome)} · ${st.total} pontos · ${st.pct}% trabalhado`, { sticky: true }).on('click', e => { L.DomEvent.stop(e); S.sel = null; S.areaSel = a.id; desenharAreas(); painel(); }).addTo(camadaAreas);
    const lb = limArea(a), c = lb.getNorth(), lng = lb.getCenter().lng;
    L.marker([c, lng], { interactive: false, icon: L.divIcon({ className: '', html: `<div class="qrot" style="--c:${cor}">${esc(a.nome)}<small>${st.mapeados} a abordar · ${st.pct}%</small></div>`, iconSize: [130, 34], iconAnchor: [65, 40] }) }).addTo(camadaAreas); });
  if (ajustar && As.length) { const b = As.map(limArea).reduce((x, y) => x.extend(y)); if (b.isValid()) mapa.fitBounds(b, { padding: [40, 40], maxZoom: 15 }); }
  if (ajustar && !As.length) toast('Nenhuma área mapeada ainda: desenhe um quadrado ou círculo e use "Marcar como área mapeada"');
  painel();
}
function painelAreas(s) {
  s.classList.add('open'); const As = S.base.regras.areas_mapeadas || [];
  const barra = st => `<div class="ambar"><i style="width:${st.total ? st.clientes / st.total * 100 : 0}%;background:#2F7D4E"></i><i style="width:${st.total ? st.contato / st.total * 100 : 0}%;background:#3F6FA8"></i><i style="width:${st.total ? st.descartados / st.total * 100 : 0}%;background:#9A8F86"></i></div>`;
  const det = (a, st) => `<div class="zkv"><div><small>Pontos na área</small><b>${st.total}</b></div><div><small>Mapeados a abordar</small><b>${st.mapeados}</b></div><div><small>Em prospecção</small><b>${st.contato}</b></div><div><small>Viraram clientes</small><b>${st.clientes}</b></div><div><small>Perdidos ou fechados</small><b>${st.descartados}</b></div><div><small>Avanço</small><b>${st.pct}%</b></div></div>
    ${Object.keys(st.canais).length ? `<h3 style="margin:12px 0 4px;font-size:14px">A abordar por canal</h3><div style="font-size:13px">${Object.entries(st.canais).sort((x, y) => y[1] - x[1]).map(([k, v]) => `<div class="row" style="justify-content:space-between"><span>${esc(k)}</span><b>${v}</b></div>`).join('')}</div>` : ''}
    <p style="color:var(--mute);font-size:12px;margin:8px 0 0">Mapeada em ${new Date(a.em + 'T12:00').toLocaleDateString('pt-BR')}${a.metodo ? ' · ' + esc(a.metodo) : ''}</p>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px"><button class="btn pri" data-amver="${a.id}">Ver os mapeados no mapa</button><button class="mini" data-amren="${a.id}">renomear</button><button class="mini" data-amdel="${a.id}">remover área</button></div>`;
  const tot = As.reduce((acc, a) => { const st = statsArea(a); acc.t += st.total; acc.m += st.mapeados; return acc; }, { t: 0, m: 0 });
  s.innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Áreas mapeadas</h2><button class="btn" id="xAreas" style="padding:4px 10px">✕</button></div>
   <p style="color:var(--soft);font-size:13px;margin-top:6px">${As.length ? `${As.length} área(s) · ${tot.t} pontos · ${tot.m} ainda a abordar. A cor fica mais forte conforme a área é trabalhada.` : 'Nenhuma área ainda. Desenhe um quadrado ou círculo, toque nele e use <b>Marcar como área mapeada</b>.'}</p>
   <div class="amleg"><span><i style="background:#2F7D4E"></i>clientes</span><span><i style="background:#3F6FA8"></i>em prospecção</span><span><i style="background:#9A8F86"></i>perdidos/fechados</span><span><i style="background:var(--sand2,var(--line))"></i>a abordar</span></div>
   ${As.map(a => { const st = statsArea(a); return `<div class="zona ${S.areaSel === a.id ? 'on' : ''}" data-am="${a.id}" style="border-left:4px solid #1baf7a"><div class="row" style="justify-content:space-between"><b>${esc(a.nome)}</b><b>${st.pct}%</b></div>${barra(st)}<small style="color:var(--soft)">${st.mapeados} a abordar · ${st.contato} em prospecção · ${st.clientes} clientes</small>${S.areaSel === a.id ? det(a, st) : ''}</div>`; }).join('')}`;
  $('#xAreas').onclick = () => { S.areasOn = false; $('#bAreas')?.classList.remove('car'); camadaAreas?.clearLayers(); painel(); };
  s.querySelectorAll('[data-am]').forEach(d => d.onclick = e => { if (e.target.closest('button')) return; const a = As.find(x => x.id === d.dataset.am); S.areaSel = S.areaSel === a.id ? null : a.id; if (S.areaSel) mapa.fitBounds(limArea(a), { padding: [40, 40] }); desenharAreas(); });
  s.querySelectorAll('[data-amver]').forEach(b => b.onclick = () => { const a = As.find(x => x.id === b.dataset.amver); S.etapasMapa = new Set(['mapeado', 'visitado', 'negociacao']); document.querySelectorAll('#fEtMenu input').forEach(i => i.checked = S.etapasMapa.has(i.value)); const fb = $('#fEtBtn'); if (fb) fb.textContent = '3 etapas';
    mapa.fitBounds(limArea(a), { padding: [30, 30] }); desenhar(); });
  const salvarA = async lista => { await db.salvarRegra('areas_mapeadas', lista); S.base.regras.areas_mapeadas = lista; desenharAreas(); };
  s.querySelectorAll('[data-amren]').forEach(b => b.onclick = () => { const a = As.find(x => x.id === b.dataset.amren), n = prompt('Nome da área', a.nome); if (!n?.trim()) return; salvarA(As.map(x => x.id === a.id ? { ...x, nome: n.trim() } : x)).catch(erro); });
  s.querySelectorAll('[data-amdel]').forEach(b => b.onclick = () => { const a = As.find(x => x.id === b.dataset.amdel); modal(`<h3>Remover a área "${esc(a.nome)}"?</h3><p style="color:var(--soft)">Só o contorno sai do mapa. Os pontos mapeados continuam cadastrados.</p><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="amDelOk">Remover</button></div>`);
    $('#amDelOk').onclick = () => { fecharModal(); S.areaSel = null; salvarA(As.filter(x => x.id !== a.id)).catch(erro); }; });
}

/* ---- quadrantes da carteira: agrupa os clientes pela proximidade e mede quanto cada grupo compra ---- */
const COR_Q = ['#2a78d6', '#eb6834', '#1baf7a', '#7B4FC0', '#d03b3b', '#B8860B', '#0F9BA8', '#C2508A'];
function agruparQuad(pts, k) {
  // começa pelos pontos mais distantes entre si (resultado estável) e ajusta os centros (k-médias)
  let C = [pts.reduce((a, b) => (b.lat < a.lat ? b : a))];
  while (C.length < k) C.push(pts.reduce((a, b) => Math.min(...C.map(c => km2(b, c))) > Math.min(...C.map(c => km2(a, c))) ? b : a));
  C = C.map(c => ({ lat: c.lat, lng: c.lng })); let A = [];
  for (let it = 0; it < 60; it++) { A = pts.map(x => C.reduce((bi, c, i) => km2(x, c) < km2(x, C[bi]) ? i : bi, 0));
    C = C.map((c, i) => { const g = pts.filter((_, j) => A[j] === i); return g.length ? { lat: g.reduce((a, x) => a + x.lat, 0) / g.length, lng: g.reduce((a, x) => a + x.lng, 0) / g.length } : c; }); }
  return C.map((c, i) => ({ c, g: pts.filter((_, j) => A[j] === i) })).filter(q => q.g.length);
}
const casca = pts => { const p = [...pts].sort((a, b) => a.lng - b.lng || a.lat - b.lat); if (p.length < 3) return p; const cr = (o, a, b) => (a.lng - o.lng) * (b.lat - o.lat) - (a.lat - o.lat) * (b.lng - o.lng);
  const lo = [], hi = []; p.forEach(x => { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], x) <= 0) lo.pop(); lo.push(x); });
  [...p].reverse().forEach(x => { while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], x) <= 0) hi.pop(); hi.push(x); }); return lo.slice(0, -1).concat(hi.slice(0, -1)); };
async function desenharQuad() {
  if (!S.quadPed) { try { S.quadPed = await db.resumoPedidos(); } catch (e) { return erro(e); } }
  const k = S.quadK || 4, desde = Date.now() - 180 * DIA, ped = {}; S.quadPed.forEach(o => { if (new Date(o.criado_em) >= desde) (ped[o.pdv_id] = ped[o.pdv_id] || []).push(o); });
  const cart = S.pdvs.filter(p => p.lat && CART.includes(p.etapa));
  // quem fica muito longe do miolo da carteira (ex.: outra cidade) não entra nos quadrantes
  const med = { lat: [...cart].sort((a, b) => a.lat - b.lat)[cart.length >> 1]?.lat, lng: [...cart].sort((a, b) => a.lng - b.lng)[cart.length >> 1]?.lng };
  const dentro = cart.filter(p => km2(p, med) <= 30), fora = cart.filter(p => km2(p, med) > 30);
  if (dentro.length < k) return toast('Poucos clientes com localização para dividir');
  const est = g => { const os = g.flatMap(p => ped[p.id] || []), fat = os.reduce((a, o) => a + Number(o.valor || 0), 0), c = { lat: g.reduce((a, x) => a + x.lat, 0) / g.length, lng: g.reduce((a, x) => a + x.lng, 0) / g.length };
    return { n: g.length, ativos: g.filter(p => p.etapa === 'ativo').length, compradores: new Set(os.map(o => o.pdv_id)).size, fatMes: fat / 6, pedMes: os.length / 6, ticket: os.length ? fat / os.length : 0, porCliente: g.length ? fat / 6 / g.length : 0,
      raio: Math.max(...g.map(x => km2(x, c))), bairros: [...new Set(g.map(p => p.bairro).filter(Boolean))], cidades: [...new Set(g.map(p => p.cidade).filter(Boolean))], regs: [...new Set(g.map(p => p.regiao).filter(Boolean))], c }; };
  // quem fica fora do miolo vira quadrante próprio quando há 2+ clientes perto entre si (até 25 km), ex.: Minas do Leão + Butiá
  const grupos = []; fora.forEach(p => { const ja = grupos.filter(g => g.some(x => km2(x, p) <= 25)); const novo = [p, ...ja.flat()]; ja.forEach(g => grupos.splice(grupos.indexOf(g), 1)); grupos.push(novo); });
  const extras = grupos.filter(g => g.length >= 2), soltos = grupos.filter(g => g.length < 2).flat();
  const base = agruparQuad(dentro, k).map(q => ({ ...est(q.g), g: q.g })).sort((a, b) => b.fatMes - a.fatMes);
  const ext = extras.map(g => ({ ...est(g), g })).sort((a, b) => b.fatMes - a.fatMes);
  S.quads = [...base, ...ext].map((q, i) => ({ ...q, i, cor: COR_Q[i % COR_Q.length], nome: `Q${i + 1}` }));
  S.quadFora = soltos.length ? { ...est(soltos), g: soltos } : null;
  if (camadaQuad) camadaQuad.clearLayers(); else camadaQuad = L.layerGroup().addTo(mapa);
  S.quads.forEach(q => { const h = casca(q.g);
    if (h.length >= 3) L.polygon(h.map(x => [x.lat, x.lng]), { color: q.cor, weight: 2, fillColor: q.cor, fillOpacity: .12 }).bindTooltip(`${q.nome} · ${q.n} clientes · ${brl(q.fatMes)}/mês`).on('click', () => { S.sel = null; S.quadSel = q.i; painel(); }).addTo(camadaQuad);
    else L.circle([q.c.lat, q.c.lng], { radius: 400, color: q.cor, weight: 2, fillOpacity: .12 }).addTo(camadaQuad);
    L.marker([q.c.lat, q.c.lng], { interactive: false, icon: L.divIcon({ className: '', html: `<div class="qrot" style="--c:${q.cor}">${q.nome}<small>${brl(q.fatMes)}/mês</small></div>`, iconSize: [90, 34], iconAnchor: [45, 17] }) }).addTo(camadaQuad); });
  S.sel = null; painel();
}
function painelQuad(s) {
  s.classList.add('open'); const Q = S.quads, tot = Q.reduce((a, q) => a + q.fatMes, 0) + (S.quadFora?.fatMes || 0);
  const linha = (q, fora) => `<div class="zona ${S.quadSel === q.i && !fora ? 'on' : ''}" ${fora ? '' : `data-q="${q.i}"`} style="border-left:4px solid ${fora ? '#9A8F86' : q.cor}">
    <div class="row" style="justify-content:space-between"><b>${fora ? 'Fora da área' : q.nome} · ${esc(q.cidades.join('/'))}</b><b>${brl(q.fatMes)}<small style="font-weight:400">/mês</small></b></div>
    <div class="qkv"><span><b>${q.n}</b> clientes · <b>${q.ativos}</b> ativos</span><span><b>${dec(q.pedMes)}</b> pedidos/mês</span><span>pedido médio <b>${brl(q.ticket)}</b></span><span><b>${brl(q.porCliente)}</b>/cliente/mês</span><span>raio ${dec(q.raio)} km</span><span>${Math.round(q.fatMes / (tot || 1) * 100)}% do faturamento</span></div>
    <small style="color:var(--mute)">${esc(q.bairros.slice(0, 7).join(', '))}${q.bairros.length > 7 ? '…' : ''}${q.regs.length ? ` · regiões hoje: ${esc(q.regs.join(', '))}` : ''}</small></div>`;
  s.innerHTML = `<button class="btn" style="float:right;padding:4px 10px" id="xQuad">✕</button><h2>Quadrantes da carteira</h2>
   <p style="color:var(--soft);margin-top:0">Clientes da carteira agrupados pela proximidade. Valores pela média dos pedidos dos últimos 6 meses.</p>
   <div class="row" style="gap:6px;margin-bottom:10px"><span style="color:var(--soft);font-size:13px">Quantos quadrantes:</span>${[3, 4, 5].map(n => `<button class="mini ${(S.quadK || 4) === n ? 'on' : ''}" data-qk="${n}">${n}</button>`).join('')}</div>
   ${Q.map(q => linha(q)).join('')}${S.quadFora ? linha(S.quadFora, true) : ''}
   <p style="color:var(--mute);font-size:12px">Toque num quadrante para ver no mapa. Os quadrantes são uma sugestão: as regiões de reposição de hoje não mudam.</p>`;
  $('#xQuad').onclick = () => { S.quad = false; $('#bQuad')?.classList.remove('car'); camadaQuad?.clearLayers(); painel(); };
  s.querySelectorAll('[data-qk]').forEach(b => b.onclick = () => { S.quadK = +b.dataset.qk; S.quadSel = null; desenharQuad(); });
  s.querySelectorAll('[data-q]').forEach(d => d.onclick = () => { const q = Q[+d.dataset.q]; S.quadSel = q.i; mapa.fitBounds(L.latLngBounds(q.g.map(x => [x.lat, x.lng])).pad(0.3)); painelQuad(s); });
}
async function valorMensalClientes() {
  if (!S.rpCache || Date.now() - S.rpCache.t > 5 * 60000) S.rpCache = { t: Date.now(), ls: await db.resumoPedidos() };
  const desde = Date.now() - 180 * DIA, v = {};
  S.rpCache.ls.forEach(o => { if (new Date(o.criado_em) >= desde) v[o.pdv_id] = (v[o.pdv_id] || 0) + (Number(o.valor) || 0) / 6; });
  return v;
}
async function desenharNuvens(enquadrar) {
  let vm; try { vm = await valorMensalClientes(); } catch (e) { return erro(e); }
  if (!S.nuvens || !mapa) return;
  const bons = S.pdvs.filter(p => p.lat && vm[p.id] > 0).map(p => ({ p, v: vm[p.id] }));
  if (!bons.length) { toast('Ainda não há vendas nos últimos 6 meses para calcular o potencial'); return; }
  const R = 2000, CEL = 300, mLat = 1 / 111320, lat0 = bons[0].p.lat, mLng = 1 / (111320 * Math.cos(lat0 * Math.PI / 180));
  const la = bons.map(b => b.p.lat), lo = bons.map(b => b.p.lng);
  const minLa = Math.min(...la) - R * mLat, maxLa = Math.max(...la) + R * mLat, minLo = Math.min(...lo) - R * mLng, maxLo = Math.max(...lo) + R * mLng;
  const cel = [];
  for (let y = minLa; y <= maxLa; y += CEL * mLat) for (let x = minLo; x <= maxLo; x += CEL * mLng) {
    const c = { lat: y + CEL * mLat / 2, lng: x + CEL * mLng / 2 }; let s = 0;
    for (const b of bons) { const d = distM(c, b.p); if (d < R) s += b.v * (1 - d / R); }
    if (s > 0) cel.push({ y, x, c, s });
  }
  const max = Math.max(...cel.map(c => c.s));
  if (!mapa.getPane('nuvens')) { mapa.createPane('nuvens'); mapa.getPane('nuvens').style.zIndex = 350; mapa.getPane('nuvens').style.filter = 'blur(10px)'; mapa.getPane('nuvens').style.pointerEvents = 'none'; }
  if (camadaNuvem) camadaNuvem.clearLayers(); else camadaNuvem = L.layerGroup().addTo(mapa);
  let rend; try { rend = L.canvas({ pane: 'nuvens' }); } catch { rend = L.svg({ pane: 'nuvens' }); }
  const cor = t => t > .66 ? '#C2410C' : t > .4 ? '#EA8A2E' : t > .2 ? '#F2B84B' : '#F7DC8C';
  cel.forEach(k => { const t = k.s / max; if (t < .12) return; L.rectangle([[k.y, k.x], [k.y + CEL * mLat, k.x + CEL * mLng]], { renderer: rend, stroke: false, fillColor: cor(t), fillOpacity: .18 + .55 * t, interactive: false }).addTo(camadaNuvem); });
  // zonas: picos de potencial a pelo menos 1,5 km um do outro
  const zonas = [];
  for (const k of cel.slice().sort((a, b) => b.s - a.s)) { if (zonas.length >= 8 || k.s / max < .25) break; if (zonas.some(z => distM(z.c, k.c) < 1500)) continue; zonas.push({ c: k.c, s: k.s }); }
  zonas.forEach((z, i) => {
    const perto = S.pdvs.filter(p => p.lat && distM(p, z.c) < R);
    z.clientes = perto.filter(p => vm[p.id] > 0).sort((a, b) => vm[b.id] - vm[a.id]); z.vm = vm; z.valor = z.clientes.reduce((a, p) => a + vm[p.id], 0);
    z.prospects = perto.filter(p => ['mapeado', 'visitado', 'negociacao'].includes(p.etapa)); z.inativos = perto.filter(p => p.etapa === 'inativo');
    const cnt = {}; perto.forEach(p => { const b = p.bairro || p.cidade; if (b) cnt[b] = (cnt[b] || 0) + 1; });
    z.nome = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]).join(' / ') || 'Zona ' + (i + 1);
    z.nota = Math.round(z.s / max * 100);
    L.marker([z.c.lat, z.c.lng], { icon: L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17], html: `<div class="zona-pin">Z${i + 1}</div>` }), zIndexOffset: 800 })
      .bindTooltip(`Zona ${i + 1} · ${esc(z.nome)} · potencial ${z.nota}`).on('click', () => { S.sel = null; S.zonaSel = i; painel(); }).addTo(camadaNuvem);
  });
  S.zonas = zonas; S.zonaSel = null;
  zonas.forEach(z => { const cc = {}; S.pdvs.filter(p => p.lat && p.cidade && distM(p, z.c) < 2000).forEach(p => cc[p.cidade] = (cc[p.cidade] || 0) + 1); z.cidade = Object.keys(cc).sort((a, b) => cc[b] - cc[a])[0]; });
  if (!mapa._nuvemClick) { mapa._nuvemClick = true; mapa.on('click', e => { if (!S.nuvens || !S.zonas?.length || marcando) return; let best = -1, bd = 1e9; S.zonas.forEach((z, i) => { const d = distM(z.c, { lat: e.latlng.lat, lng: e.latlng.lng }); if (d < bd) { bd = d; best = i; } }); if (bd < 2000) { S.sel = null; S.zonaSel = best; painel(); } }); }
  if (enquadrar) mapa.fitBounds(L.latLngBounds(bons.map(b => [b.p.lat, b.p.lng])).pad(.1));
  if (!S.sel) painel();
}
// categorias de ponto de venda para extrair no Outscraper
const BUSCAS_PDV = [ // categorias escolhidas (21/11): comida rápida, varejo de bairro, universidade, farmácia, serviços de espera, noite e lojas
  'lanchonete', 'cafeteria', 'café', 'padaria', 'confeitaria', 'doceria', 'pastelaria', 'loja de açaí', 'sorveteria', 'casa de sucos', 'cachorro-quente', 'hamburgueria', 'pizzaria', 'restaurante self-service', 'restaurante', 'praça de alimentação',
  'loja de conveniência', 'minimercado', 'mercado', 'supermercado', 'mercearia', 'armazém', 'hortifruti', 'empório', 'loja de produtos naturais', 'distribuidora de bebidas', 'tabacaria', 'banca de jornal', 'posto de gasolina',
  'universidade', 'cantina', 'copiadora', 'papelaria', 'livraria', 'moradia estudantil', 'escola de idiomas', 'cursinho preparatório',
  'farmácia', 'drogaria', 'barbearia', 'salão de beleza',
  'bar', 'boteco', 'cervejaria', 'sinuca', 'loja de presentes', 'loja de chocolates', 'loja de produtos importados'];
function bairrosZona(z, comCidade) { const cnt = {}, cid = {}; S.pdvs.filter(p => p.lat && p.bairro && distM(p, z.c) < 2000).forEach(p => { const b = p.bairro.trim(); cnt[b] = (cnt[b] || 0) + 1; if (p.cidade) cid[b] = p.cidade; }); const ks = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]); return comCidade ? ks.map(b => [b, cid[b] || z.cidade || 'Porto Alegre']) : ks; }
function painelZonas(s) {
  s.classList.add('open');
  const zs = S.zonas;
  s.innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Nuvens de potencial</h2><button class="btn" id="xZon" style="padding:4px 10px">✕</button></div>
   <p style="color:var(--soft);font-size:13px;margin-top:6px">Calculado pelo que cada cliente comprou por mês nos últimos 6 meses, espalhado num raio de 2 km. Quanto mais forte a cor, mais venda já existe por perto: é onde abrir novos pontos tende a dar certo.</p>
   ${zs.map((z, i) => `<div class="zona ${S.zonaSel === i ? 'on' : ''}" data-z="${i}"><div class="row" style="justify-content:space-between"><b>Z${i + 1} · ${esc(z.nome)}</b><span class="badge" style="background:${z.nota > 66 ? '#C2410C' : z.nota > 40 ? '#EA8A2E' : '#F2B84B'};color:#fff">potencial ${z.nota}</span></div>
     <div class="zkv"><div><small>Vendas no raio</small><b>${brl(z.valor)}/mês</b></div><div><small>Clientes comprando</small><b>${z.clientes.length}</b></div><div><small>Prospects mapeados</small><b>${z.prospects.length}</b></div><div><small>Inativos p/ recuperar</small><b>${z.inativos.length}</b></div></div>
     ${S.zonaSel === i ? (() => { const ll = `${z.c.lat.toFixed(5)}, ${z.c.lng.toFixed(5)}`, bs = bairrosZona(z); return `<div class="zcoord"><div><small>Centro da zona (raio de 2 km)</small><b>${ll}</b></div>
       <div><small>Coordenadas no formato do Outscraper</small><b>@${z.c.lat.toFixed(5)},${z.c.lng.toFixed(5)},14z</b></div>
       <div><small>Bairros dentro da zona</small><b style="font-weight:600">${esc(bs.join(', ') || '—')}</b></div>
       <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px"><button class="mini" data-copia="${ll}">copiar coordenadas</button><button class="mini" data-copia="@${z.c.lat.toFixed(5)},${z.c.lng.toFixed(5)},14z">copiar formato Outscraper</button><button class="mini" data-buscas="${i}">baixar buscas da zona (.txt)</button><a class="mini" target="_blank" rel="noopener" href="https://www.google.com/maps/@${z.c.lat},${z.c.lng},14z">ver no Google Maps ↗</a></div></div>`; })() : ''}
     ${S.zonaSel === i ? `<div style="margin-top:8px;font-size:12.5px">${z.clientes.slice(0, 8).map(p => `<div class="row" style="justify-content:space-between"><span>• ${esc(p.nome)}</span><b>${brl(z.vm[p.id])}/mês</b></div>`).join('')}</div>` : ''}</div>`).join('')}
   <p style="color:var(--mute);font-size:12px">Próximo passo: extrair os pontos dessas zonas no Outscraper e montar o plano de prospecção por zona.</p>`;
  $('#xZon').onclick = () => { S.nuvens = false; $('#bNuvem')?.classList.remove('car'); camadaNuvem?.clearLayers(); painel(); };
  s.querySelectorAll('[data-z]').forEach(d => d.onclick = e => { if (e.target.closest('.zcoord')) return; const i = +d.dataset.z; S.zonaSel = i; mapa.setView([zs[i].c.lat, zs[i].c.lng], 14); painelZonas(s); });
  s.querySelectorAll('[data-copia]').forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copia); toast('Copiado: ' + b.dataset.copia); } catch { prompt('Copie:', b.dataset.copia); } });
  s.querySelectorAll('[data-buscas]').forEach(b => b.onclick = () => { const z = zs[+b.dataset.buscas], bs = bairrosZona(z), cid = z.cidade || 'Porto Alegre';
    const ls = []; BUSCAS_PDV.forEach(t => bs.length ? bairrosZona(z, true).forEach(([bb, cc]) => ls.push(`${t}, ${bb}, ${cc}, RS`)) : ls.push(`${t} perto de ${z.c.lat.toFixed(5)},${z.c.lng.toFixed(5)}`));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([ls.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' })); a.download = `buscas_zona_Z${+b.dataset.buscas + 1}.txt`; document.body.appendChild(a); a.click(); a.remove();
    toast(`${ls.length} buscas da zona Z${+b.dataset.buscas + 1} (${bs.length} bairros × ${BUSCAS_PDV.length} categorias)`); });
}
// prioridade para reativar clientes parados
const PRIOR = { alta: { n: 'Alta', c: '#d03b3b', v: 3 }, media: { n: 'Média', c: '#fab219', v: 2 }, baixa: { n: 'Baixa', c: '#9A8F86', v: 1 } };
const REATIVAR = ['inativo', 'perdido', 'risco', 'revisao'];
const seloPrior = p => REATIVAR.includes(p.etapa) && p.prioridade_reativacao && PRIOR[p.prioridade_reativacao] ? `<span class="badge prior" style="--c:${PRIOR[p.prioridade_reativacao].c}">Reativar · ${PRIOR[p.prioridade_reativacao].n}</span>` : '';
const campoPrior = p => REATIVAR.includes(p.etapa) ? /* só para quem está parado; cliente ativo não mostra */ `<div class="sect prisect"><h3>Prioridade para reativar</h3><div class="prichips">${Object.entries(PRIOR).reverse().map(([k, x]) => `<button type="button" data-prior="${k}" class="${p.prioridade_reativacao === k ? 'on' : ''}" style="--c:${x.c}">${x.n}</button>`).join('')}</div></div>` : '';
function ligarPrior(p, depois) { document.querySelectorAll('[data-prior]').forEach(b => b.onclick = async () => { const v = p.prioridade_reativacao === b.dataset.prior ? null : b.dataset.prior;
  try { await db.atualizarPdv(p.id, { prioridade_reativacao: v }); await atualizarUm(p.id); toast(v ? `Prioridade para reativar: ${PRIOR[v].n}` : 'Prioridade removida'); depois(); }
  catch (e) { erro(/prioridade_reativacao/.test(e.message) ? new Error('Rode o 021_prioridade_reativacao.sql no Supabase') : e); } }); }
// rota entre dois pontos do mapa, pelas ruas (mesmo cálculo do Dia de rota)
const fmtDist = k => k < 1 ? `${Math.round(k * 1000)} m` : `${k.toFixed(k < 10 ? 1 : 0).replace('.', ',')} km`;
function mostrarRotaBox(html, esperando) { const b = $('#rotaBox'); if (!b) return; b.hidden = false; b.classList.toggle('esp', !!esperando);
  b.innerHTML = `<div>${html}</div><button class="btn" id="rbFechar">${esperando ? 'Cancelar' : 'Fechar rota'}</button>`;
  $('#rbFechar').onclick = () => { S.rotaDe = null; S.rotaPar = null; camadaTraco?.clearLayers(); b.hidden = true; }; }
async function tracarRota(deId, paraId) {
  const a = S.pdvs.find(x => x.id === deId), b = S.pdvs.find(x => x.id === paraId); S.rotaDe = null; if (!a || !b) return;
  mostrarRotaBox(`<b>${esc(a.nome)}</b> → <b>${esc(b.nome)}</b> · calculando…`, false);
  const g = await caminhoRuas([[a.lat, a.lng], [b.lat, b.lng]]); camadaTraco.clearLayers();
  const linha = g ? g.coords : [[a.lat, a.lng], [b.lat, b.lng]], km = g ? g.km : km2(a, b) * 1.35;
  L.polyline(linha, { color: '#ffffff', weight: 8, opacity: .9 }).addTo(camadaTraco); L.polyline(linha, { color: '#2a78d6', weight: 5, opacity: .95 }).addTo(camadaTraco);
  [[a, 'A'], [b, 'B']].forEach(([p, t]) => L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', html: `<div class="rpin" style="background:#2a78d6">${t}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }), zIndexOffset: 2000 }).addTo(camadaTraco));
  mapa.fitBounds(L.latLngBounds(linha).pad(0.2));
  mostrarRotaBox(`<b>${esc(a.nome)}</b> → <b>${esc(b.nome)}</b><br><span class="rbn">${fmtDist(km)}</span>${g ? ` · ~${Math.round(g.min)} min de carro` : ' · estimativa em linha reta (sem conexão com o mapa de ruas)'}`, false);
}
const km2 = (a, b) => { const R = 6371, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lng - a.lng) * r; const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
function painel() {
  const s = $('#side'); if (!s) return;
  const antes = s.classList.contains('open'); setTimeout(() => { if (mapa && s.classList.contains('open') !== antes) mapa.invalidateSize(); }, 0);
  const p = S.pdvs.find(x => x.id === S.sel);
  if (!(S.modoPend && !p)) document.getElementById('pendPill')?.remove();
  if (!p && S.modoPend) return listaPendentes(s);
  if (!p && S.areasOn) return painelAreas(s);
  if (!p && S.quad && S.quads) return painelQuad(s);
  if (!p && S.nuvens && S.zonas) return painelZonas(s);
  if (!p) { s.classList.remove('open'); s.innerHTML = `<div class="empty"><b>Selecione um ponto no mapa.</b><br>A cor mostra a etapa do funil.<br><br><b>+ Cadastrar ponto</b>: pela sua localização, marcando no mapa ou colando o link do Google Maps.<br><b>Reposições pendentes</b>: mostra quem precisa de reposição hoje ou está atrasado.</div>`; return; }
  s.classList.add('open');
  const podeComprar = p.etapa !== 'perdido' && !repoe(p);
  // abre a ficha do lugar no Google (nome + endereço, buscando em volta da coordenada), não só o ponto
  const gm = /^https?:\/\/(www\.)?(google\.[a-z.]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps)/.test(p.link_maps || '') ? p.link_maps
    : p.lat ? `https://www.google.com/maps/search/${encodeURIComponent([p.nome, p.endereco ? limparRua(p.endereco) : null, p.cidade].filter(Boolean).join(', '))}/@${p.lat},${p.lng},18z` : null;
  s.innerHTML = `<button class="btn" style="float:right;padding:4px 10px" id="xSide">✕</button>${p.lat ? `<button class="btn" style="float:right;padding:4px 10px;margin-right:6px" id="bTraco">🧭 Traçar rota</button>` : ''}
  <small style="color:var(--mute)">${esc(p.canal || '')} · ${esc(p.cidade || '')}</small><h2>${esc(p.nome)}</h2>${p.contato_nome ? `<div style="color:var(--soft)">Contato: <b>${esc(p.contato_nome)}</b>${p.contato_telefone ? ' · ' + esc(p.contato_telefone) : ''}</div>` : ''}
  <div class="badges"><span class="badge st" style="background:${etapa(p.etapa).c}">${etapa(p.etapa).n}</span>${p.classe ? `<span class="badge">Classe ${p.classe}</span>` : ''}<span class="badge">${p.regiao || '—'} · ${esc(regNome(p.regiao))}</span>${p.expositor_id ? `<span class="badge">Expositor ${esc(expo(p.expositor_id).nome)}</span>` : ''}${seloPrior(p)}</div>
  ${campoPrior(p)}
  ${janelaTxt(p) || p.melhor_horario ? `<div style="margin-top:8px;font-size:13px">🕘 <b>${esc(janelaTxt(p) || '')}</b>${p.melhor_horario ? `${janelaTxt(p) ? ' · ' : ''}${esc(p.melhor_horario)}` : ''}</div>` : ''}
  ${caixaComentario(p)}
  ${caixaEsteira(p)}
  <div class="sect"><h3>Potencial</h3><div class="stars">${[1, 2, 3, 4, 5].map(i => `<button data-pot="${i}" class="${i <= (p.potencial || 0) ? 'on' : ''}">★</button>`).join('')}</div></div>
  <div class="sect" id="sPeds"><h3>Últimos pedidos</h3><small style="color:var(--mute)">carregando…</small></div>
  ${ultimos6(p)}
  ${p.cadencia_efetiva ? `<div class="sect"><h3>Reposição</h3><div class="kv" style="margin:0 0 8px"><div><small>Próxima</small><b>${dstr(agendadoRota(p) ? agendadoRota(p) + 'T12:00' : p.proxima_reposicao)}</b><small>${prazoTxt(p)}</small></div><div><small>Rota</small><b>${p.regiao || '—'} · ${DIAS[(S.base.regioes.find(r => r.codigo === p.regiao) || {}).dia_rota] || '—'}</b><small>${esc(regNome(p.regiao))}</small></div></div>
   <div class="row"><span>Repor a cada</span><select id="sCad"><option value="">padrão da etapa (${cadPadrao()[p.etapa] || '—'} dias)</option>${[7, 10, 14, 21, 28, 30].map(d => `<option value="${d}" ${p.cadencia_dias === d ? 'selected' : ''}>${d} dias</option>`).join('')}</select></div>
   <p style="color:var(--soft);margin:8px 0 0">Condição: <b>${esc(p.condicao || '—')}</b> · pedido mínimo ${brl(p.pedido_minimo)}</p></div>` : ''}
  <div class="sect"><h3>Etapa do funil</h3><select id="sEt" style="width:100%">${ETAPAS.map(e => `<option value="${e.k}" ${e.k === p.etapa ? 'selected' : ''}>${e.n}</option>`).join('')}</select></div>
  ${p.observacao ? `<div class="sect"><h3>Observação</h3><div style="color:var(--soft)">${esc(p.observacao)}</div></div>` : ''}
  <div class="actions">
   ${botoesRota(p, 'b')}
   ${repoe(p) ? `<button class="btn pri" style="font-size:15px;padding:11px" id="bRepor">Repor (contar o expositor) →</button>` : ''}
   ${podeComprar ? `<button class="btn car" style="font-size:15px;padding:11px" id="bComprar">Registrar venda →</button>` : ''}
   <button class="btn ${podeComprar ? '' : 'pri'}" id="bVisita">Registrar visita de prospecção</button>
   <button class="btn" id="bPerfil">Abrir perfil do negócio</button>
   ${gm ? `<a class="btn" href="${gm}" target="_blank" rel="noopener">Abrir no Google Maps ↗</a>` : ''}
   ${p.etapa === 'mapeado' ? `<button class="btn" id="bExMapa" style="color:#B8402A">Excluir do mapa</button>` : ''}</div>`;
  $('#bPerfil').onclick = () => abrirPerfil(p.id);
  if ($('#bExMapa')) $('#bExMapa').onclick = () => excluirDoMapa(p, () => { S.sel = null; desenhar(); painel(); });
  if ($('#bTraco')) $('#bTraco').onclick = () => { S.rotaDe = p.id; camadaTraco?.clearLayers(); mostrarRotaBox(`<b>${esc(p.nome)}</b> → toque no ponto de destino`, true); };
  $('#xSide').onclick = () => { S.sel = null; desenhar(); painel(); };
  db.ultimosPedidos(p.id, 500).then(todos => { const el = $('#sPeds'); if (!el || S.sel !== p.id) return; const ls = todos.slice(0, 5);
    el.insertAdjacentHTML('beforebegin', fluxoPedidos(todos, true));
    el.innerHTML = `<h3>Últimos pedidos</h3>${ls.length ? `<table class="peds">${ls.map(o => `<tr><td>${new Date(o.criado_em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })}</td><td><small style="color:var(--mute)">nº ${esc(o.bling_pedido_id || o.numero)}${o.tipo === 'abertura' ? ' · abertura' : ''}</small></td><td style="text-align:right"><b>${brl(o.valor)}</b></td></tr>`).join('')}</table>` : '<small style="color:var(--mute)">Nenhum pedido ainda.</small>'}`; }).catch(() => { const el = $('#sPeds'); if (el) el.remove(); });
  s.querySelectorAll('[data-pot]').forEach(b => b.onclick = () => salvarPdv(p.id, { potencial: +b.dataset.pot }, 'Potencial atualizado'));
  $('#sEt').onchange = e => mudarEtapa(p.id, e.target.value, () => { desenhar(); painel(); });
  if ($('#sCad')) $('#sCad').onchange = e => salvarPdv(p.id, { cadencia_dias: e.target.value ? +e.target.value : null }, 'Frequência atualizada');
  if ($('#bRota')) $('#bRota').onclick = () => porNaRotaHoje(p.id, false); if ($('#bRotaDia')) $('#bRotaDia').onclick = () => escolherDiaRota(p.id);
  if ($('#bReat')) $('#bReat').onclick = async () => { await porNaRotaHoje(p.id, true); desenhar(); painel(); };
  if ($('#bRepor')) $('#bRepor').onclick = () => { S.contando = p.id; S.repVolta = { aba: 'mapa', id: p.id }; irPara('reposicao'); };
  if ($('#bComprar')) $('#bComprar').onclick = () => { S.abPdv = p.id; S.vendaVolta = { aba: 'mapa', id: p.id }; irPara('abertura'); };
  $('#bVisita').onclick = () => visitaRapida(p);
  ligarPrior(p, () => { desenhar(); painel(); });
  ligarComentario(() => painel());
  s.querySelectorAll('[data-rev]').forEach(b => b.onclick = () => revisar(p, b.dataset.rev));
}
// depois de salvar CNPJ/IE/endereço: cria ou completa o cliente no Bling (para pedido e nota saírem sem ir ao Bling)
function sincronizarNoBling(id, avisar = true) { const p = S.pdvs.find(x => x.id === id); if (!p || !cnpjValido(p.cnpj)) return Promise.resolve();
  return db.bling('sincronizar_cliente', { pdv_id: id }).then(r => { if (avisar && r?.mudou !== false) toast(r?.criado ? 'Cliente criado no Bling com os dados fiscais ✓' : 'Cliente atualizado no Bling ✓'); })
    .catch(e => { if (!/desconhecida|unknown/i.test(e.message)) toast('Bling: cliente não atualizado: ' + msgBling(e)); }); }
async function atualizarUm(id) { const n = await db.carregarPdv(id); estimarUm(n); const i = S.pdvs.findIndex(x => x.id === id); if (i >= 0) S.pdvs[i] = n; else S.pdvs.push(n); if (S.aba === 'mapa' && !S.prosp) { desenhar(); painel(); } }
async function salvarPdv(id, patch, msg) { try { await db.atualizarPdv(id, patch); await atualizarUm(id); toast(msg); if (S.aba !== 'mapa') irPara(S.aba); } catch (e) { erro(e); } }
async function revisar(p, acao) {
  if (acao === 'retirar') return salvarPdv(p.id, { etapa: 'inativo' }, 'Expositor recolhido: PDV foi para Inativo');
  const hoje = new Date().toISOString().slice(0, 10);
  salvarPdv(p.id, { etapa: 'avaliacao', avaliacao_inicio: hoje, observacao: [p.observacao, (acao === 'preco' ? 'Preço renegociado' : 'Pedido mínimo aumentado') + ' em ' + dstr(new Date())].filter(Boolean).join(' · ') }, 'Nova avaliação iniciada');
}

/* ---------- cadastro ---------- */
const ETAPAS_CAD = ['mapeado', 'visitado', 'negociacao', 'avaliacao', 'ativo'];
function abrirCadastro(loc, etapaIni) {
  let pos = loc; if (etapaIni !== undefined) S.cadEtapa = etapaIni; const et0 = ETAPAS_CAD.includes(S.cadEtapa) ? S.cadEtapa : 'mapeado';
  modal(`<h3>${et0 === 'mapeado' ? 'Novo ponto de venda' : 'Novo negócio'}</h3>
  <label class="chkcomp" style="margin-top:4px"><input type="checkbox" id="cCF"> 🙋 <b>Consumidor final</b> <small style="color:var(--mute)">(pessoa física: só nome e contato; localização, CPF e o resto ficam opcionais)</small></label>
  <label>Status</label><select id="cEt">${ETAPAS_CAD.map(k => `<option value="${k}" ${k === et0 ? 'selected' : ''}>${esc(etapa(k).n)}</option>`).join('')}</select>
  <div id="cLocBox"><label>Link do Google Maps</label><input id="cLink" placeholder="Cole o link do lugar no Google Maps">
  <div class="linkmsg" id="cMsg"></div>
  <label>ou Endereço</label><div class="row" style="gap:6px"><input id="cEnd" placeholder="Rua, número" style="flex:1"><button class="btn" id="cBuscaEnd">📍 Localizar</button></div>
  <div class="row" style="margin-top:8px"><button class="btn" id="cGps" style="flex:1">Usar minha localização</button><button class="btn" id="cMarcar" style="flex:1">Marcar no mapa</button></div></div>
  <label id="cNomeL">Nome fantasia</label><input id="cNome">
  <div id="cCpfBox" hidden><label>CPF <small style="color:var(--mute)">(opcional; precisa se pedir nota)</small></label><input id="cCpf" inputmode="numeric" placeholder="só números"></div>
  <div id="cPjBox">${campoEmpresa('c')}
  <label>Canal</label>${campoCanal('cCanal', 'Minimercado')}</div>
  ${campoContato()}
  <div class="row"><div style="flex:1"><label>Bairro</label><input id="cBairro"></div><div style="flex:1"><label>Cidade</label><input id="cCidade"></div></div>
  <div id="cPjBox2"><label>Potencial (1 a 5)</label>${campoPot('cPot')}
  <label>Melhor horário para visita</label>${campoJanela('cj', {})}<input id="cHor" placeholder="Observação do horário (opcional)" style="width:100%;margin-top:6px"></div>
  <label>Observação</label><textarea id="cObs" rows="2" placeholder="Quem decide, espaço no caixa…"></textarea>
  <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="cSalvar">Salvar no funil</button></div>`);
  ligarCanal('cCanal'); ligarEmpresa('c', 'cNome'); ligarJanela('cj');
  // CNPJ buscado: oferece o endereço da Receita como localização (o ponto pode ser outra loja da rede, longe de onde você está)
  let endCnpj = null, usouCnpj = false;
  const capC = x => String(x || '').toLowerCase().replace(/(^|\s)\S/g, m => m.toUpperCase());
  const usarEndCnpj = async () => { if (!endCnpj) return; const e = endCnpj; msg('Localizando o endereço do CNPJ…', true);
    let g = await geocodificar(`${e.rua}${e.num ? ', ' + e.num : ''} - ${e.bairro || ''} - ${e.cidade}/${e.uf}`).catch(() => null);
    if ((!g || g.precisao === 'cidade') && e.cep) g = (await geocodificar(`${e.cep} - ${e.cidade}/${e.uf}`).catch(() => null)) || g;
    if (!g) return msg('Não achei o endereço do CNPJ no mapa. Use "Marcar no mapa" ou o link do Google.', false);
    pos = [g.lng, g.lat]; posGps = false; usouCnpj = true; rua = e.rua + (e.num ? ', ' + e.num : ''); $('#cEnd').value = rua; $('#cBairro').value = e.bairro || g.bairro || ''; $('#cCidade').value = e.cidade || g.cidade || '';
    const z = regiaoDe(g.lng, g.lat); msg(`🏢 Localização pelo endereço do CNPJ${g.precisao === 'exata' ? '' : ' (aproximada: confira o pino depois)'}: ${esc(rua)} · ${esc(e.bairro || '')} · ${esc(e.cidade)}/${esc(e.uf)} · região ${z ? z + ' · ' + esc(regNome(z)) : '—'}`, true); $('#cEndCnpj')?.remove(); };
  document.removeEventListener('cnpj-encontrado', window._cadCnpj);
  window._cadCnpj = e => { const j = e.detail; if (j._pre !== 'c' || !$('#cNome')) return;
    const r0 = [j.descricao_tipo_de_logradouro, j.logradouro].filter(Boolean).join(' ').trim(); if (!r0 || !j.municipio) return;
    endCnpj = { rua: abreviarRua(r0), num: j.numero && !/^s\/?n$/i.test(j.numero) ? String(j.numero) : '', bairro: capC(j.bairro), cidade: capC(j.municipio), uf: j.uf || 'RS', cep: soDig(j.cep).length === 8 ? soDig(j.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2') : '' };
    const txt = `${endCnpj.rua}${endCnpj.num ? ', ' + endCnpj.num : ''} · ${endCnpj.bairro} · ${endCnpj.cidade}/${endCnpj.uf}${endCnpj.cep ? ' · ' + endCnpj.cep : ''}`;
    $('#cEndCnpj')?.remove();
    if (!pos) { usarEndCnpj(); return; }
    $('#cLocBox').insertAdjacentHTML('afterend', `<div id="cEndCnpj" class="esteira" style="margin-top:8px"><div>🏢 <b>Endereço do CNPJ:</b> ${esc(txt)}</div><div class="row" style="margin-top:8px;gap:8px;flex-wrap:wrap"><button class="btn pri" id="cUsaCnpj" type="button">Usar este endereço</button><button class="btn" id="cMantem" type="button">Manter a localização atual</button></div></div>`);
    $('#cUsaCnpj').onclick = usarEndCnpj; $('#cMantem').onclick = () => { usouCnpj = false; $('#cEndCnpj').remove(); msg('📍 O pino fica na localização atual; o endereço do cadastro (e da nota) é o do CNPJ.', true); }; };
  document.addEventListener('cnpj-encontrado', window._cadCnpj);
  // consumidor final: esconde o que é de ponto de venda; salvar já abre a venda
  const ehCF = () => $('#cCF').checked;
  $('#cCF').onchange = () => { const cf = ehCF(); $('#cLocBox').hidden = cf; $('#cPjBox').hidden = cf; $('#cPjBox2').hidden = cf; $('#cCpfBox').hidden = !cf; $('#cNomeL').textContent = cf ? 'Nome do cliente' : 'Nome fantasia'; $('#cSalvar').textContent = cf ? 'Salvar e gerar a venda' : 'Salvar no funil'; };
  const msg = (t, okk) => { const m = $('#cMsg'); m.style.display = 'block'; m.style.background = okk ? 'var(--bg-ok)' : 'var(--bg-warn)'; m.style.color = okk ? '#1F5A37' : '#7A4A16'; m.innerHTML = t; };
  let rua = '', linkG = null;
  let posGps = false;
  const marcarPos = async (lng, lat, origem) => { pos = [lng, lat]; posGps = origem === 'do aparelho'; msg(`Localização ${origem}: ${lat.toFixed(5)}, ${lng.toFixed(5)} · buscando endereço…`, true);
    const g = await geoReverso(lat, lng); rua = g.rua;
    if (g.cidade) $('#cCidade').value = g.cidade; if (g.bairro && !$('#cBairro').value) $('#cBairro').value = g.bairro;
    const z = regiaoDe(lng, lat);
    msg(`Localização ${origem}: ${g.rua ? esc(g.rua) + ', ' : ''}${esc(g.bairro ? g.bairro + ', ' : '')}${esc(g.cidade || '')} · região ${z ? z + ' · ' + esc(regNome(z)) : esc(g.cidade || '—')}`, true); };
  if (pos) marcarPos(pos[0], pos[1], 'marcada no mapa');
  $('#cLink').oninput = () => {
    const u = $('#cLink').value.trim(); if (!u) return;
    const m = u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || u.match(/[?&](?:q|query|ll)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
    const nm = u.match(/\/place\/([^\/@]+)/);
    if (m) { linkG = /google\.[a-z.]+\/maps/.test(u) ? u.split('?')[0] : null; marcarPos(+m[2], +m[1], 'encontrada no link'); if (nm && !$('#cNome').value) $('#cNome').value = decodeURIComponent(nm[1].replace(/\+/g, ' ')); return; }
    if (/maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs/.test(u)) { msg('Link do celular: abrindo no Google Maps…', true);
      db.bling('resolver_link', { url: u.match(/https?:\/\/\S+/)?.[0] || u }).then(r => { if ($('#cLink').value.trim() !== u) return; if (r?.lat == null) return msg('O Google não devolveu a localização desse link. Use "Usar minha localização" ou o endereço.', false);
        linkG = r.url.split('?')[0]; marcarPos(+r.lng, +r.lat, 'encontrada no link'); if (r.nome && !$('#cNome').value) $('#cNome').value = r.nome; }).catch(e => msg('Não consegui abrir o link: ' + esc(e.message), false)); return; }
    msg('Não encontrei a localização nesse link.', false);
  };
  $('#cGps').onclick = () => { if (!navigator.geolocation) return msg('Este aparelho não informa a localização.', false); msg('Buscando localização…', true); navigator.geolocation.getCurrentPosition(g => marcarPos(g.coords.longitude, g.coords.latitude, 'do aparelho'), () => msg('Não foi possível pegar a localização. Verifique a permissão do navegador.', false), { enableHighAccuracy: true, timeout: 15000 }); };
  $('#cMarcar').onclick = () => { fecharModal(); if (S.aba !== 'mapa') irPara('mapa'); marcando = true; $('#hint').style.display = 'block'; };
  // endereço digitado livremente: localiza no mapa e mantém o texto que a pessoa escreveu
  const buscaEnd = async () => { const end = $('#cEnd').value.trim(); if (!end) return msg('Escreva a rua e o número.', false);
    msg('Localizando o endereço…', true); const cid = $('#cCidade').value.trim(), bai = $('#cBairro').value.trim();
    const g = await geocodificar(`${end}${bai ? ' - ' + bai : ''} - ${cid || 'Porto Alegre'}/RS`).catch(() => null);
    if (!g) return msg('Não achei esse endereço. Confira a rua e a cidade, ou use "Marcar no mapa".', false);
    pos = [g.lng, g.lat]; rua = end; if (g.cidade && !cid) $('#cCidade').value = g.cidade; if (g.bairro && !bai) $('#cBairro').value = g.bairro;
    const z = regiaoDe(g.lng, g.lat);
    msg(`Endereço localizado${g.precisao === 'exata' ? '' : g.precisao === 'rua' ? ' (pela rua, confira o pino depois)' : ' (só pela cidade: use Marcar no mapa)'}: ${esc(end)}, ${esc(g.bairro || '')} ${esc(g.cidade || '')} · região ${z ? z + ' · ' + esc(regNome(z)) : '—'}`, g.precisao !== 'cidade'); };
  $('#cBuscaEnd').onclick = buscaEnd; $('#cEnd').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); buscaEnd(); } };
  $('#cSalvar').onclick = async () => {
    const cf = ehCF();
    if (cf) return salvarCF();
    if (!pos && $('#cEnd').value.trim()) await buscaEnd();
    if (!pos) return msg('Informe a localização: link, endereço, localização do aparelho ou marcar no mapa.', false);
    const nome = $('#cNome').value.trim(); if (!nome) return msg('Coloque o nome do estabelecimento.', false);
    const dup = posGps ? duplicado(nome) : duplicado(nome, pos[1], pos[0]); // pela localização do aparelho: só avisa se já existe com o mesmo nome
    // já tem algo mapeado ali (o mapa às vezes marca outro estabelecimento no mesmo ponto): vale sempre o que você está lançando;
    // você escolhe se o mapeado sai (é este mesmo lugar) ou fica (é outro negócio)
    if (dup && !$('#cSalvar').dataset.forca) {
      const soMapa = dup.etapa === 'mapeado' && !(dup.ultima_prospeccao || dup.ultima_visita || dup.contato_id || dup.acao_data), mesmoNome = norm(dup.nome) === norm(nome);
      msg(`<div>Já existe <b>${esc(dup.nome)}</b> (${etapa(dup.etapa).n}) ${mesmoNome ? 'com esse nome' : 'nesse mesmo lugar'}. O cadastro novo vai com o nome <b>${esc(nome)}</b> e os dados que você preencheu.</div>
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px">${soMapa ? `<button class="btn pri" type="button" id="cDupTroca">Salvar e tirar "${esc(dup.nome)}" do mapa</button>` : ''}<button class="btn ${soMapa ? '' : 'pri'}" type="button" id="cDupNovo">Salvar e manter os dois</button><button class="btn" type="button" id="cAbrirDup">Abrir ${esc(dup.nome)}</button></div>
        ${soMapa ? '' : `<small style="color:var(--mute)">${esc(dup.nome)} já tem histórico, por isso não dá para tirar daqui.</small>`}`, false);
      $('#cAbrirDup').onclick = () => { fecharModal(); abrirPerfil(dup.id); };
      $('#cDupNovo').onclick = () => { $('#cSalvar').dataset.forca = 1; $('#cSalvar').click(); };
      if ($('#cDupTroca')) $('#cDupTroca').onclick = () => { $('#cSalvar').dataset.forca = 1; $('#cSalvar').dataset.tirar = dup.id; $('#cSalvar').click(); };
      return; }
    $('#cSalvar').disabled = true;
    try {
      if (endCnpj) { rua = endCnpj.rua + ', ' + (endCnpj.num || 'S/N'); $('#cBairro').value = endCnpj.bairro || $('#cBairro').value; $('#cCidade').value = endCnpj.cidade || $('#cCidade').value; } // o endereço da nota é o do CNPJ; o pino fica onde você escolheu
      const cidade = $('#cCidade').value.trim() || null;
      const contato_id = await contatoDoForm(nome);
      const etC = $('#cEt').value || 'mapeado'; S.cadEtapa = null;
      const n = await db.criarPdv({ contato_id, etapa: etC, ...(etC === 'avaliacao' ? { avaliacao_inicio: hojeISO() } : {}), geo_precisao: 'exata', nome, ...lerEmpresa('c'), ...(endCnpj ? { numero: endCnpj.num || 'S/N', uf: endCnpj.uf, ...(endCnpj.cep ? { cep: endCnpj.cep } : {}) } : {}), canal: lerCanal('cCanal'), endereco: rua || $('#cEnd').value.trim() || null, bairro: $('#cBairro').value.trim() || null, cidade, lng: pos[0], lat: pos[1], ...(linkG ? { link_maps: linkG } : {}), regiao: await garantirRegiao(pos[0], pos[1], cidade), potencial: +$('#cPot').value, observacao: $('#cObs').value.trim() || null, melhor_horario: $('#cHor').value.trim() || null, ...lerJanela('cj'), origem: $('#cLink').value ? 'link_maps' : 'manual', link_maps: $('#cLink').value.trim() || null, criado_por: S.eu.id });
      const tirar = $('#cSalvar')?.dataset.tirar; fecharModal(); await atualizarUm(n.id);
      if (tirar) { try { await db.excluirPdv(tirar); S.pdvs = S.pdvs.filter(x => x.id !== tirar); toast('Cadastrado; o mapeado antigo saiu do mapa'); } catch (e) { toast('Cadastrado, mas não consegui tirar o mapeado antigo: ' + e.message); } }
      await garantirCep(n.id).catch(() => { }); sincronizarNoBling(n.id); S.sel = n.id; if (S.aba === 'mapa') { desenhar(); painel(); } if (S.aba === 'abertura') { S.abPdv = n.id; telaAbertura(); } if (S.aba === 'carteira') telaCarteira(); toast(nome + ' entrou no funil como ' + etapa(etC).n);
    } catch (e) { erro(e); $('#cSalvar').disabled = false; }
  };
  // consumidor final: só o nome é obrigatório; sem localização não aparece no mapa, mas vende e vai para o Bling
  const salvarCF = async () => {
    const nome = $('#cNome').value.trim(); if (!nome) { $('#cMsg').style.display = 'block'; $('#cMsg').style.background = 'var(--bg-warn)'; $('#cMsg').innerHTML = 'Coloque o nome do cliente.'; $('#cNome').focus(); return; }
    const cpf = $('#cCpf').value.replace(/\D/g, ''); if (cpf && cpf.length !== 11) return toast('CPF tem 11 números');
    const dup = S.pdvs.find(x => x.consumidor_final && x.nome.trim().toLowerCase() === nome.toLowerCase());
    if (dup && !$('#cSalvar').dataset.forca) { toast(`Já existe o consumidor final ${dup.nome}. Toque em Salvar de novo para cadastrar mesmo assim.`); $('#cSalvar').dataset.forca = 1; return; }
    $('#cSalvar').disabled = true;
    try { const cidade = $('#cCidade').value.trim() || null, contato_id = await contatoDoForm(nome), etC = $('#cEt').value || 'mapeado'; S.cadEtapa = null;
      const n = await db.criarPdv({ contato_id, etapa: etC, consumidor_final: true, nome, canal: 'Consumidor final', ...(cpf ? { cnpj: cpf } : {}), endereco: $('#cEnd').value.trim() || null, bairro: $('#cBairro').value.trim() || null, cidade,
        ...(pos ? { lng: pos[0], lat: pos[1], geo_precisao: 'exata', regiao: await garantirRegiao(pos[0], pos[1], cidade) } : {}), observacao: $('#cObs').value.trim() || null, criado_por: S.eu?.id });
      fecharModal(); await atualizarUm(n.id); S.sel = n.id; S.abPdv = n.id; toast(nome + ' cadastrado como consumidor final'); irPara('abertura'); }
    catch (e) { erro(e); $('#cSalvar').disabled = false; }
  };
}

/* ---------- prospects (OpenStreetMap) ---------- */
const OSM_TAGS = {
  Padaria: ['shop=bakery', 'shop=pastry', 'shop=confectionery'], Minimercado: ['shop=supermarket', 'shop=general', 'shop=deli'],
  Fruteira: ['shop=greengrocer'], 'Conveniência': ['shop=convenience', 'amenity=fuel'], Cafeteria: ['amenity=cafe'],
  Cantina: ['amenity=school', 'amenity=university', 'amenity=college'], Lancheria: ['amenity=fast_food'] };
function buscarProspects() {
  modal(`<h3>Buscar prospects na área do mapa</h3><p style="color:var(--soft);margin:0">Procura no OpenStreetMap os estabelecimentos do canal na área que está aparecendo no mapa e mostra os que ainda não estão no funil.</p>
  <label>Canal</label><select id="sCanal">${Object.keys(OSM_TAGS).map(c => `<option>${c}</option>`).join('')}</select>
  <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn car" id="sGo">Buscar</button></div>`);
  $('#sGo').onclick = async () => {
    const canal = $('#sCanal').value, b = mapa.getBounds();
    if ((b.getNorth() - b.getSouth()) * (b.getEast() - b.getWest()) > 0.01) { toast('Aproxime mais o mapa (um ou dois bairros) para buscar.'); return; }
    const bb = `${b.getSouth()},${b.getWest()},${b.getNorth()},${b.getEast()}`;
    const q = `[out:json][timeout:25];(${OSM_TAGS[canal].map(t => { const [k, v] = t.split('='); return `nwr["${k}"="${v}"](${bb});`; }).join('')});out center 80;`;
    $('#sGo').disabled = true; $('#sGo').textContent = 'Buscando…';
    try {
      const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      const j = await r.json(); fecharModal();
      const perto = (la, lo) => S.pdvs.some(p => p.lat && Math.abs(p.lat - la) < 0.0004 && Math.abs(p.lng - lo) < 0.0004);
      S.sugestoes = j.elements.map(e => ({ nome: e.tags?.name, lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon, canal, rua: [e.tags?.['addr:street'], e.tags?.['addr:housenumber']].filter(Boolean).join(', '), bairro: e.tags?.['addr:suburb'] || '' }))
        .filter(s => s.nome && s.lat && !perto(s.lat, s.lng));
      camadaSug.clearLayers();
      S.sugestoes.forEach((s, i) => L.marker([s.lat, s.lng], { icon: pino('#D08A3C', .9, true) })
        .bindPopup(`<b>${esc(s.nome)}</b><br>${esc(s.canal)}${s.rua ? ' · ' + esc(s.rua) : ''}<br><button class="btn pri" style="margin-top:6px" onclick="addSug(${i})">Adicionar ao funil</button>`).addTo(camadaSug));
      toast(S.sugestoes.length ? `${S.sugestoes.length} prospects encontrados. Toque num ponto tracejado para adicionar.` : 'Nenhum prospect novo nessa área para esse canal.');
    } catch (e) { erro(e); $('#sGo').disabled = false; }
  };
}
window.addSug = async i => {
  const s = S.sugestoes[i]; if (!s) return;
  const dup = duplicado(s.nome, s.lat, s.lng); if (dup) { mapa.closePopup(); toast(`Já existe ${dup.nome} no funil (${etapa(dup.etapa).n}).`); return; }
  S.sugestoes[i] = null;
  try { const g = await geoReverso(s.lat, s.lng); const n = await db.criarPdv({ nome: s.nome, canal: s.canal, endereco: s.rua || g.rua || null, bairro: s.bairro || g.bairro || null, cidade: g.cidade || null, ...(g.cep ? { cep: g.cep } : {}), ...(g.uf ? { uf: g.uf } : {}), lat: s.lat, lng: s.lng, regiao: await garantirRegiao(s.lng, s.lat, g.cidade), potencial: 3, origem: 'sugestao', criado_por: S.eu.id });
    mapa.closePopup(); S.sugestoes[i] = null; await atualizarUm(n.id); S.sel = n.id; desenhar(); painel(); toast(s.nome + ' adicionado ao funil'); } catch (e) { erro(e); }
};

/* =================== funil =================== */
const PROSP = ['mapeado', 'visitado', 'negociacao', 'perdido'];
const CART = ['consignado', 'avaliacao', 'ativo', 'risco', 'revisao', 'inativo'];
// dados fundamentais do cliente: cargo do contato, nome da pessoa, telefone e e-mail
function faltaContato(p) {
  if (!CART.includes(p.etapa)) return [];
  const c = S.contatos.find(x => x.id === p.contato_id) || {};
  const semPessoa = !c.nome || (/sem pessoa de contato/.test(c.observacao || '') && [c.empresa, p.nome].some(e => e && norm(e) === norm(c.nome)));
  return [semPessoa && 'pessoa de contato', !c.cargo && 'cargo', !(c.telefone || c.whatsapp || p.telefone) && 'telefone', !c.email && 'e-mail'].filter(Boolean);
}
const avisoContato = (p, curto) => { const f = faltaContato(p); return f.length ? `<span class="aviso-ct" title="Faltam dados do contato: ${f.join(', ')}">⚠️ ${curto ? 'Falta ' : 'Faltam dados: '}${f.join(', ')}</span>` : ''; };
const MOTIVOS = ['Sem potencial', 'Preço', 'Sem espaço', 'Concorrente', 'Dono não decide', 'Sem interesse', 'Outro'];
const ymd = x => !x ? '' : typeof x === 'object' && x.toISOString ? x.toISOString().slice(0, 10) : String(x).slice(0, 10);
const hojeISO = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const isoDe = d => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const diasNaEtapa = p => p.etapa_desde ? Math.floor((Date.now() - new Date(p.etapa_desde)) / DIA) : null;
function chipAcao(p) {
  if (!p.acao_data) return PROSP.slice(0, 3).includes(p.etapa) ? '<span class="chip-acao sem">sem próxima ação</span>' : '';
  const h = hojeISO(), d = ymd(p.acao_data), cls = d < h ? 'atrasada' : d === h ? 'hoje' : '';
  return `<span class="chip-acao ${cls}" title="${esc(p.acao_titulo)}">${d < h ? 'atrasada · ' : d === h ? 'hoje · ' : ''}${dstr(d + 'T12:00')} · ${esc(p.acao_titulo)}</span>`;
}
// toda mudança de etapa passa por aqui (Perdido pede motivo; Ganho abre o lançamento de venda)
async function mudarEtapa(id, nova, depois) {
  const p = S.pdvs.find(x => x.id === id); if (!p || p.etapa === nova) return depois && depois();
  if (nova === 'ganho') { S.abPdv = id; return irPara('abertura'); }
  if (nova === 'perdido') {
    const ret = isoDe(new Date(Date.now() + 60 * DIA));
    modal(`<h3>${esc(p.nome)} · perdido</h3><label>Motivo</label><select id="mMot">${MOTIVOS.map(m => `<option>${m}</option>`).join('')}</select>
    <input id="mOutro" placeholder="Descreva o motivo" style="display:none;margin-top:6px;width:100%">
    <label class="chkcomp chkbox"><input type="checkbox" id="mNao"><span><b>Não retornar</b><small>Não cria tarefa de retomada na agenda</small></span></label>
    <div id="mRetBox"><label>Retomar o contato em</label><input id="mRet" type="date" value="${ret}">
    <p style="color:var(--soft);font-size:12px;margin:6px 0 0">Cria uma tarefa na sua agenda para essa data.</p></div>
    <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="mOk">Marcar como perdido</button></div>`);
    const naoRet = v => { $('#mNao').checked = v; $('#mRetBox').style.display = v ? 'none' : 'block'; };
    $('#mNao').onchange = () => naoRet($('#mNao').checked); naoRet($('#mMot').value === 'Sem potencial');
    $('#mMot').onchange = () => { $('#mOutro').style.display = $('#mMot').value === 'Outro' ? 'block' : 'none'; if ($('#mMot').value === 'Sem potencial') naoRet(true); };
    $('#mOk').onclick = async () => {
      const mot = $('#mMot').value === 'Outro' ? ($('#mOutro').value.trim() || 'Outro') : $('#mMot').value, ret = $('#mNao').checked ? null : ($('#mRet').value || null);
      try { await db.atualizarPdv(id, { etapa: 'perdido', motivo_perda: mot, retomar_em: ret, etapa_motivo: 'Perdido: ' + mot });
        if (ret) await db.criarTarefa({ titulo: 'Retomar contato com ' + p.nome, tipo: 'visita', data: ret, pdv_id: id, contato_id: p.contato_id || null, descricao: 'Perdido por: ' + mot, dono: S.eu.id });
        fecharModal(); await atualizarUm(id); toast(`${p.nome} marcado como perdido (${mot})${ret ? '' : ' · sem retorno'}`); depois && depois(); } catch (e) { erro(e); } };
    return;
  }
  try { await db.atualizarPdv(id, { etapa: nova, ...(p.etapa === 'perdido' ? { motivo_perda: null, retomar_em: null } : {}) }); await atualizarUm(id); toast('Etapa: ' + etapa(nova).n + (nova === 'fechado' ? ' · saiu do mapa' : '')); if (nova === 'fechado' && S.sel === id) S.sel = null; depois && depois(); } catch (e) { erro(/fechado/.test(e.message) ? new Error('Rode o 023_fechado_classe_d.sql no Supabase') : e); }
}
window.mudarEtapa = mudarEtapa;
// põe qualquer cliente (até inativo ou perdido) na sua rota de hoje; "reativar" também volta a etapa para Ativo
async function porNaRotaHoje(id, reativar, dia, tipoNovo = 'reposicao') {
  const p = S.pdvs.find(x => x.id === id); if (!p) return;
  try {
    if (reativar && !['ativo', 'avaliacao', 'revisao', 'consignado'].includes(p.etapa)) { await db.atualizarPdv(id, { etapa: 'ativo', etapa_motivo: 'Reativado: voltou para a rota', ...(p.etapa === 'perdido' ? { motivo_perda: null, retomar_em: null } : {}) }); await atualizarUm(id); }
    const d = dia || hojeISO(), r = await db.obterRota(d, S.eu.id).catch(() => null) || { data: d, motorista: S.eu.id, tipo: tipoNovo, inicio: '08:00', fim: '18:00', incluir: [], tirar: [], paradas: [] };
    await db.salvarRota({ data: d, motorista: S.eu.id, tipo: r.tipo || 'reposicao', inicio: r.inicio || '08:00', fim: r.fim || '18:00', incluir: [...new Set([...(r.incluir || []), id])], tirar: (r.tirar || []).filter(x => x !== id), paradas: r.paradas || [] });
    { const ag = Object.fromEntries(Object.entries(S.base.regras.agendados_rota || {}).filter(([, v]) => v >= hojeISO())); ag[id] = d; await db.salvarRegra('agendados_rota', ag).catch(() => { }); S.base.regras.agendados_rota = ag; }
    if (reativar) { const ad = { ...(S.base.regras.adiados || {}) }; if (ad[id]) { delete ad[id]; await db.salvarRegra('adiados', ad).catch(() => { }); S.base.regras.adiados = ad; } }
    toast(`${p.nome} ${reativar ? 'reativado e ' : ''}entrou na sua rota ${d === hojeISO() ? 'de hoje' : 'de ' + dstr(d + 'T12:00')}`);
  } catch (e) { erro(/motorista|rotas_pkey|null value/.test(e.message || '') ? new Error('Rode o 031_rota_por_pessoa.sql no Supabase para salvar a rota') : e); }
}
const botoesRota = (p, px) => `<div class="row" style="gap:6px;flex-wrap:wrap">${!['ativo', 'avaliacao', 'revisao', 'consignado'].includes(p.etapa) && !['mapeado', 'visitado', 'negociacao'].includes(p.etapa) ? `<button class="btn car" id="${px}Reat" style="flex:1">♻ Reativar e pôr na rota de hoje</button>` : ''}<button class="btn" id="${px}Rota" style="flex:1">➕ Pôr na rota de hoje</button><button class="btn" id="${px}RotaDia" title="Escolher o dia da rota">📅 Outro dia</button></div>`;
// calendário para escolher o dia da rota: embaixo de cada data, a região mais atendida naquele dia (reposições previstas, adiadas, entregas e paradas já incluídas)
async function escolherDiaRota(id) {
  const p = S.pdvs.find(x => x.id === id); if (!p) return;
  const hoje0 = hojeISO(), ini = new Date(hoje0 + 'T12:00'); ini.setDate(ini.getDate() - ((ini.getDay() + 6) % 7)); // segunda desta semana
  const dias = Array.from({ length: 42 }, (_, k) => { const d = new Date(ini); d.setDate(d.getDate() + k); return d.toISOString().slice(0, 10); });
  modal('<div class="loading">Montando o calendário…</div>');
  let rotas = []; try { rotas = await db.rotasEntre(dias[0], dias[41]); } catch (e) { }
  const porDia = {}; const add = (d, pid) => { if (!porDia[d]) porDia[d] = new Set(); porDia[d].add(pid); };
  S.pdvs.forEach(x => { const d = adiadoAte(x) || (x.proxima_reposicao ? String(x.proxima_reposicao).slice(0, 10) : null); if (d && repoe(x)) add(d < hoje0 ? hoje0 : d, x.id); });
  Object.entries(S.base.regras.encomendas || {}).forEach(([pid, e]) => { const d = e?.data || e?.entrega; if (d) add(String(d).slice(0, 10), pid); });
  rotas.forEach(r => { [...(r.incluir || []), ...(r.paradas || []).map(x => x?.id || x?.pdv || x).filter(v => typeof v === 'string')].forEach(pid => add(r.data, pid)); (r.tirar || []).forEach(pid => porDia[r.data]?.delete(pid)); });
  const resumo = d => { const cont = {}; [...(porDia[d] || [])].forEach(pid => { const x = S.pdvs.find(y => y.id === pid); const g = x?.regiao || '—'; cont[g] = (cont[g] || 0) + 1; }); const ord = Object.entries(cont).sort((a, b) => b[1] - a[1]); return { top: ord[0]?.[0] || '', n: (porDia[d] || new Set()).size, ord }; };
  const semana = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
  modal(`<h3 style="margin-top:0">Pôr ${esc(p.nome)} na rota</h3><p class="psub" style="margin-top:0">Embaixo de cada dia: a região com mais clientes previstos e quantos são. ${p.regiao ? `Em verde, os dias em que a região dele (<b>${esc(p.regiao)}</b>) é a principal.` : ''}</p>
   <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:4px;text-align:center">${semana.map(w => `<small style="color:var(--mute)">${w}</small>`).join('')}
    ${dias.map(d => { const r = resumo(d), passado = d < hoje0, dele = p.regiao && r.top === p.regiao, dt = new Date(d + 'T12:00');
      return `<button class="calDia" data-d="${d}" ${passado ? 'disabled' : ''} title="${r.ord.map(([g, n]) => `${g}: ${n}`).join(' · ') || 'nada previsto'}" style="padding:6px 2px;border-radius:8px;border:1px solid ${dele ? 'var(--t-ok)' : 'var(--line)'};background:${d === hoje0 ? 'var(--sand)' : dele ? 'var(--bg-ok)' : 'transparent'};opacity:${passado ? .35 : 1};cursor:${passado ? 'default' : 'pointer'};color:inherit">
        <b style="font-size:15px">${dt.getDate()}</b>${dt.getDate() === 1 ? `<small style="display:block;font-size:9px">${dt.toLocaleDateString('pt-BR', { month: 'short' })}</small>` : ''}<small style="display:block;font-size:10px;font-weight:700;color:${dele ? 'var(--t-ok)' : 'var(--soft)'}">${esc(r.top.length > 6 ? r.top.split(/[-\s]+/).map(x => x[0]).join('') : r.top)}</small><small style="display:block;font-size:9px;color:var(--mute)">${r.n ? r.n + ' cli.' : ''}</small></button>`; }).join('')}</div>
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button></div>`, true);
  document.querySelectorAll('.calDia:not([disabled])').forEach(b => b.onclick = async () => { fecharModal(); await porNaRotaHoje(id, false, b.dataset.d); });
}

// "Em risco" automático e recuperação
async function avaliarRisco() {
  const meta = regraAval().meta_minima_sellout, mud = [];
  for (const p of S.pdvs.filter(x => x.etapa === 'ativo' || x.etapa === 'risco')) {
    const so = (S.sellouts[p.id] || []).map(s => s.sellout), ult2 = so.slice(-2), a = atraso(p) ?? 0;
    const media = so.length >= 5 ? so.slice(-7, -1).reduce((x, y) => x + y, 0) / so.slice(-7, -1).length : null;
    let motivo = null;
    if (ult2.length === 2 && ult2.every(v => v < meta)) motivo = `Risco automático: 2 sell-outs seguidos abaixo de ${meta} un.`;
    else if (a > 7) motivo = `Risco automático: reposição atrasada há ${a} dias`;
    else if (media && so[so.length - 1] < media * 0.5) motivo = `Risco automático: sell-out caiu para menos da metade da média (${dec(media)} un.)`;
    if (p.etapa === 'ativo' && motivo) mud.push([p, 'risco', motivo]);
    if (p.etapa === 'risco' && !motivo && ult2.length === 2 && ult2.every(v => v >= meta)) mud.push([p, 'ativo', 'Recuperou o giro']);
  }
  for (const [p, e, m] of mud) { try { await db.atualizarPdv(p.id, { etapa: e, etapa_motivo: m }); } catch (er) { console.warn(er); } }
  if (mud.length) { await recarregar(); toast(mud.map(([p, e]) => `${p.nome} → ${etapa(e).n}`).join(' · ')); }
}

let funilVisao = 'prospeccao', funilFiltro = { reg: '', canal: '', hoje: false }, etapasHist = null;
const metas = () => ({ visitas_dia: 15, vendas_dia: 2, valor_mes: 10000, cadastros_semana: 30, ...(S.base.regras.metas || {}) });
let periodo = { k: 'mes', de: '', ate: '' };
function intervalo() {
  const hoje = new Date(); hoje.setHours(12, 0, 0, 0); const iso = isoDe;
  if (periodo.k === 'hoje') return { de: iso(hoje), ate: iso(hoje), n: 'Hoje' };
  if (periodo.k === 'semana') { const i = inicioSemana(hoje); return { de: iso(new Date(+i + 12 * 36e5)), ate: iso(new Date(+i + 6 * DIA + 12 * 36e5)), n: 'Esta semana' }; }
  if (periodo.k === 'mes') return { de: iso(new Date(hoje.getFullYear(), hoje.getMonth(), 1, 12)), ate: iso(new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0, 12)), n: 'Este mês' };
  if (periodo.k === 'mespassado') return { de: iso(new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1, 12)), ate: iso(new Date(hoje.getFullYear(), hoje.getMonth(), 0, 12)), n: 'Mês passado' };
  if (periodo.k === '3meses') return { de: iso(new Date(hoje.getFullYear(), hoje.getMonth() - 2, 1, 12)), ate: iso(hoje), n: 'Últimos 3 meses' };
  return { de: periodo.de || iso(hoje), ate: periodo.ate || iso(hoje), n: 'Personalizado' };
}
// dias de trabalho no intervalo (segunda a sábado), até hoje
function diasPeriodo(de, ate) { let n = 0; for (let d = new Date(de + 'T12:00'); d <= new Date(ate + 'T12:00'); d = new Date(+d + DIA)) if (d.getDay() !== 0) n++; return Math.max(n, 1); }
function diasTrab(de, ate) { let n = 0; const fim = new Date(Math.min(new Date(ate + 'T12:00'), Date.now())); for (let d = new Date(de + 'T12:00'); d <= fim; d = new Date(+d + DIA)) if (d.getDay() !== 0) n++; return Math.max(n, 1); }
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const barra = (v, meta) => `<div class="mbar"><i style="width:${Math.min(100, pct(v, meta))}%;background:${v >= meta ? '#2F7D4E' : '#D08A3C'}"></i></div>`;

async function telaFunil() {
  $('#main').innerHTML = '<section class="view on"><div class="loading">Carregando o CRM…</div></section>';
  const per = intervalo(), h = hojeISO(), de = per.de < h ? per.de : h, ate = per.ate > h ? per.ate : h;
  let vis = [], aber = [];
  try { [vis, aber] = await Promise.all([db.visitasEntre(de, ate, 'prospeccao'), db.pedidosEntre(de, ate, 'abertura')]); } catch (e) { console.warn(e); }
  const noPer = x => { const d = ymd(isoDe(new Date(x))); return d >= per.de && d <= per.ate; }, ehHoje = x => isoDe(new Date(x)) === h;
  const cols = [...(funilVisao === 'prospeccao' ? PROSP : CART), 'fechado'], M = metas(); // fechado: coluna própria nos dois funis
  const filtra = p => p && (!funilFiltro.reg || p.regiao === funilFiltro.reg) && (!funilFiltro.canal || p.canal === funilFiltro.canal) && (!funilFiltro.hoje || (p.acao_data && ymd(p.acao_data) <= h));
  const pdv = id => S.pdvs.find(p => p.id === id);
  const visPer = vis.filter(v => noPer(v.em) && filtra(pdv(v.pdv_id))), visHoje = vis.filter(v => ehHoje(v.em)).length;
  const visitadosPer = [...new Set(visPer.map(v => v.pdv_id))];
  const jaGanhou = p => p && (CART.includes(p.etapa) || p.avaliacao_inicio);
  const conv = visitadosPer.length ? pct(visitadosPer.filter(id => jaGanhou(pdv(id))).length, visitadosPer.length) : null;
  const ganPer = aber.filter(o => noPer(o.criado_em) && filtra(pdv(o.pdv_id))), ganHoje = aber.filter(o => ehHoje(o.criado_em)).length;
  const valorPer = ganPer.reduce((s, o) => s + Number(o.valor), 0), dt = diasTrab(per.de, per.ate);
  const valorMes = aber.filter(o => isoDe(new Date(o.criado_em)).slice(0, 7) === h.slice(0, 7)).reduce((s, o) => s + Number(o.valor), 0);
  const iniSem = isoDe(new Date(+inicioSemana(new Date()) + 12 * 36e5));
  // metas do período: diárias em "Hoje", semanais em "Semana", mensais em "Mês"; nos outros, proporcionais aos dias de trabalho
  const dp = diasPeriodo(per.de, per.ate), rot = { hoje: 'do dia', semana: 'da semana', mes: 'do mês', mespassado: 'do mês' }[periodo.k] || `do período (${dp} dias)`;
  const mVis = Math.round(M.visitas_dia * dp), mVen = Math.round(M.vendas_dia * dp);
  const mCad = periodo.k === 'semana' ? M.cadastros_semana : Math.round(M.cadastros_semana / 6 * dp);
  const mVal = ['mes', 'mespassado'].includes(periodo.k) ? M.valor_mes : Math.round(M.valor_mes / 26 * dp);
  const cadPer = S.pdvs.filter(p => p.criado_em && noPer(p.criado_em) && filtra(p)).length, cadSem = S.pdvs.filter(p => p.criado_em && isoDe(new Date(p.criado_em)) >= iniSem).length;
  const canais = [...new Set(S.pdvs.map(p => p.canal).filter(Boolean))].sort();
  const per_ = ['hoje', 'Hoje', 'semana', 'Semana', 'mes', 'Mês', 'mespassado', 'Mês passado', '3meses', 'Últimos 3 meses', 'custom', 'Personalizado'];
  $('#main').innerHTML = `<section class="view on" style="flex-direction:column;height:100%">
  <div class="funilbar"><div class="seg"><button data-v="prospeccao" class="${funilVisao === 'prospeccao' ? 'on' : ''}">Prospecção</button><button data-v="carteira" class="${funilVisao === 'carteira' ? 'on' : ''}">Carteira</button></div>
   <div class="seg per">${[...Array(per_.length / 2)].map((_, i) => `<button data-p="${per_[i * 2]}" class="${periodo.k === per_[i * 2] ? 'on' : ''}">${per_[i * 2 + 1]}</button>`).join('')}</div>
   ${periodo.k === 'custom' ? `<input type="date" id="pDe" value="${per.de}"> até <input type="date" id="pAte" value="${per.ate}">` : ''}
   <select id="ffReg"><option value="">Todas as regiões</option>${S.base.regioes.map(r => `<option value="${r.codigo}" ${funilFiltro.reg === r.codigo ? 'selected' : ''}>${r.codigo} · ${esc(r.nome)}</option>`).join('')}</select>
   <select id="ffCanal"><option value="">Todos os canais</option>${canais.map(c => `<option ${funilFiltro.canal === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
   <label class="regchk"><input type="checkbox" id="ffHoje" ${funilFiltro.hoje ? 'checked' : ''}> Ações de hoje e atrasadas</label></div>
  ${funilVisao === 'prospeccao' ? `<div class="funilnum">
   <div><small>Visitas · ${per.n.toLowerCase()}</small><b>${visPer.length} <span class="meta">/ ${mVis}</span></b><small>meta ${rot}</small>${barra(visPer.length, mVis)}</div>
   <div><small>Conversão visitado → ganho</small><b>${conv === null ? '—' : conv + '%'}</b><small>${visitadosPer.length} negócios visitados no período</small></div>
   <div><small>Vendas (ganhos) · ${per.n.toLowerCase()}</small><b>${ganPer.length} <span class="meta">/ ${mVen}</span></b><small>meta ${rot}</small>${barra(ganPer.length, mVen)}</div>
   <div><small>Novos pontos cadastrados · ${per.n.toLowerCase()}</small><b>${cadPer} <span class="meta">/ ${mCad}</span></b><small>meta ${rot}</small>${barra(cadPer, mCad)}</div>
   <div><small>Valor em vendas · ${per.n.toLowerCase()}</small><b>${brl(valorPer)}</b><small>meta ${rot}: ${brl(mVal)}</small>${barra(valorPer, mVal)}</div></div>`
    : `<div class="funilnum"><div><small>Em avaliação</small><b>${S.pdvs.filter(p => p.etapa === 'avaliacao').length}</b></div><div><small>Ativos</small><b>${S.pdvs.filter(p => p.etapa === 'ativo').length}</b></div><div><small>Em risco</small><b>${S.pdvs.filter(p => p.etapa === 'risco').length}</b></div><div><small>Reposições pendentes</small><b>${repPendentes().length}</b></div><div style="flex:2"><small>Regra de risco automático</small><b style="font-size:13px;font-family:inherit">2 sell-outs abaixo de ${regraAval().meta_minima_sellout} un., reposição atrasada > 7 dias ou queda > 50% da média</b></div></div>`}
  <div class="kanban" id="kanban" style="flex:1;min-height:0"></div></section>`;
  const card = (p, e, extra = '') => { const dias = diasNaEtapa(p), parado = p.etapa === 'negociacao' && dias > 7;
    const so = (S.sellouts[p.id] || []).slice(-1)[0];
    return `<div class="card ${parado ? 'parado' : ''}" draggable="true" data-id="${p.id}" style="border-left-color:${e.c}"><div class="cardtop"><b>${esc(p.nome)}</b><button class="mini" data-tarefa="${p.id}" title="Criar tarefa">+ tarefa</button></div><small>${esc(p.canal || '')} · ${p.regiao || '—'} · ${'★'.repeat(p.potencial || 0)}</small>
    <div class="cardmeta"><span>${dias === null ? '' : `${dias === 0 ? 'hoje' : 'há ' + dias + (dias === 1 ? ' dia' : ' dias')} na etapa`}</span>${p.etapa === 'perdido' && p.motivo_perda ? `<span>· ${esc(p.motivo_perda)}${p.retomar_em ? ' · retomar ' + dstr(ymd(p.retomar_em) + 'T12:00') : ''}</span>` : ''}${CART.includes(p.etapa) && so ? `<span>· último sell-out ${so.sellout} un.</span>` : ''}${CART.includes(p.etapa) && p.proxima_reposicao ? `<span>· reposição ${prazoTxt(p)}</span>` : ''}</div>${avisoContato(p, true)}${extra}${chipAcao(p)}</div>`; };
  const ord = (a, b) => (ymd(a.acao_data) || '9').localeCompare(ymd(b.acao_data) || '9') || (b.potencial || 0) - (a.potencial || 0);
  let html = cols.map(k => { const e = etapa(k), its = S.pdvs.filter(p => p.etapa === k && filtra(p)).sort(ord);
    let corpo = its.slice(0, 100).map(p => card(p, e)).join(''), cab = `${its.length}`;
    if (k === 'visitado') {
      // cópia de quem foi visitado no período e já andou para outra etapa
      const ultima = {}; visPer.forEach(v => { if (!ultima[v.pdv_id] || v.em > ultima[v.pdv_id]) ultima[v.pdv_id] = v.em; });
      const copias = Object.keys(ultima).map(pdv).filter(p => p && p.etapa !== 'visitado');
      cab = `${its.length} · ${visPer.length} visita${visPer.length === 1 ? '' : 's'} no período`;
      if (copias.length) corpo += `<p class="dica" style="color:var(--mute)">Visitados no período que já avançaram</p>` + copias.map(p => `<div class="card copia" data-id="${p.id}" style="border-left-color:${etapa(p.etapa).c}"><b>${esc(p.nome)}</b><small>visitado ${dstr(ultima[p.id])} · agora: <span style="color:${etapa(p.etapa).c};font-weight:700">${etapa(p.etapa).n}</span></small></div>`).join('');
    }
    return `<div class="col" data-et="${k}"><h4><span><i class="dot" style="background:${e.c}"></i> ${e.n}</span><span>${cab}</span></h4><div class="list">${corpo}</div></div>`; }).join('');
  if (funilVisao === 'prospeccao') html = html.replace('<div class="col" data-et="perdido">', `<div class="col ganho" data-et="ganho"><h4><span><i class="dot" style="background:#2F7D4E"></i> Venda (ganho)</span><span>${ganPer.length} · ${brl(valorPer)}</span></h4><div class="list"><p class="dica">Arraste um negócio para cá para lançar a primeira venda.</p>${ganPer.map(o => { const p = pdv(o.pdv_id); return p ? `<div class="card" data-id="${p.id}" style="border-left-color:var(--t-ok)"><b>${esc(p.nome)}</b><small>venda em ${dstr(o.criado_em)} · ${brl(o.valor)} · agora: ${etapa(p.etapa).n}</small></div>` : ''; }).join('')}</div></div><div class="col" data-et="perdido">`);
  $('#kanban').innerHTML = html;
  let arr = null;
  document.querySelectorAll('.funilbar .seg:not(.per) button').forEach(b => b.onclick = () => { funilVisao = b.dataset.v; telaFunil(); });
  document.querySelectorAll('.funilbar .per button').forEach(b => b.onclick = () => { if (b.dataset.p === 'custom' && !periodo.de) { const x = intervalo(); periodo.de = x.de; periodo.ate = x.ate; } periodo.k = b.dataset.p; telaFunil(); });
  if ($('#pDe')) { $('#pDe').onchange = e => { periodo.de = e.target.value; telaFunil(); }; $('#pAte').onchange = e => { periodo.ate = e.target.value; telaFunil(); }; }
  $('#ffReg').onchange = e => { funilFiltro.reg = e.target.value; telaFunil(); };
  $('#ffCanal').onchange = e => { funilFiltro.canal = e.target.value; telaFunil(); };
  $('#ffHoje').onchange = e => { funilFiltro.hoje = e.target.checked; telaFunil(); };
  document.querySelectorAll('#kanban [data-tarefa]').forEach(b => b.onclick = e => { e.stopPropagation(); const p = pdv(b.dataset.tarefa); modalTarefa({ data: h, pdv_id: p.id, contato_id: p.contato_id }, telaFunil); });
  document.querySelectorAll('#kanban .card').forEach(c => { c.ondragstart = () => arr = c.dataset.id; c.onclick = () => abrirPerfil(c.dataset.id); });
  document.querySelectorAll('#kanban .col').forEach(c => { c.ondragover = e => { e.preventDefault(); c.classList.add('drop'); }; c.ondragleave = () => c.classList.remove('drop');
    c.ondrop = e => { e.preventDefault(); c.classList.remove('drop'); if (arr) mudarEtapa(arr, c.dataset.et, telaFunil); arr = null; }; });
}


/* =================== ligações de estoque na véspera da rota =================== */
// todo dia: para cada região cuja rota é amanhã, uma tarefa sem horário "Ligar: como está o estoque?" para quem vence até a rota seguinte dela
const MARCA_EST = '[estoque]';
const ehLigEst = t => String(t?.descricao || '').includes(MARCA_EST);
function ligacoesDeHoje() {
  const h = hojeISO(), am = isoDe(new Date(new Date(h + 'T12:00').getTime() + DIA)), dowAm = new Date(am + 'T12:00').getDay();
  const regAm = new Set(S.base.regioes.filter(g => g.dia_rota === dowAm).map(g => g.codigo)), semDia = new Set(S.base.regioes.filter(g => g.dia_rota == null).map(g => g.codigo));
  const limite = isoDe(new Date(new Date(am + 'T12:00').getTime() + 6 * DIA));
  return { am, lista: S.pdvs.filter(p => repoe(p) && !adiadoAte(p, am) && p.proxima_reposicao && !(S.base.regras.encomendas || {})[p.id] && (
    regAm.has(p.regiao) ? ymd(p.proxima_reposicao) <= limite : (semDia.has(p.regiao) || !p.regiao) && ymd(p.proxima_reposicao) === am)) };
}
async function gerarLigacoesEstoque() {
  const h = hojeISO(), chave = 'jg-ligest-' + h; if (lerG(chave) || !S.eu?.id) return;
  try {
    const { am, lista } = ligacoesDeHoje(); if (!lista.length) { guardar(chave, '1'); return; }
    const ja = new Set((await db.tarefasComMarca(h, MARCA_EST)).map(t => t.pdv_id));
    let n = 0; for (const p of lista.filter(p => !ja.has(p.id))) {
      const dias = Math.round((new Date(ymd(p.proxima_reposicao) + 'T12:00') - new Date(am + 'T12:00')) / DIA);
      await db.criarTarefa({ titulo: 'Ligar: como está o estoque?', tipo: 'ligacao', data: h, hora: null, duracao_min: 15, pdv_id: p.id, contato_id: p.contato_id || null, dono: S.eu.id,
        descricao: `${MARCA_EST} Rota de amanhã (${dstr(am + 'T12:00')}). Reposição ${dias <= 0 ? 'vence até amanhã' : `vence em ${dias + 1} dias`}.` }); n++; }
    guardar(chave, '1'); if (n) toast(`📞 ${n} ligaç${n === 1 ? 'ão' : 'ões'} de estoque na Agenda de hoje (rota de amanhã)`);
  } catch (e) { console.warn('ligações de estoque', e); }
}
// respostas: guardadas por cliente para sugerir a frequência
const RESP_EST = { repor: '✅ Precisa repor', zerou: '🔴 Zerou / quase zerando', tem: '📦 Ainda tem bastante', nao: '📵 Não atendeu' };
async function responderLigEst(t, r, dias) {
  const p = S.pdvs.find(x => x.id === t.pdv_id), am = isoDe(new Date(new Date(ymd(t.data) + 'T12:00').getTime() + DIA)); if (!p) return;
  if (r === 'repor' || r === 'zerou') await salvarEncomenda(p.id, { tipo: 'reposicao', data: am, periodo: 'dia_todo', origem: 'ligacao', obs: r === 'zerou' ? 'Zerou ou quase zerando (ligação de estoque)' : 'Confirmou a reposição (ligação de estoque)', linhas: {} });
  let ate = null; if (r === 'tem') { ate = isoDe(new Date(new Date(am + 'T12:00').getTime() + dias * DIA)); const ad = { ...(S.base.regras.adiados || {}), [p.id]: ate }; await db.salvarRegra('adiados', ad); S.base.regras.adiados = ad; }
  const hist = { ...(S.base.regras.resp_estoque || {}) }; hist[p.id] = [...(hist[p.id] || []), { d: hojeISO(), r }].slice(-6); await db.salvarRegra('resp_estoque', hist).catch(() => { }); S.base.regras.resp_estoque = hist;
  const txt = `📞 Ligação de estoque: ${RESP_EST[r]}${r === 'tem' ? ` · volta para a rota em ${dstr(ate + 'T12:00')}` : r === 'nao' ? '' : ` · entra na rota de ${dstr(am + 'T12:00')}${r === 'zerou' ? ' com prioridade' : ''}`}`;
  await db.criarNota(p.id, txt, S.eu.id).catch(() => { });
  await db.atualizarTarefa(t.id, { concluida: true, concluida_em: new Date().toISOString(), descricao: `${t.descricao || ''}\nResposta: ${RESP_EST[r]}${ate ? ' (até ' + dstr(ate + 'T12:00') + ')' : ''}` });
  toast(txt.replace('📞 Ligação de estoque: ', p.nome + ': '));
}
// sugestão de frequência a partir das últimas respostas
function sugestaoFreq(p) { const rs = (S.base.regras.resp_estoque || {})[p.id] || [], ult = rs.filter(x => x.r !== 'nao').slice(-2), atual = +p.cadencia_dias || p.cadencia_efetiva || ritmoCompra(p.id) || 14;
  if (ult.length === 2 && ult.every(x => x.r === 'tem')) return { d: Math.min(60, atual + 7), txt: 'nas 2 últimas ligações ainda tinha estoque' };
  if (ult.length === 2 && ult.every(x => x.r === 'zerou')) return { d: Math.max(7, atual - 3), txt: 'nas 2 últimas ligações estava zerando' };
  return null; }

/* =================== agenda =================== */
const TIPOS = { visita: { n: 'Visita', c: '#D08A3C' }, ligacao: { n: 'Ligação', c: '#3F6FA8' }, whatsapp: { n: 'WhatsApp', c: '#2F7D4E' }, reuniao: { n: 'Reunião', c: '#6B4FA0' }, outro: { n: 'Outro', c: '#8C7E74' } };
const H0 = 7, H1 = 21, HPX = 56;
let semanaIni = null;
function inicioSemana(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
async function telaAgenda() {
  if (!semanaIni) semanaIni = inicioSemana(new Date());
  const dias = [...Array(7)].map((_, i) => new Date(+semanaIni + i * DIA + 12 * 36e5)), de = isoDe(dias[0]), ate = isoDe(dias[6]), h = hojeISO();
  $('#main').innerHTML = '<section class="view on"><div class="loading">Carregando a agenda…</div></section>';
  let tar, atras; try { [tar, atras] = await Promise.all([db.listarTarefas(S.eu.id, de, ate), db.tarefasAbertasAte(S.eu.id, isoDe(new Date(Date.now() - DIA)))]); } catch (e) { return erro(e); }
  S.tarefas = Object.fromEntries([...tar, ...atras].map(t => [t.id, t]));
  const nomePdv = id => (S.pdvs.find(p => p.id === id) || {}).nome, nomeCt = id => (S.contatos.find(c => c.id === id) || {}).nome;
  const sub = t => [nomePdv(t.pdv_id), nomeCt(t.contato_id)].filter(Boolean).map(esc).join(' · ');
  const mesTxt = dias[0].toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }) + ' – ' + dias[6].toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });
  const bloco = t => { const [hh, mm] = String(t.hora).split(':').map(Number), top = (hh - H0) * HPX + mm / 60 * HPX, alt = Math.max(26, (t.duracao_min || 30) / 60 * HPX - 3), c = TIPOS[t.tipo]?.c || '#8C7E74';
    return `<div class="tarefa ${t.concluida ? 'feita' : ''} ${t.pdv_id && !t.concluida ? 'comrota' : ''}" draggable="true" data-t="${t.id}" style="top:${Math.max(0, top)}px;height:${alt}px;border-left-color:${c};background:${c}22">${btRota(t)}<b>${String(t.hora).slice(0, 5)} ${esc(t.titulo)}</b>${alt > 34 && sub(t) ? `<small>${sub(t)}</small>` : ''}</div>`; };
  const btRota = t => t.pdv_id && !t.concluida ? `<button class="trota ${tarNaRota(t) ? 'on' : ''}" data-trota="${t.id}" title="${tarNaRota(t) ? 'Já está na rota deste dia' : 'Inserir na rota deste dia'}">${tarNaRota(t) ? '✓🚗' : '🚗'}</button>` : '';
  const agora = new Date(), linhaAgora = (agora.getHours() + agora.getMinutes() / 60 - H0) * HPX;
  $('#main').innerHTML = `<section class="view on"><div class="agenda">
  <div class="agtopo"><div class="row"><button class="btn" id="agAnt">‹</button><button class="btn" id="agHoje">Hoje</button><button class="btn" id="agProx">›</button><h2>${mesTxt}</h2></div>
   <div class="row"><span class="leg">${Object.values(TIPOS).map(t => `<i style="background:${t.c}"></i>${t.n}`).join('')}</span><button class="btn car" id="agVoz" title="Fale sobre a visita e o app cria a tarefa">🎙️ Visita por voz</button><button class="btn pri" id="agNova">+ Nova tarefa</button></div></div>
  ${atras.length ? `<div class="atrasadas"><b>Atrasadas (${atras.length})</b>${atras.map(t => `<span class="tchip" data-t="${t.id}" style="border-color:${TIPOS[t.tipo]?.c}">${dstr(ymd(t.data) + 'T12:00')} · ${esc(t.titulo)}</span>`).join('')}</div>` : ''}
  <div class="cal"><div class="calhead"><div></div>${dias.map(d => { const iso = isoDe(d); return `<div class="${iso === h ? 'hoje' : ''}"><small>${d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')}</small><b>${d.getDate()}</b></div>`; }).join('')}</div>
   <div class="caldia"><div class="lbl">sem horário</div>${dias.map(d => { const iso = isoDe(d); return `<div class="slotdia" data-dia="${iso}">${tar.filter(t => ymd(t.data) === iso && !t.hora).map(t => `<span class="tchip ${t.concluida ? 'feita' : ''}" draggable="true" data-t="${t.id}" style="border-color:${TIPOS[t.tipo]?.c}">${esc(t.titulo)}${btRota(t)}</span>`).join('')}</div>`; }).join('')}</div>
   <div class="calcorpo"><div class="horas">${[...Array(H1 - H0)].map((_, i) => `<div style="height:${HPX}px">${String(H0 + i).padStart(2, '0')}:00</div>`).join('')}</div>
    ${dias.map(d => { const iso = isoDe(d); return `<div class="coldia ${iso === h ? 'hoje' : ''}" data-dia="${iso}" style="height:${(H1 - H0) * HPX}px">${[...Array(H1 - H0)].map(() => `<div class="hr" style="height:${HPX}px"></div>`).join('')}${iso === h && linhaAgora > 0 && linhaAgora < (H1 - H0) * HPX ? `<div class="agora" style="top:${linhaAgora}px"></div>` : ''}${tar.filter(t => ymd(t.data) === iso && t.hora).map(bloco).join('')}</div>`; }).join('')}</div></div></div></section>`;
  $('#agAnt').onclick = () => { semanaIni = new Date(+semanaIni - 7 * DIA); telaAgenda(); };
  $('#agProx').onclick = () => { semanaIni = new Date(+semanaIni + 7 * DIA); telaAgenda(); };
  $('#agHoje').onclick = () => { semanaIni = inicioSemana(new Date()); telaAgenda(); };
  $('#agNova').onclick = () => modalTarefa({ data: h });
  $('#agVoz').onclick = () => visitaPorVoz();
  document.querySelectorAll('[data-trota]').forEach(b => { b.ondragstart = e => e.stopPropagation(); b.onclick = async e => { e.stopPropagation(); const t = S.tarefas[b.dataset.trota]; if (tarNaRota(t)) return toast('Já está na rota de ' + dstr(ymd(t.data) + 'T12:00') + '. Para tirar, use o Dia de rota.'); b.disabled = true; await tarefaNaRota(t); telaAgenda(); }; });
  document.querySelectorAll('[data-t]').forEach(el => { el.onclick = e => { e.stopPropagation(); modalTarefa(S.tarefas[el.dataset.t]); }; el.ondragstart = e => { e.dataTransfer.setData('text', el.dataset.t); }; });
  const horaDoY = (col, y) => { const min = Math.max(0, Math.round((y / HPX * 60) / 15) * 15) + H0 * 60; return `${String(Math.min(H1 - 1, Math.floor(min / 60))).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`; };
  document.querySelectorAll('.coldia').forEach(col => {
    col.onclick = e => { if (e.target.closest('[data-t]')) return; const r = col.getBoundingClientRect(); modalTarefa({ data: col.dataset.dia, hora: horaDoY(col, e.clientY - r.top) }); };
    col.ondragover = e => e.preventDefault();
    col.ondrop = async e => { e.preventDefault(); const id = e.dataTransfer.getData('text'), r = col.getBoundingClientRect(); try { await db.atualizarTarefa(id, { data: col.dataset.dia, hora: horaDoY(col, e.clientY - r.top) }); telaAgenda(); } catch (er) { erro(er); } };
  });
  document.querySelectorAll('.slotdia').forEach(s => { s.onclick = e => { if (!e.target.closest('[data-t]')) modalTarefa({ data: s.dataset.dia }); }; s.ondragover = e => e.preventDefault();
    s.ondrop = async e => { e.preventDefault(); try { await db.atualizarTarefa(e.dataTransfer.getData('text'), { data: s.dataset.dia, hora: null }); telaAgenda(); } catch (er) { erro(er); } }; });
}
/* =================== tarefas do dia (cartões grandes; a Agenda fica com a visão da semana) =================== */
const FT = { dia: null, tipo: '', feitas: false };
async function telaTarefas() {
  const h = hojeISO(); if (!FT.dia) FT.dia = h;
  $('#main').innerHTML = '<section class="view on"><div class="loading">Carregando as tarefas…</div></section>';
  const dIso = n => isoDe(new Date(Date.now() + n * DIA));
  let tar = [], atras = [];
  try { [tar, atras] = await Promise.all([FT.dia === 'atrasadas' ? [] : db.listarTarefas(S.eu.id, FT.dia, FT.dia), db.tarefasAbertasAte(S.eu.id, dIso(-1))]); } catch (e) { return erro(e); }
  const base = FT.dia === 'atrasadas' ? atras : tar;
  S.tarefas = Object.fromEntries([...tar, ...atras].map(t => [t.id, t]));
  const lista = base.filter(t => (!FT.tipo || t.tipo === FT.tipo) && (FT.feitas || !t.concluida)).sort((a, b) => (a.concluida - b.concluida) || String(a.data).localeCompare(String(b.data)) || String(a.hora || '99').localeCompare(String(b.hora || '99')));
  const feitasN = base.filter(t => t.concluida).length, abertasN = base.length - feitasN;
  const agoraHM = new Date().toTimeString().slice(0, 5);
  const dias = [['atrasadas', `Atrasadas${atras.length ? ' (' + atras.length + ')' : ''}`], ...[...Array(8)].map((_, i) => { const iso = dIso(i), d = new Date(iso + 'T12:00'); return [iso, i === 0 ? 'Hoje' : i === 1 ? 'Amanhã' : `${DIAS[d.getDay()].slice(0, 3)} ${d.getDate()}`]; })];
  const tituloDia = FT.dia === 'atrasadas' ? 'Tarefas atrasadas' : FT.dia === h ? 'Hoje' : FT.dia === dIso(1) ? 'Amanhã' : `${DIAS[new Date(FT.dia + 'T12:00').getDay()]}, ${dstr(FT.dia + 'T12:00')}`;
  const card = t => { const p = S.pdvs.find(x => x.id === t.pdv_id), ct = S.contatos.find(c => c.id === (t.contato_id || p?.contato_id)), tp = TIPOS[t.tipo] || TIPOS.outro;
    const hm = t.hora ? String(t.hora).slice(0, 5) : '', atr = !t.concluida && (String(t.data) < h || (String(t.data) === h && hm && hm < agoraHM));
    const desc = String(t.descricao || '').split('\n').filter(l => !/^🎙️/.test(l)).slice(0, 3);
    const fone = soDig(ct?.whatsapp || ct?.telefone || '');
    return `<div class="tcardx ${t.concluida ? 'feita' : ''} ${atr ? 'atr' : ''}" data-tk="${t.id}" style="--tc:${tp.c}">
      <div class="tcx-top"><span class="tcx-hora">${hm || 'Sem hora'}</span><span class="tcx-tipo">${esc(tp.n)}</span>${/🎙️/.test(t.descricao || '') ? '<span class="tcx-tag">🎙️ voz</span>' : ''}${atr ? `<span class="tcx-tag atr">⏰ ${String(t.data) < h ? 'atrasada · ' + dstr(t.data + 'T12:00') : 'passou da hora'}</span>` : ''}${tarNaRota(t) ? '<span class="tcx-tag">✓🚗 na rota</span>' : ''}</div>
      <div class="tcx-tit">${esc(t.titulo || 'Tarefa')}</div>
      ${p ? `<div class="tcx-neg">${esc(p.nome)}${p.bairro ? ' · ' + esc(p.bairro) : ''}</div>` : ''}
      ${desc.length ? `<div class="tcx-desc">${desc.map(esc).join('<br>')}</div>` : ''}
      <div class="tcx-acoes">
        <button class="btn ${t.concluida ? '' : 'pri'}" data-tfeita="${t.id}">${t.concluida ? '↺ Reabrir' : '✓ Concluir'}</button>
        ${p?.lat && !t.concluida ? `<button class="btn" data-trota="${t.id}" ${tarNaRota(t) ? 'disabled' : ''}>${tarNaRota(t) ? '✓ Na rota' : '🚗 Rota'}</button>` : ''}
        ${p?.lat ? `<a class="btn" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}" target="_blank" rel="noopener">📍 Ir</a>` : ''}
        ${fone.length >= 10 ? `<a class="btn" href="https://wa.me/55${fone.replace(/^55/, '')}" target="_blank" rel="noopener">💬</a>` : ''}
      </div></div>`; };
  $('#main').innerHTML = `<section class="view on"><div class="dash tarefas-v">
    <div class="pfiltros"><div><h2>${esc(tituloDia)}</h2><small>${FT.dia === 'atrasadas' ? `${atras.length} em aberto de dias anteriores` : `${abertasN} em aberto · ${feitasN} feita${feitasN === 1 ? '' : 's'}`}</small></div>
      <div class="row" style="gap:8px"><button class="btn car" id="tkVoz">🎙️ Por voz</button><button class="btn pri" id="tkNova">+ Nova</button></div></div>
    <div class="chipsx" id="tkDias">${dias.map(([k, n]) => `<button class="chipx ${FT.dia === k ? 'on' : ''} ${k === 'atrasadas' && atras.length ? 'alerta' : ''}" data-dia="${k}">${esc(n)}</button>`).join('')}<label class="chipx calx">📅<input type="date" id="tkData" value="${FT.dia === 'atrasadas' ? h : FT.dia}"></label></div>
    <div class="chipsx" id="tkTipos"><button class="chipx ${!FT.tipo ? 'on' : ''}" data-tipo="">Todos os tipos</button>${Object.entries(TIPOS).map(([k, v]) => `<button class="chipx ${FT.tipo === k ? 'on' : ''}" data-tipo="${k}" style="--tc:${v.c}"><i class="pto"></i>${esc(v.n)}</button>`).join('')}
      <label class="chipx"><input type="checkbox" id="tkFeitas" ${FT.feitas ? 'checked' : ''} style="width:auto;min-height:0;margin:0 4px 0 0">Mostrar feitas</label></div>
    <div class="tgrid">${lista.length ? lista.map(card).join('') : `<div class="vazio-tk">${FT.dia === 'atrasadas' ? 'Nenhuma tarefa atrasada 🎉' : 'Nenhuma tarefa ' + (FT.tipo ? 'desse tipo ' : '') + 'neste dia.'}<br><button class="btn pri" id="tkNova2" style="margin-top:12px">+ Nova tarefa</button></div>`}</div>
  </div></section>`;
  const nova = () => modalTarefa({ data: FT.dia === 'atrasadas' ? h : FT.dia });
  $('#tkNova').onclick = nova; if ($('#tkNova2')) $('#tkNova2').onclick = nova; $('#tkVoz').onclick = () => visitaPorVoz();
  document.querySelectorAll('#tkDias [data-dia]').forEach(b => b.onclick = () => { FT.dia = b.dataset.dia; telaTarefas(); });
  $('#tkData').onchange = e => { if (e.target.value) { FT.dia = e.target.value; telaTarefas(); } };
  document.querySelectorAll('#tkTipos [data-tipo]').forEach(b => b.onclick = () => { FT.tipo = b.dataset.tipo; telaTarefas(); });
  $('#tkFeitas').onchange = e => { FT.feitas = e.target.checked; telaTarefas(); };
  document.querySelectorAll('[data-tk]').forEach(c => c.onclick = e => { if (e.target.closest('button,a,label')) return; modalTarefa(S.tarefas[c.dataset.tk]); });
  document.querySelectorAll('[data-tfeita]').forEach(b => b.onclick = async () => { const t = S.tarefas[b.dataset.tfeita]; b.disabled = true;
    try { await db.atualizarTarefa(t.id, { concluida: !t.concluida, concluida_em: t.concluida ? null : new Date().toISOString() }); toast(t.concluida ? 'Tarefa reaberta' : 'Tarefa concluída ✓'); telaTarefas(); } catch (e) { b.disabled = false; toast(e.message); } });
  document.querySelectorAll('.tgrid [data-trota]').forEach(b => b.onclick = async () => { b.disabled = true; await tarefaNaRota(S.tarefas[b.dataset.trota]); telaTarefas(); });
  // o dia escolhido fica visível na faixa de dias
  $('#tkDias .chipx.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}

function modalTarefa(t = {}, depois) {
  const novo = !t.id;
  modal(`<h3>${novo ? 'Nova tarefa' : 'Tarefa'}</h3>
  ${!novo && ehLigEst(t) && !t.concluida ? `<div class="ligest">${t.pdv_id ? `<div style="font-size:16px;font-weight:700;margin-bottom:4px">${esc(S.pdvs.find(p => p.id === t.pdv_id)?.nome || '')}</div>` : ''}<b>Como está o estoque?</b><div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px"><button class="btn pri" data-le="repor">${RESP_EST.repor}</button><button class="btn" data-le="zerou" style="color:var(--t-bad)">${RESP_EST.zerou}</button><button class="btn" data-le="nao">${RESP_EST.nao}</button></div>
   <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px;align-items:center"><span>${RESP_EST.tem}: tirar da rota por</span>${[3, 5, 7].map(d => `<button class="btn" data-le="tem" data-dias="${d}">${d} dias</button>`).join('')}</div>
   <small style="color:var(--mute);display:block;margin-top:6px">Precisa repor e zerou entram na rota de amanhã como entrega combinada (zerou com prioridade). A resposta fica no histórico do cliente.</small></div>` : ''}
  <label>O que fazer</label><input id="tTit" value="${esc(t.titulo || '')}" placeholder="Ex.: voltar com amostra, ligar para o dono">
  <label>Tipo</label><div class="pay" id="tTipo">${Object.entries(TIPOS).map(([k, v]) => `<label><input type="radio" name="tt" value="${k}" ${(t.tipo || 'visita') === k ? 'checked' : ''}> ${v.n}</label>`).join('')}</div>
  <div class="row"><div style="flex:1"><label>Data</label><input id="tData" type="date" value="${ymd(t.data) || hojeISO()}"></div><div style="flex:1"><label>Hora</label><input id="tHora" type="time" value="${t.hora ? String(t.hora).slice(0, 5) : ''}"></div><div style="flex:1"><label>Duração</label><select id="tDur">${[15, 30, 45, 60, 90, 120].map(m => `<option value="${m}" ${(t.duracao_min || 30) === m ? 'selected' : ''}>${m} min</option>`).join('')}</select></div></div>
  <label>Negócio (opcional)</label><input id="tPdv" list="lPdv" value="${esc((S.pdvs.find(p => p.id === t.pdv_id) || {}).nome || '')}" placeholder="Digite para buscar"><datalist id="lPdv">${S.pdvs.map(p => `<option value="${esc(p.nome)}">`).join('')}</datalist>
  <label>Contato (opcional)</label><input id="tCt" list="lCt" value="${esc((S.contatos.find(c => c.id === t.contato_id) || {}).nome || '')}" placeholder="Digite para buscar"><datalist id="lCt">${S.contatos.map(c => `<option value="${esc(c.nome)}">`).join('')}</datalist>
  <label>Detalhes</label><textarea id="tDesc" rows="2">${esc(t.descricao || '')}</textarea>
  <div class="row" style="margin-top:14px;justify-content:space-between;flex-wrap:wrap">
   <div class="row">${novo ? '' : `<button class="btn" id="tDel" style="color:var(--t-bad)">Excluir</button><button class="btn" id="tFeita">${t.concluida ? 'Reabrir' : '✓ Concluir'}</button>${t.pdv_id && !t.concluida ? (tarNaRota(t) ? '<span class="badge" style="background:var(--bg-ok)">✓🚗 na rota do dia</span>' : '<button class="btn car" id="tRota">🚗 Inserir na rota</button>') : ''}`}</div>
   <div class="row"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="tOk">Salvar</button></div></div>`);
  const fim = () => { fecharModal(); if (depois) depois(); else if (S.aba === 'agenda') telaAgenda(); else if (S.aba === 'tarefas') telaTarefas(); else if (S.aba === 'perfil') telaPerfil(); else if (S.aba === 'funil') telaFunil(); };
  const pegarIds = () => { const pn = norm($('#tPdv').value), cn = norm($('#tCt').value);
    const pdv = pn ? S.pdvs.find(p => norm(p.nome) === pn) : null, ct = cn ? S.contatos.find(c => norm(c.nome) === cn) : null;
    if (pn && !pdv) throw new Error('Negócio não encontrado: escolha um da lista ou deixe em branco');
    if (cn && !ct) throw new Error('Contato não encontrado: escolha um da lista ou deixe em branco');
    return { pdv_id: pdv?.id || null, contato_id: ct?.id || pdv?.contato_id || null }; };
  $('#tOk').onclick = async () => {
    const titulo = $('#tTit').value.trim(); if (!titulo) return toast('Escreva o que fazer');
    try { const o = { titulo, tipo: document.querySelector('input[name=tt]:checked').value, data: $('#tData').value, hora: $('#tHora').value || null, duracao_min: +$('#tDur').value, descricao: $('#tDesc').value.trim() || null, ...pegarIds() };
      const estava = !novo && tarNaRota(t);
      if (novo) await db.criarTarefa({ ...o, dono: S.eu.id }); else await db.atualizarTarefa(t.id, o);
      // tarefa que estava na rota e mudou de dia (ou de negócio): a parada vai junto para a rota do novo dia
      if (estava && (o.data !== ymd(t.data) || o.pdv_id !== t.pdv_id)) { await tirarDaRota(t.pdv_id, ymd(t.data)); if (o.pdv_id) await tarefaNaRota({ ...t, ...o }); }
      if (o.pdv_id) await atualizarUm(o.pdv_id); if (t.pdv_id && t.pdv_id !== o.pdv_id) await atualizarUm(t.pdv_id);
      toast('Tarefa salva'); fim(); } catch (e) { toast(e.message); } };
  document.querySelectorAll('[data-le]').forEach(b => b.onclick = async () => { document.querySelectorAll('[data-le]').forEach(x => x.disabled = true);
    try { await responderLigEst(t, b.dataset.le, +b.dataset.dias || 0); if (t.pdv_id) await atualizarUm(t.pdv_id); fim(); } catch (e) { document.querySelectorAll('[data-le]').forEach(x => x.disabled = false); erro(e); } });
  if (!novo) {
    $('#tFeita').onclick = async () => { try { await db.atualizarTarefa(t.id, { concluida: !t.concluida, concluida_em: t.concluida ? null : new Date().toISOString() }); if (t.pdv_id) await atualizarUm(t.pdv_id); toast(t.concluida ? 'Tarefa reaberta' : 'Tarefa concluída'); fim(); } catch (e) { erro(e); } };
    if ($('#tRota')) $('#tRota').onclick = async () => { $('#tRota').disabled = true; await tarefaNaRota(t); fim(); };
    $('#tDel').onclick = async () => { try { await db.excluirTarefa(t.id); if (t.pdv_id) await atualizarUm(t.pdv_id); toast('Tarefa excluída'); fim(); } catch (e) { erro(e); } };
  }
}
window.modalTarefa = modalTarefa;
function listaTarefas(ts, vazio) {
  const h = hojeISO();
  return ts.length ? ts.map(t => `<div class="trow ${t.concluida ? 'feita' : ''}" data-tid="${t.id}"><i style="background:${TIPOS[t.tipo]?.c}"></i><div style="flex:1"><b>${esc(t.titulo)}</b><br><small style="color:${!t.concluida && ymd(t.data) < h ? '#B8402A' : 'var(--mute)'}">${dstr(ymd(t.data) + 'T12:00')}${t.hora ? ' · ' + String(t.hora).slice(0, 5) : ''} · ${TIPOS[t.tipo]?.n || ''}${t.concluida ? ' · concluída' : !t.concluida && ymd(t.data) < h ? ' · atrasada' : ''}</small></div></div>`).join('') : `<p class="empty" style="padding:6px 0">${vazio}</p>`;
}

/* =================== visita por voz (aba Tarefas) =================== */
// você fala sobre a visita; o app separa negócio / falei com / falar com / melhor horário / observação, acha o lead mapeado,
// pede confirmação e cria a tarefa (nada vai para o Bling). A localização do celular vira a do lead (novo ou só mapeado)
const NUM_PT = { uma: 1, um: 1, duas: 2, dois: 2, 'três': 3, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12 };
function horaDaFala(s) {
  const t = semAcento(String(s || '')).toLowerCase(); if (!t) return null;
  if (/meio[- ]dia/.test(t)) return '12:00';
  let m = t.match(/(\d{1,2})\s*(?:h|:|horas?)\s*(\d{2})?/) || t.match(/\b(?:as|a partir das|depois das|antes das|umas)\s+(\d{1,2})\b(?:\s*e\s*(\d{2}|meia))?/);
  let h, mi = 0;
  if (m) { h = +m[1]; mi = m[2] === 'meia' ? 30 : +m[2] || 0; }
  else { const w = t.match(/\b(uma|um|duas|dois|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)\b(?:\s*(?:horas?|e meia))?\s*(?:da|de)\s*(manha|tarde|noite)/); if (!w) return null; h = NUM_PT[w[1]]; if (/e meia/.test(w[0])) mi = 30; }
  if (h < 12 && /tarde|noite/.test(t) && h + 12 <= 23) h += 12;
  if (h > 23 || mi > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}
function diaDaFala(s, base = new Date()) {
  const t = semAcento(String(s || '')).toLowerCase(), d = new Date(base); d.setHours(12, 0, 0, 0);
  if (/depois de amanha/.test(t)) { d.setDate(d.getDate() + 2); return isoDe(d); }
  if (/\bamanha\b/.test(t)) { d.setDate(d.getDate() + 1); return isoDe(d); }
  const ds = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'], w = t.match(/\b(?:na |no |pra |para )?(domingo|segunda|terca|quarta|quinta|sexta|sabado)\b/);
  if (w) { const alvo = ds.indexOf(w[1]); let n = (alvo - d.getDay() + 7) % 7; if (!n) n = 7; d.setDate(d.getDate() + n); return isoDe(d); }
  const dm = t.match(/\bdia (\d{1,2})\b/); if (dm && +dm[1] >= 1 && +dm[1] <= 31) { const x = new Date(d); x.setDate(+dm[1]); if (x < d) x.setMonth(x.getMonth() + 1); return isoDe(x); }
  return null;
}
function lerFalaVisita(txt) {
  const t = String(txt || '').replace(/\s+/g, ' ').trim(), low = semAcento(t).toLowerCase();
  const CH = [['neg', /\b(?:o |a )?(?:negocio|cliente|estabelecimento|lugar|loja)(?: e| eh| se chama| chamad[oa]| foi)?\b/g],
    ['falei', /\b(?:falei com|conversei com|quem me atendeu foi|fui atendid[oa] p(?:or|ela|elo))\b/g],
    ['falar', /\b(?:devo falar com|tenho que falar com|preciso falar com|falar com|procurar (?:o|a|pel[oa]))\b/g],
    ['hor', /\b(?:melhor horario(?: e| eh| pra voltar)?|horario(?: bom| melhor)?(?: e| eh)?|voltar (?:as|a partir das|depois das)|retornar (?:as|a partir das|depois das))\b/g],
    ['obs', /\b(?:observacao|observacoes|obs)\b/g]];
  const ms = []; CH.forEach(([k, re]) => { let m; while ((m = re.exec(low))) ms.push({ k, i: m.index, f: m.index + m[0].length, hor: k === 'hor' && /voltar|retornar/.test(m[0]) }); });
  ms.sort((a, b) => a.i - b.i);
  const usa = []; ms.forEach(m => { if (!usa.length || m.i >= usa[usa.length - 1].f) usa.push(m); });
  const limpa = s => s.replace(/^[\s:,.\-–]+|[\s,.\-–]+$/g, '').replace(/^(?:e|eh|foi|que e)\s+/i, '').trim();
  const out = { negocio: '', falei: '', falar: '', horario: '', obs: '' }, nome = { neg: 'negocio', falei: 'falei', falar: 'falar', hor: 'horario', obs: 'obs' };
  usa.forEach((m, j) => { const fim = j + 1 < usa.length ? usa[j + 1].i : t.length; let v = limpa(t.slice(m.f, fim)); if (m.hor) v = t.slice(m.i, fim).replace(/^[\s:,.]+|[\s,.]+$/g, '');
    const c = nome[m.k]; if (c === 'falei' || c === 'falar') v = v.replace(/^(?:o|a)\s+/i, ''); if (!out[c]) out[c] = v; else if (c === 'obs') out.obs += ' ' + v; });
  if (!out.negocio) { const ant = limpa(t.slice(0, usa.length ? usa[0].i : Math.min(t.length, 60))); out.negocio = ant.split(/[,.]/)[0].slice(0, 60); }
  out.negocio = out.negocio.replace(/[.,;]+$/, '');
  // dia e hora ditos no meio de outro campo ("falar com a Camila hoje às 15h"): o trecho de tempo sai do campo e vai para o melhor horário
  const TEMPO = /\s*,?\s*\b(?:hoje|amanh[ãa]|depois de amanh[ãa]|(?:na |no )?(?:segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(?:-feira)?|dia \d{1,2}|[àa]s \d|a partir d[ao]s? \d|depois d[ao]s? \d|antes d[ao]s? \d|\d{1,2}\s*(?:h|:\d{2}|horas?)\b|meio[- ]dia|(?:de |pela |à |a )?(?:manh[ãa]|tarde|noite)\b).*$/i;
  ['falar', 'falei', 'negocio', 'obs'].forEach(c => { if (!out[c]) return; const m = out[c].match(TEMPO); if (!m || m.index === 0 && c !== 'obs') return;
    const tr = m[0].replace(/^[\s,]+/, '').replace(/[.\s]+$/, ''); if (!horaDaFala(tr) && !diaDaFala(tr) && !/\bhoje\b/i.test(tr)) return;
    if (!out.horario) out.horario = tr; else if (c !== 'obs') out.horario = (tr + ' ' + out.horario).trim(); else return;
    out[c] = out[c].slice(0, m.index).replace(/[\s,.]+$/, ''); });
  out.hora = horaDaFala(out.horario) || horaDaFala(t) || null;
  out.data = diaDaFala(t) || null;
  out.naRota = /\b(?:na rota|pra rota|para a rota|inserir na rota|colocar na rota|bota na rota|bota na rota)\b/.test(low);
  out.semLocal = /\b(?:nao (?:usa|use|atualiza|atualize|muda|mude|troca|troque) (?:a )?(?:minha )?localizacao|sem localizacao|mantem a localizacao|manter a localizacao)\b/.test(low);
  return out;
}
// leads parecidos: nome e distância da sua posição
function leadsDaFala(nome, pos) {
  const q = norm(nome).split(' ').filter(w => w.length > 2), qs = new Set(q);
  return S.pdvs.filter(p => p.lat && p.etapa !== 'fechado').map(p => { const ws = norm(p.nome).split(' ').filter(w => w.length > 2);
    const comum = ws.filter(w => qs.has(w) || [...qs].some(x => x.length > 4 && (w.startsWith(x.slice(0, 5)) || x.startsWith(w.slice(0, 5))))).length;
    const sim = q.length ? comum / Math.max(q.length, Math.min(ws.length, q.length + 1)) : 0, d = pos ? km(pos, p) : null;
    return { p, sim, d, sc: sim * 2 + (d == null ? 0 : d < 0.08 ? 1.2 : d < 0.2 ? 0.7 : d < 0.5 ? 0.3 : 0) }; })
    .filter(x => x.sim >= 0.34 || (x.d != null && x.d < 0.08)).sort((a, b) => b.sc - a.sc).slice(0, 4);
}
const distTxt = d => d == null ? '' : d < 1 ? Math.round(d * 1000) + ' m de você' : dec(d) + ' km de você';
function visitaPorVoz() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let pos = null, rec = null, ouvindo = false, final = '';
  modal(`<h3>🎙️ Visita por voz</h3><p style="color:var(--soft);margin-top:0">Fale: <b>qual o negócio</b>, <b>com quem falou</b>, <b>com quem deve falar</b>, <b>melhor horário</b> e <b>observação</b>. Se for para outro dia, diga ("amanhã", "na quinta"). Para entrar na rota, diga "coloca na rota".</p>
   <div class="row" style="gap:8px;align-items:center"><button class="btn pri" id="vzRec" style="font-size:16px;padding:10px 16px">${SR ? '● Gravar' : 'Microfone indisponível neste navegador'}</button><small id="vzGps" style="color:var(--mute)">📍 pegando sua localização…</small></div><div id="vzStt" style="margin-top:6px;font-size:13px;color:var(--soft);min-height:18px"></div>
   <label>O que você falou (dá para corrigir)</label><textarea id="vzTxt" rows="5" placeholder="Ex.: Negócio Mercado Bom Preço, falei com o João que é funcionário, falar com a Carla que é a dona, melhor horário às 15h. Observação: já compra brownie de outra marca"></textarea>
   <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="vzSeg">Continuar</button></div>`);
  const gps = () => navigator.geolocation?.getCurrentPosition(g => { pos = { lat: g.coords.latitude, lng: g.coords.longitude, prec: g.coords.accuracy }; const el = $('#vzGps'); if (el) el.innerHTML = `📍 localização pega (±${Math.round(pos.prec)} m)`; },
    e => { pos = S.minhaPos || null; const el = $('#vzGps'); if (el) el.innerHTML = pos ? '📍 usando a última localização conhecida' : '⚠️ sem localização: permita a localização para este site'; }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 20000 });
  gps();
  // gravação robusta: o reconhecimento do navegador para sozinho em pausas e às vezes não inicia; enquanto você não toca em Parar,
  // ele é reiniciado na hora e o texto vai sendo somado. No celular usa uma frase por vez (o modo contínuo do Android repete e perde trechos)
  // iPhone (Safari): modo contínuo, e o texto da sessão conta mesmo sem vir marcado como final (o Safari quase nunca marca);
  // Android: uma frase por vez, religando sozinho. O que já está no campo nunca é apagado
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(navigator.userAgent);
  let querendo = false, acum = '', sessao = '', trava = null, falhas = 0, auto = false;
  const txtEl = () => $('#vzTxt'), btn = () => $('#vzRec'), stt = t => { const el = $('#vzStt'); if (el) el.innerHTML = t; };
  const juntar = (...xs) => xs.join(' ').replace(/\s+/g, ' ').trim();
  const mostrar = () => { const el = txtEl(); if (el) el.value = juntar(acum, sessao); };
  const commit = () => { if (sessao.trim()) acum = juntar(acum, sessao); sessao = ''; mostrar(); };
  const acordado = async on => { try { if (on && navigator.wakeLock && !trava) trava = await navigator.wakeLock.request('screen'); if (!on && trava) { trava.release(); trava = null; } } catch (e) { } };
  const visual = () => { const b = btn(); if (!b) return; b.textContent = querendo ? '■ Parar' : acum ? '● Gravar mais' : '● Gravar'; b.classList.toggle('ouvindo', querendo); };
  const encerrar = msg => { querendo = false; commit(); stt(msg ?? (acum ? '✓ gravado. Confira o texto, grave mais ou toque em Continuar' : '')); visual(); acordado(false); };
  const iniciar = () => {
    if (!querendo || !$('#vzRec')) return encerrar();
    const r = new SR(); rec = r; r.lang = 'pt-BR'; r.continuous = !android; r.interimResults = true; r.maxAlternatives = 1;
    r.onstart = () => { if (rec === r) stt('<span class="vzpulso"></span> ouvindo… pode falar'); };
    r.onresult = e => { if (rec !== r) return; falhas = 0; let t = ''; for (let k = 0; k < e.results.length; k++) t += ' ' + e.results[k][0].transcript; sessao = t; mostrar(); };
    r.onerror = e => { if (rec !== r) return;
      if (/not-allowed|service-not-allowed/.test(e.error)) { if (auto) return encerrar('Pausou. Toque em ● Gravar mais para continuar.'); encerrar(''); toast(ios ? 'Permita o microfone e o Reconhecimento de Fala: Ajustes > Safari > Microfone, e Ajustes > Privacidade > Reconhecimento de Fala' : 'Permita o microfone para este site'); }
      else if (e.error === 'audio-capture') { encerrar(''); toast('Outro app está usando o microfone. Feche-o e tente de novo.'); }
      else if (e.error === 'network') { falhas++; stt('⚠️ sem internet para reconhecer a fala, tentando de novo…'); }
      else if (e.error !== 'no-speech' && e.error !== 'aborted') falhas++; };
    r.onend = () => { if (rec !== r) return; commit();
      if (querendo && falhas < 5) { auto = true; setTimeout(() => { if (querendo && rec === r) iniciar(); }, falhas ? 600 : 200); }
      else { if (falhas >= 5) toast('O reconhecimento de voz falhou. Toque em Gravar mais ou escreva no campo.'); encerrar(); } };
    try { r.start(); } catch (e) { if (auto) encerrar('Pausou. Toque em ● Gravar mais para continuar.'); else { falhas++; setTimeout(() => { if (querendo) iniciar(); }, 400); } }
  };
  const parar = () => { querendo = false; try { rec && rec.stop(); } catch (e) { } setTimeout(() => { if (!querendo) { commit(); visual(); } }, 800); visual(); };
  if (SR) $('#vzRec').onclick = () => {
    if (querendo) return parar();
    // começa de novo a partir do que está no campo (inclusive o que você corrigiu à mão); a sessão anterior é descartada sem apagar nada
    const velho = rec; rec = null; try { velho && velho.abort(); } catch (e) { }
    acum = (txtEl().value || '').trim(); sessao = ''; falhas = 0; auto = false; querendo = true; visual(); acordado(true); gps(); iniciar(); };
  document.querySelectorAll('.box button[onclick="fecharModal()"]').forEach(b => b.addEventListener('click', parar));
  $('#vzSeg').onclick = () => { parar(); const txt = $('#vzTxt').value.trim(); if (!txt) return toast('Fale ou escreva sobre a visita');
    confirmarVisitaVoz(txt, lerFalaVisita(txt), pos, new Date()); };
}
function confirmarVisitaVoz(txt, f, pos, enviadoEm) {
  const cands = leadsDaFala(f.negocio, pos), top = cands[0];
  const auto = top && (top.sim >= 0.5 || (top.d != null && top.d < 0.08 && top.sim > 0)) ? top.p.id : '';
  const data = f.data || isoDe(enviadoEm), canais = [...new Set([...CANAIS, ...S.pdvs.map(p => p.canal).filter(Boolean)])];
  const cand = x => { const p = x.p; return `<label class="vzcand"><input type="radio" name="vzL" value="${p.id}" ${p.id === auto ? 'checked' : ''}><span><b>${esc(p.nome)}</b> <small class="badge" style="background:${etapa(p.etapa).c}22">${etapa(p.etapa).n}</small><br><small style="color:var(--mute)">${esc([p.endereco, p.bairro, p.cidade].filter(Boolean).join(' · ') || 'sem endereço')}${x.d != null ? ' · ' + distTxt(x.d) : ''} · <a href="https://www.google.com/maps?q=${p.lat},${p.lng}" target="_blank" rel="noopener">ver no mapa ↗</a></small></span></label>`; };
  modal(`<h3>Confirme a visita</h3>
   <label>Negócio</label><input id="vzNeg" value="${esc(f.negocio)}">
   <div class="sect" style="margin-top:8px"><h3 style="margin:0 0 4px">É este lead?</h3>${cands.length ? '<small style="color:var(--mute)">Achei no mapa (nome e localização). Confirme para vincular a tarefa a ele.</small>' : '<small style="color:var(--mute)">Não achei nenhum lead com esse nome perto de você.</small>'}
    <div id="vzCands">${cands.map(cand).join('')}<label class="vzcand"><input type="radio" name="vzL" value="" ${auto ? '' : 'checked'}><span><b>Criar novo lead</b> <small style="color:var(--mute)">com o nome acima, na sua localização</small></span></label></div>
    <div class="mbusca" style="margin-top:6px"><input id="vzBusca" autocomplete="off" placeholder="🔍 Buscar outro lead pelo nome…"><div id="vzSug" class="sugs"></div></div>
    <div id="vzNovoCanal" style="margin-top:6px"><label>Tipo de negócio (lead novo)</label><select id="vzCanal"><option value="">—</option>${canais.map(c => `<option>${esc(c)}</option>`).join('')}</select></div></div>
   <div class="row"><div style="flex:1"><label>Falei com</label><input id="vzFalei" value="${esc(f.falei)}"></div><div style="flex:1"><label>Falar com</label><input id="vzFalar" value="${esc(f.falar)}"></div></div>
   <label>Melhor horário</label><input id="vzHorTxt" value="${esc(f.horario)}">
   <div class="row"><div style="flex:1"><label>Dia da tarefa</label><input id="vzData" type="date" value="${data}"></div><div style="flex:1"><label>Hora</label><input id="vzHora" type="time" value="${f.hora || ''}"></div></div>
   <label>Observação</label><textarea id="vzObs" rows="2">${esc(f.obs)}</textarea>
   <label class="chkbox" style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="vzLoc" style="width:auto"> <span id="vzLocTxt"></span></label>
   <label class="chkbox" style="display:flex;gap:8px;align-items:center;margin-top:6px"><input type="checkbox" id="vzRota" style="width:auto" ${f.naRota ? 'checked' : ''}> <span>Inserir na rota do dia da tarefa (prospecção)</span></label>
   <details style="margin-top:8px"><summary style="cursor:pointer;color:var(--mute);font-size:12px">O que você falou</summary><small style="color:var(--soft)">${esc(txt)}</small></details>
   <p class="msg" id="vzMsg"></p>
   <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" id="vzVolta">Voltar</button><button class="btn pri" id="vzOk">Criar tarefa</button></div>`);
  const sel = () => { const v = document.querySelector('input[name=vzL]:checked')?.value || ''; return v ? S.pdvs.find(p => p.id === v) : null; };
  const atual = () => { const p = sel(); $('#vzNovoCanal').style.display = p ? 'none' : '';
    const pode = !!pos, padrao = pos && !f.semLocal && (!p || p.etapa === 'mapeado');
    $('#vzLoc').disabled = !pode; $('#vzLoc').checked = !!padrao;
    $('#vzLocTxt').innerHTML = !pos ? '⚠️ Sem a sua localização' : p ? `Trocar a localização de <b>${esc(p.nome)}</b> pela sua (±${Math.round(pos.prec || 0)} m)${p.etapa !== 'mapeado' ? ' <small style="color:var(--mute)">· não é só mapeado: desmarcado</small>' : ''}` : `Usar a sua localização no lead novo (±${Math.round(pos.prec || 0)} m)`; };
  const ligar = () => document.querySelectorAll('input[name=vzL]').forEach(r => r.onchange = atual); ligar(); atual();
  $('#vzBusca').oninput = () => { const q = norm($('#vzBusca').value), sug = $('#vzSug'); if (q.length < 2) { sug.style.display = 'none'; return; }
    const l = S.pdvs.filter(p => norm(p.nome).includes(q)).slice(0, 8); sug.innerHTML = l.map(p => `<div data-pk="${p.id}"><b>${esc(p.nome)}</b> <small>${esc(p.bairro || '')} · ${etapa(p.etapa).n}</small></div>`).join('') || '<div><small>Nada encontrado</small></div>'; sug.style.display = 'block';
    sug.querySelectorAll('[data-pk]').forEach(d => d.onmousedown = e => { e.preventDefault(); const p = S.pdvs.find(x => x.id === d.dataset.pk); if (!document.querySelector(`input[name=vzL][value="${p.id}"]`)) $('#vzCands').insertAdjacentHTML('afterbegin', cand({ p, d: pos && p.lat ? km(pos, p) : null }));
      document.querySelector(`input[name=vzL][value="${p.id}"]`).checked = true; sug.style.display = 'none'; $('#vzBusca').value = ''; ligar(); atual(); }); };
  $('#vzVolta').onclick = () => { visitaPorVoz(); setTimeout(() => { if ($('#vzTxt')) $('#vzTxt').value = txt; }, 0); };
  $('#vzOk').onclick = async () => {
    const nome = $('#vzNeg').value.trim(), msg = t => { $('#vzMsg').innerHTML = t; }; if (!nome) return msg('Coloque o nome do negócio.');
    let p = sel(); const usaLoc = $('#vzLoc').checked && pos, dia = $('#vzData').value || isoDe(enviadoEm), hora = $('#vzHora').value || null;
    if (!p && !usaLoc) return msg('Para criar um lead novo preciso da sua localização (ou escolha um lead da lista).');
    const falei = $('#vzFalei').value.trim(), falar = $('#vzFalar').value.trim(), horTxt = $('#vzHorTxt').value.trim(), obs = $('#vzObs').value.trim();
    $('#vzOk').disabled = true; $('#vzOk').textContent = 'Salvando…';
    try {
      const melhor = [falar ? 'falar com ' + falar : '', horTxt].filter(Boolean).join(' · ') || null;
      if (!p) { const g = await geoReverso(pos.lat, pos.lng);
        p = await db.criarPdv({ nome, etapa: 'visitado', canal: $('#vzCanal').value || null, geo_precisao: 'exata', lat: pos.lat, lng: pos.lng, endereco: g.rua || null, bairro: g.bairro || null, cidade: g.cidade || null, ...(g.cep ? { cep: g.cep } : {}), ...(g.uf ? { uf: g.uf } : {}), regiao: await garantirRegiao(pos.lng, pos.lat, g.cidade), potencial: 3, observacao: obs || null, melhor_horario: melhor, origem: 'manual', criado_por: S.eu.id }); }
      else { const patch = { ...(melhor ? { melhor_horario: melhor } : {}), ...(p.etapa === 'mapeado' ? { etapa: 'visitado' } : {}) };
        if (usaLoc) { const g = await geoReverso(pos.lat, pos.lng); Object.assign(patch, { lat: pos.lat, lng: pos.lng, geo_precisao: 'exata', ...(g.rua ? { endereco: g.rua } : {}), ...(g.bairro ? { bairro: g.bairro } : {}), ...(g.cidade ? { cidade: g.cidade } : {}), ...(g.cep ? { cep: g.cep } : {}), ...(g.uf ? { uf: g.uf } : {}) }); }
        if (Object.keys(patch).length) await db.atualizarPdv(p.id, patch); }
      const desc = ['🎙️ Visita por voz · ' + enviadoEm.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }), falei && 'Falei com: ' + falei, falar && 'Falar com: ' + falar, horTxt && 'Melhor horário: ' + horTxt, obs && 'Observação: ' + obs].filter(Boolean).join('\n');
      await db.criarTarefa({ titulo: `Visitar ${nome}${falar ? ' · falar com ' + falar.split(/,| que /)[0] : ''}`, tipo: 'visita', data: dia, hora, duracao_min: 15, pdv_id: p.id, contato_id: p.contato_id || null, descricao: desc, dono: S.eu.id });
      // a saída da rota de prospecção é recalculada a partir daqui (hora e lugar deste áudio)
      if (pos) { const ap = { ...(S.base.regras.audio_pos || {}), [S.eu.id]: { em: enviadoEm.toISOString(), lat: pos.lat, lng: pos.lng } }; await db.salvarRegra('audio_pos', ap).catch(() => { }); S.base.regras.audio_pos = ap; }
      await atualizarUm(p.id); await garantirCep(p.id).catch(() => { });
      if ($('#vzRota').checked) await porNaRotaHoje(p.id, false, dia, 'prospeccao');
      fecharModal(); toast(`Tarefa criada para ${nome}${$('#vzRota')?.checked ? ' e na rota' : ''}`); if (S.aba === 'agenda') telaAgenda(); else if (S.aba === 'tarefas') telaTarefas();
    } catch (e) { $('#vzOk').disabled = false; $('#vzOk').textContent = 'Criar tarefa'; msg('Erro: ' + esc(e.message)); }
  };
}
// tira um negócio da sua rota de um dia (quando a tarefa muda de dia)
async function tirarDaRota(id, dia) {
  const r = await db.obterRota(dia, S.eu.id).catch(() => null); if (!r) return;
  await db.salvarRota({ data: dia, motorista: S.eu.id, tipo: r.tipo, inicio: r.inicio, fim: r.fim, incluir: (r.incluir || []).filter(x => x !== id), tirar: r.tirar || [], paradas: (r.paradas || []).filter(x => x.id !== id) });
  const ag = { ...(S.base.regras.agendados_rota || {}) }; if (ag[id] === dia) { delete ag[id]; await db.salvarRegra('agendados_rota', ag).catch(() => { }); S.base.regras.agendados_rota = ag; }
}
const tarNaRota = t => t.pdv_id && (S.base.regras.agendados_rota || {})[t.pdv_id] === ymd(t.data);
async function tarefaNaRota(t) { if (!t.pdv_id) return toast('Ligue a tarefa a um negócio para pôr na rota'); const p = S.pdvs.find(x => x.id === t.pdv_id);
  if (!p?.lat) return toast('Esse negócio não tem localização'); await porNaRotaHoje(t.pdv_id, false, ymd(t.data), PROSP_ETAPAS.includes(p.etapa) ? 'prospeccao' : 'reposicao'); }

/* =================== carteira =================== */
let ord = { k: 'nome', d: 1 };
// seleção múltipla em lista suspensa (vazio = todos)
const msHtml = (id, opts, atalhos = []) => `<div class="msel" id="${id}"><button type="button" class="msbtn" id="${id}Btn"></button><div class="msmenu" id="${id}Menu" hidden>${atalhos.length ? `<div class="msatalhos">${atalhos.map(([k, n]) => `<button type="button" data-msk="${k}">${n}</button>`).join('')}</div>` : ''}${opts.map(o => `<label><input type="checkbox" value="${o.k}">${o.c ? `<i class="dot" style="background:${o.c}"></i>` : ''}${esc(o.n)}</label>`).join('')}</div></div>`;
function msLigar(id, set, todos, plural, nomeDe, aoMudar, atalhos = {}) {
  const btn = $('#' + id + 'Btn'), menu = $('#' + id + 'Menu'), ins = [...menu.querySelectorAll('input')];
  const rot = () => { ins.forEach(i => i.checked = set.has(i.value)); btn.textContent = !set.size ? todos : set.size === 1 ? nomeDe([...set][0]) : `${set.size} ${plural}`; btn.classList.toggle('on', set.size > 0); };
  btn.onclick = e => { e.stopPropagation(); document.querySelectorAll('.msmenu').forEach(m => { if (m !== menu) m.hidden = true; }); menu.hidden = !menu.hidden; };
  menu.onclick = e => e.stopPropagation();
  ins.forEach(i => i.onchange = () => { i.checked ? set.add(i.value) : set.delete(i.value); rot(); aoMudar(); });
  menu.querySelectorAll('[data-msk]').forEach(b => b.onclick = () => { set.clear(); (atalhos[b.dataset.msk] || []).forEach(k => set.add(k)); rot(); aoMudar(); });
  if (!S.msFecha) { S.msFecha = true; document.addEventListener('click', () => document.querySelectorAll('.msmenu').forEach(m => { if (!m.closest('.mfpanel')) m.hidden = true; })); }
  rot();
}
function telaCarteira() {
  const FC = S.fil.cartMs = S.fil.cartMs || { et: new Set(), pr: new Set() };
  const RP = {}; let RU = S.rupCache || {};
  $('#main').innerHTML = `<section class="view on"><div class="tablewrap"><div class="toolbar"><input id="q" placeholder="Buscar PDV…" style="width:240px">${msHtml('tEt', ETAPAS.map(e => ({ k: e.k, n: e.n, c: e.c })), [['todas', 'Todas'], ['carteira', 'Carteira'], ['prosp', 'Prospecção']])}${msHtml('tPr', [...Object.entries(PRIOR).map(([k, x]) => ({ k, n: 'Reativar · ' + x.n })), { k: '-', n: 'Sem prioridade definida' }], [['todas', 'Todas']])}<span id="tN" style="color:var(--mute)"></span><button class="btn pri" id="tNovo" style="margin-left:auto">+ Novo negócio</button></div><table id="tbl" class="sem-cartao"></table></div></section>`;
  const cols = [['nome', 'PDV'], ['regiao', 'Região'], ['canal', 'Canal'], ['etapa', 'Etapa'], ['classe', 'Classe'], ['potencial', 'Potencial'], ['so', 'Sell-out médio'], ['rup', 'Ruptura'], ['ultima_compra', 'Última compra'], ['proxima_reposicao', 'Próx. reposição'], ['pr', 'Reativar']];
  const desenhaT = () => {
    const q = $('#q').value.toLowerCase(), et = FC.et, pr = FC.pr;
    let ds = S.pdvs.filter(p => (!et.size || et.has(p.etapa)) && (!pr.size || (pr.has('-') && !(REATIVAR.includes(p.etapa) && p.prioridade_reativacao)) || (REATIVAR.includes(p.etapa) && pr.has(p.prioridade_reativacao))) && (!q || p.nome.toLowerCase().includes(q))).map(p => { const s = (S.sellouts[p.id] || []).slice(-6), rp = RP[p.id]; return { ...p, so: s.length ? s.reduce((a, x) => a + x.sellout, 0) / s.length : rp ? rp.un / rp.n : null, soPed: !s.length && !!rp, ultima_compra: rp?.ult || null, rup: RU[p.id] ? RU[p.id].r : null, rupI: RU[p.id], pr: REATIVAR.includes(p.etapa) ? PRIOR[p.prioridade_reativacao]?.v || 0 : 0 }; });
    ds.sort((a, b) => { const nul = ord.k === 'rup' ? -1 : '', x = a[ord.k] ?? nul, y = b[ord.k] ?? nul; return (x > y ? 1 : x < y ? -1 : 0) * ord.d; });
    $('#tN').textContent = ds.length + ' pontos';
    $('#tbl').innerHTML = `<tr>${cols.map(([k, n]) => `<th data-k="${k}">${n}${ord.k === k ? (ord.d > 0 ? ' ↑' : ' ↓') : ''}</th>`).join('')}</tr>` + ds.map(p => `<tr data-id="${p.id}" style="cursor:pointer"><td><b>${esc(p.nome)}</b></td><td>${p.regiao || '—'}</td><td>${esc(p.canal || '')}</td><td><i class="dot" style="background:${etapa(p.etapa).c}"></i> ${etapa(p.etapa).n}</td><td>${p.classe || '—'}</td><td>${'★'.repeat(p.potencial || 0)}</td><td ${p.soPed ? 'title="Média de unidades por pedido (Bling)"' : ''}>${p.so === null ? '—' : Math.round(p.so) + ' un.' + (p.soPed ? '<small style="color:var(--mute)"> /pedido</small>' : '')}</td><td title="${p.rupI ? `${p.rupI.z} de ${p.rupI.n} sabores zerados nas ${p.rupI.vis} últimas contagens` : 'sem contagens'}">${p.rup == null ? '—' : `<span style="color:${p.rup === 0 ? 'var(--t-ok)' : p.rup <= 0.2 ? 'var(--car-d)' : 'var(--t-bad)'};font-weight:600">${Math.round(p.rup * 100)}%</span>`}</td><td>${p.ultima_compra ? dataLonga(p.ultima_compra) + `<br><small style="color:var(--mute)">há ${Math.floor((Date.now() - new Date(p.ultima_compra)) / DIA)} dias</small>` : '—'}</td><td>${p.proxima_reposicao || agendadoRota(p) ? proxRepTxt(p) : '—'}</td><td>${seloPrior(p).replace('Reativar · ', '') || '—'}</td></tr>`).join('');
    $('#tbl').querySelectorAll('th').forEach(th => th.onclick = () => { ord = { k: th.dataset.k, d: ord.k === th.dataset.k ? -ord.d : 1 }; desenhaT(); });
    $('#tbl').querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => abrirPerfil(tr.dataset.id));
  };
  manter('carteira', ['q']);
  $('#tNovo').onclick = () => abrirCadastro(null, ETAPAS_CAD.includes(FC.et.size === 1 ? [...FC.et][0] : '') ? [...FC.et][0] : 'visitado');
  msLigar('tEt', FC.et, 'Todas as etapas', 'etapas', k => etapa(k).n, desenhaT, { todas: [], carteira: CART, prosp: PROSP });
  msLigar('tPr', FC.pr, 'Toda prioridade de reativação', 'prioridades', k => k === '-' ? 'Sem prioridade' : 'Reativar · ' + PRIOR[k].n, desenhaT, { todas: [] });
  $('#q').oninput = desenhaT; desenhaT();
  db.rupturaPorPdv().then(r => { RU = S.rupCache = r; if ($('#tbl')) desenhaT(); }).catch(() => { });
  db.resumoPedidos().then(ls => { ls.forEach(o => { const x = RP[o.pdv_id] = RP[o.pdv_id] || { n: 0, un: 0, ult: null }; x.n++; x.un += Number(o.unidades) > 0 ? Number(o.unidades) : Math.round((Number(o.valor) || 0) / 4.6); if (!x.ult || o.criado_em > x.ult) x.ult = o.criado_em; }); if ($('#tbl')) desenhaT(); }).catch(() => { });
}

/* =================== abertura de cliente =================== */
const encVenda = id => { const e = (S.base.regras.encomendas || {})[id]; return e?.tipo === 'venda' ? e : null; };
function telaAbertura() {
  const elig = S.pdvs.filter(p => p.etapa !== 'perdido' && p.etapa !== 'fechado').sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const ehCli = x => ['avaliacao', 'ativo', 'risco', 'revisao', 'consignado'].includes(x.etapa);
  if (!S.abPdv || !elig.some(p => p.id === S.abPdv)) S.abPdv = (elig.find(p => p.id === S.sel && !ehCli(p)) || elig.find(p => p.etapa === 'negociacao') || elig.find(p => !ehCli(p)) || {}).id;
  const p = S.pdvs.find(x => x.id === S.abPdv);
  const jaCliente = p && ehCli(p);
  // cliente que já compra: a venda é feita no mesmo checkout da reposição (conta o expositor, registra a saída do produto)
  if (jaCliente && !encVenda(p.id)) { const v = S.vendaVolta; S.vendaVolta = null; S.abPdv = null; S.contando = p.id; S.repVolta = v?.aba ? { aba: v.aba, id: p.id } : { aba: 'abertura' }; return irPara('reposicao'); }
  const ex = S.base.expositores;
  $('#main').innerHTML = `<section class="view on"><div class="dash"><div class="panel">
  <div class="row" style="justify-content:space-between;flex-wrap:wrap"><h3 style="font-family:var(--fh);font-size:22px;font-weight:600;margin:0">${jaCliente ? 'Nova venda' : 'Cadastrar venda'}</h3><button class="btn" id="oCad">+ Cadastrar ponto</button></div>
  ${p ? `<div class="atalhos"><b>Atalhos do pedido</b><button class="mini ultped" id="oUlt" title="Preenche as quantidades com o último pedido deste cliente">↻ Último pedido</button>${KITS.map((k, i) => `<button class="mini" data-kit="${i}">+ ${k.n}</button>`).join('')}<span class="atsep"></span><button class="mini" id="oZera">Zerar tudo</button></div>` : '<p class="empty">Nenhum PDV disponível. Cadastre um ponto no mapa primeiro.</p>'}
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px">
   <div style="position:relative"><label class="lb">Cliente</label><input id="oBusca" autocomplete="off" placeholder="Digite o nome, razão social ou bairro…" value="${p ? esc(p.nome) + ' · ' + etapa(p.etapa).n : ''}" style="width:100%"><div id="oSug" class="sugs"></div></div>
   ${jaCliente ? `<div style="align-self:end;color:var(--soft);font-size:13px">Já é cliente (${etapa(p.etapa).n}): lança só o pedido, sem mexer na etapa nem no expositor.</div><div style="display:none">` : '<div style="display:contents">'}
   <div><label class="lb">Expositor</label><select id="oExp" style="width:100%">${ex.map(e => `<option value="${e.id}">${esc(e.nome)} · ${e.capacidade} un.</option>`).join('')}<option value="">Sem expositor</option></select></div>
   <div><label class="lb">Pedido mínimo combinado (R$)</label><input id="oMin" type="number" step="10" value="150" style="width:100%"></div>
   <div><label class="lb">Repor a cada</label><select id="oCad" style="width:100%"><option value="">${cadPadrao().avaliacao || 7} dias (padrão da avaliação)</option><option value="10">10 dias</option><option value="14">14 dias</option></select></div></div></div>
  <div class="row" style="justify-content:space-between;flex-wrap:wrap;margin:16px 0 6px"><h3 style="margin:0">Itens do pedido</h3></div><div id="oItens" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:8px 18px"></div><small style="color:var(--mute)">O preço ao lado de cada linha vale para todos os sabores dela. Em laranja: diferente da tabela do Bling.</small>
  <div class="row" style="justify-content:space-between;margin-top:14px;flex-wrap:wrap"><div><b id="oUn">0</b> unidades · <span id="oInfo" style="color:var(--soft)"></span></div><div style="text-align:right"><small id="oDesc" style="display:block;color:var(--soft);font-size:12.5px"></small><div style="font-family:var(--fh);font-size:26px" id="oTot">R$ 0,00</div></div></div>
  ${jaCliente ? '' : `<label class="chkcomp oconsl" style="margin-top:16px"><input type="checkbox" id="oCons"> 🤝 <b>Consignado</b>: deixar no cliente sem cobrar agora; na 1ª reposição cobra só o que vendeu</label>
  <div id="oConsInfo" class="esteira" hidden style="margin-top:8px"><b>Abertura em consignado.</b> Nada é cobrado nem vai para o Bling agora. O cliente entra no funil em <b>Consignado</b> e na rota; na próxima visita você conta o que sobrou, cobra só o vendido (aí sim vira pedido no Bling) e ele passa a ser cliente normal. <b id="oConsV"></b></div>`}
  <div id="oPagWrap"><h3 style="margin:16px 0 6px">Pagamento</h3><div class="row" style="flex-wrap:wrap;gap:14px;align-items:flex-end"><div class="pay" style="margin:0">${FORMAS.map((c, i) => `<label><input type="radio" name="oc" value="${c}" ${i === 0 ? 'checked' : ''}> ${c}</label>`).join('')}</div>
   <label class="chkcomp" style="margin:0"><input type="checkbox" id="oPago"> <b>Pago</b>, já recebi (dá baixa no Bling)</label><select id="oPagoC" hidden title="Conta onde o pagamento caiu" style="width:auto;max-width:190px"></select>
   <label class="chkcomp" style="margin:0"><input type="checkbox" id="oNf" ${p && nfCliente(p.id) ? 'checked' : ''}> 🧾 <b>Pediu NF</b></label>
   <div id="oVencBox"><label class="lb">Vencimento</label><div class="row" style="gap:6px;flex-wrap:nowrap"><input id="oVenc" type="date" value="${vencPadrao(FORMAS[0])}">${atalhoPrazo('oprz')}</div></div>
   <div id="oNBol"><label class="lb">Boletos</label><div class="nbol">${[1, 2, 3, 4].map(n => `<button type="button" data-nbol="${n}" class="${n === 1 ? 'on' : ''}">${n}×</button>`).join('')}</div></div></div>
  <label class="chkcomp"><input type="checkbox" id="oDiv"> Dividir o pagamento (entrada, vários boletos, Pix + cartão…)</label>
  <label class="chkcomp"><input type="checkbox" id="oFrete"> 🚚 Entrega terceirizada</label>
  <div id="oFreteBox" class="divpag" hidden><div class="row"><label class="lb" style="margin:0">Custo da entrega</label><input id="oFreteV" type="number" step="0.01" min="0" inputmode="decimal" placeholder="R$" style="width:120px"></div>
   <div class="row frq"><label><input type="radio" name="ofq" value="1" checked> Cobrar do cliente <small>(soma no pedido)</small></label><label><input type="radio" name="ofq" value="0"> Por nossa conta <small>(só registra o custo)</small></label></div></div>
  <div id="oDivBox" class="divpag" hidden><div id="oParc"></div>
   <div class="row" style="justify-content:space-between"><button type="button" class="mini" id="oAddParc">+ parcela</button><small id="oParcInfo" style="color:var(--mute)"></small></div></div></div>
  ${caixaPix()}${blocoEntrega('o', p && encVenda(p.id))}
  <label class="lb">Observação</label><textarea id="oObs" rows="2" style="width:100%"></textarea>
  <div class="row" style="margin-top:12px;justify-content:flex-end;gap:14px;flex-wrap:wrap"><label style="display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="oPadrao" checked style="width:auto"> Guardar os preços como padrão deste cliente</label><label style="display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="oBling" checked style="width:auto"> Criar o pedido no Bling</label><button class="btn pri" id="oSave" ${p ? '' : 'disabled'}>Lançar venda</button></div></div></div></section>`;
  const fill = () => { const e = +$('#oExp').value; let l = ''; $('#oItens').innerHTML = S.base.produtos.map(pr => { const pc = S.precosCli?.[pr.id], v = pc != null ? Number(pc) : Number(pr.preco);
    const h = pr.linha !== l ? `<div class="linha-h"><span>${esc(l = pr.linha)}</span><label class="preco" title="Tabela: ${brl(pr.preco)} · vale para todos os sabores da linha">R$ <input type="number" step="0.05" min="0" class="olp" data-linha="${esc(pr.linha)}" data-tab="${pr.preco}" value="${v.toFixed(2)}"></label><small>por unidade</small></div>` : '';
    return h + `<div class="item-v"><span>${esc(pr.sabor)}</span><input type="hidden" class="opr" data-p="${pr.id}" data-linha="${esc(pr.linha)}" data-tab="${pr.preco}" value="${v.toFixed(2)}">${stepper('oq', 0, false, `data-p="${pr.id}"`)}</div>`; }).join('');
    document.querySelectorAll('.olp').forEach(i => i.oninput = () => { document.querySelectorAll('.opr').forEach(o => { if (o.dataset.linha === i.dataset.linha) o.value = i.value; }); calc(); }); ligarSteppers($('#oItens')); calc(); };
  const cond = () => document.querySelector('input[name=oc]:checked').value;
  const freteAtual = () => { const on = $('#oFrete')?.checked, v = on ? Math.round((+$('#oFreteV').value || 0) * 100) / 100 : 0; return { v, cobrado: on && v > 0 && document.querySelector('input[name=ofq]:checked')?.value === '1' }; };
  const precoDe = pid => +(document.querySelector(`.opr[data-p="${pid}"]`)?.value) || 0;
  const tabDe = pid => +(document.querySelector(`.opr[data-p="${pid}"]`)?.dataset.tab) || 0;
  const calc = () => { const qs = [...document.querySelectorAll('.oq')], un = qs.reduce((a, i) => a + (+i.value || 0), 0); let tot = qs.reduce((a, i) => a + (+i.value || 0) * precoDe(i.dataset.p), 0), c = cond();
    const desc = qs.reduce((a, i) => a + (+i.value || 0) * Math.max(0, tabDe(i.dataset.p) - precoDe(i.dataset.p)), 0), acima = qs.reduce((a, i) => a + (+i.value || 0) * Math.max(0, precoDe(i.dataset.p) - tabDe(i.dataset.p)), 0);
    $('#oDesc').innerHTML = desc > 0.004 || acima > 0.004 ? `Tabela ${brl(tot + desc - acima)}${desc > 0.004 ? ` · <b style="color:var(--t-ok)">desconto − ${brl(desc)}</b>` : ''}${acima > 0.004 ? ` · <b style="color:var(--car-d)">acima da tabela + ${brl(acima)}</b>` : ''}` : '';
    document.querySelectorAll('.olp').forEach(i => i.parentElement.classList.toggle('custom', Math.abs((+i.value || 0) - +i.dataset.tab) > 0.001));
    const fr = freteAtual(); if (fr.cobrado) tot += fr.v;
    $('#oUn').textContent = un; $('#oTot').textContent = brl(tot); if (fr.v) $('#oDesc').innerHTML += `${$('#oDesc').innerHTML ? ' · ' : ''}🚚 entrega ${brl(fr.v)}${fr.cobrado ? ' (no total)' : ' por nossa conta'}`;
    $('#oInfo').textContent = tot && tot < (+$('#oMin').value || 0) ? 'abaixo do pedido mínimo' : '';
    restoParc(tot); return { un, tot, c }; };
  // parcelas: cada linha com forma, valor e vencimento; a última fica com o restante
  const vencDe = (f, i) => vencPadrao(f, f === 'Boleto' ? 7 * (i + 1) : 0);
  const linhaParc = (f, i, v = '') => `<div class="row parc" data-i="${i}"><select class="pf">${FORMAS.map(x => `<option ${x === f ? 'selected' : ''}>${x}</option>`).join('')}</select>
    <input class="pv" type="number" step="0.01" min="0" inputmode="decimal" placeholder="Valor" value="${v}"><b class="pr" hidden></b><input class="pd" type="date" value="${vencDe(f, i)}"><button type="button" class="mini px" title="Tirar parcela">✕</button></div>`;
  function montarParc(lista) { $('#oParc').innerHTML = lista.map((x, i) => linhaParc(x.f, i, x.v ?? '')).join(''); ligarParc(); calc(); }
  function ligarParc() { const ls = [...document.querySelectorAll('#oParc .parc')];
    ls.forEach((l, i) => { const ult = i === ls.length - 1; l.querySelector('.pv').hidden = ult; l.querySelector('.pr').hidden = !ult; l.querySelector('.px').hidden = ls.length <= 2;
      l.querySelector('.pv').oninput = () => calc(); l.querySelector('.pf').onchange = e => { const nBol = ls.slice(0, i).filter(x => x.querySelector('.pf').value === 'Boleto').length; l.querySelector('.pd').value = vencDe(e.target.value, nBol); }; // 1º boleto em 7 dias, 2º em 14…
      l.querySelector('.px').onclick = () => { l.remove(); ligarParc(); calc(); }; }); }
  function restoParc(tot) { const ls = [...document.querySelectorAll('#oParc .parc')]; if (!ls.length) return;
    const pagos = ls.slice(0, -1).reduce((a, l) => a + (+l.querySelector('.pv').value || 0), 0), resto = Math.round((tot - pagos) * 100) / 100;
    ls[ls.length - 1].querySelector('.pr').textContent = brl(Math.max(0, resto)); $('#oParcInfo').textContent = resto < 0 ? 'as parcelas passam do total' : `${ls.length} parcelas · total ${brl(tot)}`; }
  const lerParc = tot => { const ls = [...document.querySelectorAll('#oParc .parc')]; let soma = 0;
    return ls.map((l, i) => { const ult = i === ls.length - 1, v = ult ? Math.round((tot - soma) * 100) / 100 : Math.round((+l.querySelector('.pv').value || 0) * 100) / 100; soma += v;
      return { forma: l.querySelector('.pf').value, valor: v, vencimento: l.querySelector('.pd').value || null }; }); };
  if ($('#oCons')) $('#oCons').onchange = () => { const on = $('#oCons').checked; $('#oPagWrap').hidden = on; $('#oConsInfo').hidden = !on;
    const lb = $('#oBling')?.closest('label'); if (lb) lb.style.display = on ? 'none' : 'flex';
    $('#oSave').textContent = on ? '🤝 Deixar em consignado' : 'Lançar venda'; const t = calc(); if ($('#oConsV')) $('#oConsV').textContent = t.un ? `Deixando ${t.un} un. · ${brl(t.tot)} em mercadoria.` : ''; };
  const abrirDiv = on => { $('#oDiv').checked = on; $('#oDivBox').hidden = !on; document.querySelector('.pay').classList.toggle('apagado', on); $('#oVencBox').classList.toggle('apagado', on); };
  $('#oDiv').onchange = () => { abrirDiv($('#oDiv').checked); if ($('#oDiv').checked && !document.querySelector('#oParc .parc')) montarParc([{ f: 'Pix', v: '' }, { f: cond() === 'Boleto' ? 'Boleto' : 'Cartão' }]); };
  $('#oFrete').onchange = () => { $('#oFreteBox').hidden = !$('#oFrete').checked; calc(); }; $('#oFreteV').oninput = () => calc(); document.querySelectorAll('input[name=ofq]').forEach(x => x.onchange = () => calc());
  $('#oAddParc').onclick = () => { const ls = document.querySelectorAll('#oParc .parc'); if (ls.length >= 6) return toast('Até 6 parcelas');
    $('#oParc').insertAdjacentHTML('beforeend', linhaParc(ls[ls.length - 1]?.querySelector('.pf').value || 'Boleto', ls.length)); ligarParc(); calc(); };
  // atalho: número de boletos divide o total em parcelas iguais com vencimento a cada 7 dias
  document.querySelectorAll('[data-nbol]').forEach(b => b.onclick = () => { const n = +b.dataset.nbol; document.querySelectorAll('[data-nbol]').forEach(x => x.classList.toggle('on', x === b));
    if (n === 1) { abrirDiv(false); $('#oParc').innerHTML = ''; return; }
    const tot = calc().tot, cada = tot ? Math.floor(tot / n * 100) / 100 : ''; abrirDiv(true); montarParc(Array.from({ length: n }, () => ({ f: 'Boleto', v: cada }))); });
  const mostraNBol = () => { $('#oNBol').hidden = cond() !== 'Boleto'; }; mostraNBol();
  let oPagoMexeu = false; $('#oPago').onchange = () => { oPagoMexeu = true; };
  document.querySelectorAll('input[name=oc]').forEach(x => x.onchange = () => { mostraNBol(); $('#oVenc').value = vencPadrao(cond()); document.querySelector('.oprz').hidden = cond() !== 'Boleto'; });
  document.querySelector('.oprz').hidden = cond() !== 'Boleto';
  document.querySelectorAll('.oprz [data-prz]').forEach(b => b.onclick = () => { $('#oVenc').value = vencPadrao('Boleto', +b.dataset.prz); });
  document.querySelectorAll('[data-kit]').forEach(b => b.onclick = () => { const k = KITS[+b.dataset.kit]; Object.entries(k.q).forEach(([cod, q]) => { const pr = S.base.produtos.find(x => x.bling_codigo === cod), inp = pr && document.querySelector(`.oq[data-p="${pr.id}"]`); if (inp) inp.value = (+inp.value || 0) + q; }); calc(); });
  $('#oZera').onclick = () => { document.querySelectorAll('.oq').forEach(i => i.value = 0); calc(); };
  if ($('#oUlt')) $('#oUlt').onclick = async () => { const b = $('#oUlt'); b.disabled = true; b.textContent = 'Buscando…';
    try { const u = await db.ultimoPedidoItens(p.id); b.disabled = false; b.textContent = '↻ Último pedido';
      if (!u) return toast('Este cliente ainda não tem pedidos');
      if (!u.itens.length) return toast(`O último pedido (${dstr(u.criado_em)}) não tem itens detalhados`);
      document.querySelectorAll('.oq').forEach(i => i.value = 0);
      let n = 0; u.itens.forEach(i => { const inp = document.querySelector(`.oq[data-p="${i.produto_id}"]`); if (inp) { inp.value = (+inp.value || 0) + Math.round(+i.quantidade); n += Math.round(+i.quantidade); } });
      calc(); toast(`Copiado o pedido de ${dstr(u.criado_em)}: ${n} un. Ajuste o que precisar.`);
    } catch (e) { b.disabled = false; b.textContent = '↻ Último pedido'; erro(e); } };
  const bu = $('#oBusca'), sug = $('#oSug');
  const listar = () => { const q = norm(bu.value).trim(), ls = elig.filter(x => !q || norm([x.nome, x.razao_social, x.bairro, x.cidade].filter(Boolean).join(' ')).includes(q)).slice(0, 12);
    sug.innerHTML = ls.map(x => `<div data-pick="${x.id}"><b>${esc(x.nome)}</b> <small style="color:${etapa(x.etapa).c};font-weight:700">${etapa(x.etapa).n}</small><br><small style="color:var(--mute)">${esc([x.bairro, x.cidade].filter(Boolean).join(' · '))}</small></div>`).join('') || '<div style="color:var(--mute)">Nenhum cliente encontrado</div>';
    sug.style.display = 'block'; sug.querySelectorAll('[data-pick]').forEach(d => d.onmousedown = e => { e.preventDefault(); S.abPdv = d.dataset.pick; telaAbertura(); }); };
  bu.onfocus = () => { bu.select(); listar(); }; bu.oninput = listar; bu.onblur = () => setTimeout(() => { sug.style.display = 'none'; }, 150);
  $('#oCad').onclick = () => abrirCadastro(null);
  $('#oExp').onchange = fill; const sec = $('#main section'); sec.addEventListener('input', calc); sec.addEventListener('change', calc);
  S.precosCli = {}; fill();
  if (p && S.prefillVenda?.pdv === p.id) { const q = S.prefillVenda.q; S.prefillVenda = null; document.querySelectorAll('.oq').forEach(i => i.value = q[i.dataset.p] || 0); calc(); toast('Itens do pedido excluído já preenchidos: corrija e lance de novo'); }
  // venda guardada para entrega: volta preenchida (itens, preços, pagamento); ao lançar, sai da rota
  const encV = p && encVenda(p.id);
  if (encV) { $('#oExp').value = encV.exp || ''; fill(); if (encV.pago != null && $('#oPago')) { $('#oPago').checked = !!encV.pago; $('#oPago').dispatchEvent(new Event('change')); } if (encV.pediuNf && $('#oNf')) $('#oNf').checked = true; if (encV.obsV && $('#oObs')) $('#oObs').value = encV.obsV; Object.entries(encV.precos || {}).forEach(([pid, v]) => { const o = document.querySelector(`.opr[data-p="${pid}"]`); if (o) o.value = v; });
    document.querySelectorAll('.olp').forEach(i => { const o = document.querySelector(`.opr[data-linha="${i.dataset.linha}"]`); if (o) i.value = (+o.value).toFixed(2); });
    document.querySelectorAll('.oq').forEach(i => i.value = encV.q?.[i.dataset.p] || 0);
    const r = document.querySelector(`input[name=oc][value="${encV.forma}"]`); if (r) r.checked = true; if (encV.vencimento) $('#oVenc').value = encV.vencimento; if (encV.min) $('#oMin').value = encV.min;
    $('#oEnt').checked = false; $('#oEntBox').hidden = true; calc();
    $('#main .panel').insertAdjacentHTML('afterbegin', `<div class="esteira" style="margin:0 0 12px"><b>📦 Venda para entrega${encV.data ? ' em ' + dstr(encV.data + 'T12:00') : ''}${entregaTxt(encV) ? ' · ' + esc(entregaTxt(encV)) : ''}</b><p style="margin:4px 0 0">Itens e pagamento já preenchidos. Confira e toque em <b>Lançar venda</b>. <a href="#" id="encVDesc">descartar a entrega</a></p></div>`);
    $('#encVDesc').onclick = async e => { e.preventDefault(); await apagarEncomenda(p.id); toast('Entrega descartada'); telaAbertura(); }; }
  const cpO = $('#oPago') ? ligarContaPago($('#oPago'), $('#oPagoC'), cond) : null; document.querySelectorAll('input[name=oc]').forEach(x => x.addEventListener('change', () => cpO?.forma()));
  const entO = ligarEntrega('o', on => { $('#oSave').textContent = on ? '📦 Salvar para entrega' : 'Lançar venda'; });
  atualizaPix();
  // cadastro incompleto só é cobrado na hora de lançar a venda (popup no Salvar), não ao abrir a tela
  if (p) db.precosCliente(p.id).then(pc => { if (S.abPdv !== p.id || !Object.keys(pc || {}).length) return; S.precosCli = pc; const q = {}; document.querySelectorAll('.oq').forEach(i => q[i.dataset.p] = i.value); fill(); document.querySelectorAll('.oq').forEach(i => i.value = q[i.dataset.p] || 0); calc(); toast('Preços combinados com este cliente carregados'); });
  $('#oSave').onclick = async () => {
    if (p && !$('#oCons')?.checked && !(await exigirFiscal(p.id))) return;
    const t = calc(); if (!t.un) return toast('Coloque os itens do pedido');
    const div = $('#oDiv').checked && document.querySelectorAll('#oParc .parc').length > 1, parc = div ? lerParc(t.tot) : [];
    if (div && parc.some(x => !(x.valor > 0))) return toast('Cada parcela precisa ter valor, e a soma não pode passar do total');
    const formasP = [...new Set(parc.map(x => x.forma))], f1 = formasP[0];
    const c = div ? (formasP.length === 1 ? `${parc.length}× ${f1}` : parc.map(x => x.forma).filter((f, i, a) => a.indexOf(f) === i).join(' + ')) : t.c;
    const fr = freteAtual(), pagExtra = { ...(div ? { pagamentos: parc } : {}), ...(fr.v ? { frete: fr.v, frete_cobrado: fr.cobrado } : {}) };
    const itens = [...document.querySelectorAll('.oq')].map(i => ({ produto_id: +i.dataset.p, quantidade: +i.value || 0, preco_unit: precoDe(i.dataset.p), bonificado: 0 }));
    const novosPrecos = {}; document.querySelectorAll('.opr').forEach(i => { if (Math.abs((+i.value || 0) - +i.dataset.tab) > 0.001) novosPrecos[i.dataset.p] = +(+i.value).toFixed(2); });
    const hoje = new Date(), venc = div ? parc.map(x => x.vencimento).filter(Boolean).sort().pop() || null : ($('#oVenc').value || null), mandar = $('#oBling').checked, guardar = $('#oPadrao').checked;
    // abertura em consignado: registra o que foi deixado (contagem), sem pedido, sem cobrança e sem Bling
    if ($('#oCons')?.checked) { const dx = itens.filter(i => i.quantidade); if (!dx.length) return toast('Coloque o que vai ficar no expositor');
      $('#oSave').disabled = true;
      try { await db.registrarAbertura({ pdvId: p.id, usuarioId: S.eu.id, observacao: ('Abertura em consignado. ' + ($('#oObs').value || '')).trim(),
          contagens: dx.map(i => ({ produto_id: i.produto_id, deixado_anterior: 0, encontrado: 0, troca: 0, reposto: i.quantidade })), pedido: null, itens: [],
          patch: { etapa: 'consignado', etapa_motivo: 'Abertura em consignado', expositor_id: $('#oExp').value ? +$('#oExp').value : null, condicao: 'Consignado', pedido_minimo: +$('#oMin').value || 150, cadencia_dias: $('#oCad').value ? +$('#oCad').value : 7 } });
        if ($('#oExp').value) registrarExpositor(p.id, +$('#oExp').value, 'consignado');
        if (guardar && Object.keys(novosPrecos).length) { try { await db.salvarPrecos(p.id, novosPrecos); } catch (e) { } }
        await atualizarUm(p.id); const n = S.pdvs.find(x => x.id === p.id);
        toast(`🤝 Consignado deixado em ${p.nome}: ${t.un} un. (${brl(t.tot)}). Acerto em ${dstr(n?.proxima_reposicao)}.`); S.abPdv = null;
        const volta = S.vendaVolta; S.vendaVolta = null;
        if (S.prosp) { PZ.visHoje[p.id] = 'fechou'; PZ.aberto = null; irPara('mapa'); } else if (volta?.aba === 'perfil') abrirPerfil(p.id); else if (volta?.aba === 'mapa') { S.sel = p.id; irPara('mapa'); } else if (volta?.aba === 'rota') irPara('rota'); else telaAbertura();
      } catch (er) { erro(er); $('#oSave').disabled = false; } return; }
    if (entO.on()) { const e = entO.ler(); if (!e.data) return toast('Escolha a data da entrega');
      const q = {}, precos = {}; itens.forEach(i => { if (i.quantidade) q[i.produto_id] = i.quantidade; precos[i.produto_id] = i.preco_unit; });
      $('#oSave').disabled = true;
      try { await salvarEncomenda(p.id, { tipo: 'venda', q, precos, pago: $('#oPago')?.checked, pediuNf: $('#oNf')?.checked, obsV: $('#oObs')?.value || '', forma: div ? f1 : c, vencimento: venc, exp: $('#oExp').value ? +$('#oExp').value : null, min: +$('#oMin').value || null, ...e });
        toast(`📦 Venda para entrega salva para ${dstr(e.data + 'T12:00')}: entra na rota desse dia`); S.abPdv = null; const volta = S.vendaVolta; S.vendaVolta = null;
        if (volta?.aba === 'perfil') abrirPerfil(p.id); else if (volta?.aba === 'mapa') { S.sel = p.id; irPara('mapa'); } else if (volta?.aba === 'rota') irPara('rota'); else telaAbertura(); } catch (er) { erro(er); $('#oSave').disabled = false; } return; }
    $('#oSave').disabled = true;
    try {
      const reg = jaCliente
        ? await db.registrarVenda({ pdvId: p.id, usuarioId: S.eu.id, pedido: { tipo: 'reposicao', condicao: c, unidades: t.un, valor: t.tot, pago_na_hora: c === 'Dinheiro', vencimento: venc, ...pagExtra }, itens, patch: div ? null : { condicao: c } })
        : await db.registrarAbertura({ pdvId: p.id, usuarioId: S.eu.id, observacao: $('#oObs').value || null,
        contagens: itens.filter(i => i.quantidade).map(i => ({ produto_id: i.produto_id, deixado_anterior: 0, encontrado: 0, troca: 0, reposto: i.quantidade })),
        pedido: { tipo: 'abertura', condicao: c, unidades: t.un, valor: t.tot, pago_na_hora: c === 'Dinheiro', vencimento: venc, ...pagExtra },
        itens,
        patch: { etapa: 'avaliacao', avaliacao_inicio: hoje.toISOString().slice(0, 10), expositor_id: $('#oExp').value ? +$('#oExp').value : null, condicao: div ? f1 : c, pedido_minimo: +$('#oMin').value || 150, cadencia_dias: $('#oCad').value ? +$('#oCad').value : null } });
      if (!jaCliente && $('#oExp').value) registrarExpositor(p.id, +$('#oExp').value, 'primeira venda');
      if (encVenda(p.id)) await apagarEncomenda(p.id);
      await atualizarUm(p.id); const n = S.pdvs.find(x => x.id === p.id);
      toast(jaCliente ? `Venda lançada para ${p.nome}.` : `Venda lançada para ${p.nome}. Primeira reposição em ${dstr(n.proxima_reposicao)}.`);
      if (guardar && JSON.stringify(novosPrecos) !== JSON.stringify(S.precosCli || {})) { try { await db.salvarPrecos(p.id, novosPrecos); } catch (e) { toast('Venda salva, mas os preços do cliente não foram guardados: rode o SQL 015'); } }
      setNfCliente(p.id, $('#oNf')?.checked);
      if ($('#oNf')?.checked && reg?.pedido?.id) await salvarPedFin(reg.pedido.id, { pediu_nf: true });
      if (mandar && reg?.pedido?.id) await enviarAoBling(reg.pedido.id, p.nome, $('#oPago')?.checked, true, cpO?.valor()); S.abPdv = null;
      const volta = S.vendaVolta; S.vendaVolta = null;
      if (S.prosp) { PZ.visHoje[p.id] = 'fechou'; PZ.aberto = null; irPara('mapa'); }
      else if (volta?.aba === 'perfil') abrirPerfil(p.id);
      else if (volta?.aba === 'mapa') { S.sel = p.id; irPara('mapa'); }
      else if (volta?.aba === 'rota') irPara('rota');
      else telaAbertura();
    } catch (e) { erro(/pagamentos/.test(e.message) ? new Error('Rode o 025_pagamento_dividido_agrupar.sql no Supabase para dividir o pagamento') : /frete/.test(e.message) ? new Error('Rode o 027_frete.sql no Supabase para lançar o custo da entrega') : e); $('#oSave').disabled = false; }
  };
}

/* =================== painel (números e metas) =================== */
const PV = { mes: null, cmp: 'ant', vend: 'todos', dados: null, t: 0 };
const COR = { s1: '#2a78d6', s2: '#eb6834', s3: '#1baf7a', grid: 'var(--grid)', eixo: 'var(--mute)', bom: '#0ca30c', aviso: '#fab219', ruim: '#d03b3b', neutro: 'var(--neutro)' };
const LINHAS = [{ k: 'B', n: 'Brownie', c: COR.s1 }, { k: 'C', n: 'Cookies', c: COR.s2 }, { k: 'P', n: 'Palha italiana', c: COR.s3 }];
const IND = [['fat', 'Faturamento', 'R$', true], ['margem', 'Margem bruta', 'R$', true], ['compradores', 'Clientes compradores', 'n', true], ['ticket', 'Ticket médio', 'R$', false], ['un', 'Unidades vendidas', 'n', true], ['novos', 'Novos clientes', 'n', true], ['segundo', '2º pedido em até 45 dias', '%', false], ['retencao', 'Retenção mensal', '%', false]];
const metasV2 = () => ({ meses: {}, faixas: { verde: 100, amarelo: 85 }, feriados: [], anual: {}, ...(S.base.regras.metas_v2 || {}) });
const mesKey = d => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0'); };
const mesNome = (k, curto) => { const [a, m] = k.split('-').map(Number); const s = new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: curto ? 'short' : 'long', year: curto ? '2-digit' : 'numeric' }).replace('.', '').replace(' de ', '/'); return s.charAt(0).toUpperCase() + s.slice(1); };
const mesSoma = (k, n) => { const [a, m] = k.split('-').map(Number); return mesKey(new Date(a, m - 1 + n, 1)); };
const mesIni = k => { const [a, m] = k.split('-').map(Number); return new Date(a, m - 1, 1); };
const mesFim = k => { const [a, m] = k.split('-').map(Number); return new Date(a, m, 1); };
function diasUteis(k) { const fer = new Set(metasV2().feriados || []), out = []; for (let d = mesIni(k); d < mesFim(k); d = new Date(+d + DIA)) if (d.getDay() !== 0 && !fer.has(isoDe(d))) out.push(isoDe(d)); return out; }
const razao = (a, b) => b ? a / b : null;
const fmtV = (v, u) => v == null || !isFinite(v) ? '—' : u === 'R$' ? brl(v) : u === '%' ? Math.round(v * 100) + '%' : fmt(Math.round(v));
const nomeVend = id => id === 'bling' ? 'Moisés (pedidos do Bling)' : (PV.dados?.perfis.find(p => p.id === id)?.nome || 'Vendedor');
function metaDe(mes, vend, k) {
  const M = metasV2().meses[mes] || {}, v = M[vend]?.[k];
  if (v != null && v !== '') return Number(v);
  if (vend === 'todos' && IND.find(i => i[0] === k)?.[3]) { const vs = Object.entries(M).filter(([x]) => x !== 'todos').map(([, o]) => o?.[k]).filter(x => x != null && x !== ''); if (vs.length) return vs.reduce((a, b) => a + Number(b), 0); }
  return null;
}
function faixa(r) { const f = metasV2().faixas; if (r == null) return null; return r * 100 >= f.verde ? { c: COR.bom, ic: '✓', n: 'No alvo' } : r * 100 >= f.amarelo ? { c: COR.aviso, ic: '!', n: 'Atenção' } : { c: COR.ruim, ic: '✕', n: 'Abaixo' }; }

// prepara os dados: itens, unidades, custo e linha de cada pedido
function prepararPainel(raw) {
  raw.produtos.forEach(p => p.custo = custoAtual(p));
  const prod = {}, porCod = {}; raw.produtos.forEach(p => { prod[p.id] = p; if (p.bling_codigo) porCod[p.bling_codigo] = p; });
  const custoLinha = {}; LINHAS.forEach(l => { const ps = raw.produtos.filter(p => (p.bling_codigo || '').startsWith(l.k)); custoLinha[l.k] = ps.length ? ps.reduce((a, p) => a + Number(p.custo), 0) / ps.length : 2.5; });
  const pi = {}, bi = {}; raw.pitens.forEach(i => (pi[i.pedido_id] = pi[i.pedido_id] || []).push(i)); raw.bitens.forEach(i => (bi[i.pedido_id] = bi[i.pedido_id] || []).push(i));
  const linhaDe = (cod, desc) => { const c = (cod || '').charAt(0).toUpperCase(); if (['B', 'C', 'P'].includes(c)) return c; const d = norm(desc || ''); return /brownie/.test(d) ? 'B' : /cookie/.test(d) ? 'C' : /palha/.test(d) ? 'P' : 'B'; };
  let recI = 0, custoI = 0;
  raw.pedidos.forEach(o => {
    o.valor = Number(o.valor) || 0; o.data = new Date(o.criado_em); o.mes = mesKey(o.data); o.vend = o.criado_por || 'bling';
    let its = [];
    if (pi[o.id]?.length) its = pi[o.id].map(i => { const p = prod[i.produto_id] || {}; const cod = p.bling_codigo || ''; return { cod, l: linhaDe(cod, p.linha), sabor: p.sabor || cod, q: +i.quantidade, rec: +i.quantidade * +i.preco_unit, custo: +i.quantidade * Number(p.custo || custoLinha[linhaDe(cod, p.linha)]) }; });
    else if (bi[o.id]?.length) its = bi[o.id].map(i => { const p = porCod[i.codigo]; const l = linhaDe(i.codigo, i.descricao); return { cod: i.codigo, l, sabor: p?.sabor || (i.descricao || i.codigo || '').replace(/^(Brownie|Cookies?|Palha Italiana)\s*-?\s*/i, '').replace(/\s*-\s*\d+g$/i, ''), q: +i.quantidade, rec: +i.quantidade * +i.valor * (1 - (+i.desconto || 0) / 100), custo: +i.quantidade * Number(p?.custo ?? custoLinha[l]) }; });
    its = its.filter(i => i.q > 0);
    const r = its.reduce((a, i) => a + i.rec, 0); if (r > 0) its.forEach(i => i.rec = i.rec * o.valor / r);
    o.itens = its; o.un = its.length ? its.reduce((a, i) => a + i.q, 0) : (Number(o.unidades) || Math.round(o.valor / 4.6)); o.custo = its.length ? its.reduce((a, i) => a + i.custo, 0) : null;
    if (o.custo != null && o.valor > 0) { recI += o.valor; custoI += o.custo; }
  });
  const margemMedia = recI ? 1 - custoI / recI : 0.45;
  raw.pedidos.forEach(o => { if (o.custo == null) { o.custo = o.valor * (1 - margemMedia); o.estimado = true; } });
  raw.margemMedia = margemMedia; raw.prod = prod; raw.porCod = porCod;
  // primeira compra e histórico por cliente
  raw.porPdv = {}; raw.pedidos.forEach(o => (raw.porPdv[o.pdv_id] = raw.porPdv[o.pdv_id] || []).push(o));
  return raw;
}
const pedidosDe = (D, de, ate, vend = PV.vend) => D.pedidos.filter(o => o.data >= de && o.data < ate && o.valor > 0 && (vend === 'todos' || o.vend === vend));
function numeros(peds) { const fat = peds.reduce((a, o) => a + o.valor, 0), custo = peds.reduce((a, o) => a + o.custo, 0), cl = new Set(peds.map(o => o.pdv_id)); return { fat, margem: fat - custo, margemP: fat ? (fat - custo) / fat : null, compradores: cl.size, ticket: peds.length ? fat / peds.length : null, un: peds.reduce((a, o) => a + o.un, 0), pedidos: peds.length }; }
// ativo numa data = comprou nos 90 dias anteriores
const ativoEm = (D, pdv, data) => (D.porPdv[pdv] || []).some(o => o.data <= data && o.data > new Date(+data - 90 * DIA));
function base(D, ini0, fim0, iniAnt) {
  const ini = ini0, fim = new Date(Math.min(+fim0, Date.now())), pdvs = Object.keys(D.porPdv);
  const ativosIni = pdvs.filter(p => ativoEm(D, p, new Date(+ini - 1)));
  const noMes = new Set(D.pedidos.filter(o => o.data >= ini && o.data < fim).map(o => o.pdv_id));
  const novos = [...noMes].filter(p => D.porPdv[p][0].data >= ini);
  const recup = [...noMes].filter(p => D.porPdv[p][0].data < ini && !ativoEm(D, p, new Date(+ini - 1)));
  const ativosFim = pdvs.filter(p => ativoEm(D, p, fim));
  const perdidos = ativosIni.filter(p => !ativosFim.includes(p));
  const antes = new Set(D.pedidos.filter(o => o.data >= iniAnt && o.data < ini).map(o => o.pdv_id));
  const retencao = antes.size ? [...antes].filter(p => noMes.has(p)).length / antes.size : null;
  // 2º pedido em até 45 dias: clientes que abriram entre 45 e 225 dias atrás
  const coorte = pdvs.filter(p => { const f = D.porPdv[p][0].data; return f < new Date(+fim - 45 * DIA) && f >= new Date(+fim - 225 * DIA); });
  const segundo = coorte.length ? coorte.filter(p => D.porPdv[p][1] && D.porPdv[p][1].data - D.porPdv[p][0].data <= 45 * DIA).length / coorte.length : null;
  return { ativosIni: ativosIni.length, novos: novos.length, recup: recup.length, perdidos: perdidos.length, ativosFim: ativosFim.length, retencao, segundo, coorte: coorte.length };
}
// ritmo de cada cliente: valor por mês, intervalo e atraso
function ritmos(D) {
  return Object.entries(D.porPdv).map(([id, ps]) => {
    const p = S.pdvs.find(x => x.id === id); if (!p || p.etapa === 'perdido') return null;
    const vs = ps.filter(o => o.valor > 0); if (!vs.length) return null;
    const gaps = vs.slice(1).map((o, i) => (o.data - vs[i].data) / DIA).filter(g => g > .5), inter = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 29;
    const ticket = vs.reduce((a, o) => a + o.valor, 0) / vs.length, semPed = (Date.now() - vs[vs.length - 1].data) / DIA;
    return { p, n: vs.length, inter, ticket, mensal: ticket * 30 / Math.max(inter, 7), semPed: Math.floor(semPed), atraso: semPed / inter, ult: vs[vs.length - 1].data };
  }).filter(Boolean);
}

/* ---- gráficos em SVG, com dica ao passar o mouse ---- */
function dica(e, html) { let t = document.getElementById('vtip'); if (!t) { t = document.createElement('div'); t.id = 'vtip'; document.body.appendChild(t); } if (!html) { t.style.display = 'none'; return; } t.innerHTML = html; t.style.display = 'block'; const x = e.clientX + 14, y = e.clientY + 14, w = t.offsetWidth, h = t.offsetHeight; t.style.left = Math.min(x, innerWidth - w - 8) + 'px'; t.style.top = Math.min(y, innerHeight - h - 8) + 'px'; }
const escalaY = (max) => { const m = max > 0 ? max : 1, p = Math.pow(10, Math.floor(Math.log10(m))), n = [1, 2, 2.5, 5, 10].map(k => k * p).find(k => m / k <= 5) || 10 * p; return { top: Math.ceil(m / n) * n, passo: n }; };
const curto = (v, u) => u === 'R$' ? (v >= 1000 ? 'R$ ' + (v / 1000).toFixed(v >= 10000 ? 0 : 1).replace('.', ',') + ' mil' : 'R$ ' + Math.round(v)) : u === '%' ? Math.round(v * 100) + '%' : fmt(Math.round(v));
// linhas: series [{nome, cor, vals[], tracejado, rotulo}], xs = rótulos
function grafLinhas(id, xs, series, u, { h = 230, marcas = true } = {}) {
  const W = 640, H = h, L = 72, R = 104, T = 14, B = 26, iw = W - L - R, ih = H - T - B;
  const max = Math.max(...series.flatMap(s => s.vals.filter(v => v != null)), 0), { top, passo } = escalaY(max);
  const X = i => L + (xs.length < 2 ? iw / 2 : i * iw / (xs.length - 1)), Y = v => T + ih - v / top * ih;
  let g = ''; for (let v = 0; v <= top + 1e-9; v += passo) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${COR.grid}" stroke-width="1"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" class="ax">${curto(v, u)}</text>`;
  const rot = [];
  const passoX = Math.ceil(xs.length / 8); xs.forEach((x, i) => { const ult = i === xs.length - 1; if ((i % passoX === 0 && (ult || xs.length - 1 - i >= passoX * 0.6)) || ult) g += `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" class="ax">${x}</text>`; });
  series.forEach(s => {
    let d = '', on = false; s.vals.forEach((v, i) => { if (v == null) { on = false; return; } d += (on ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); on = true; });
    g += `<path d="${d}" fill="none" stroke="${s.cor}" stroke-width="2" stroke-linejoin="miter" stroke-linecap="butt" ${s.tracejado ? 'stroke-dasharray="5 4"' : ''}/>`;
    const li = s.vals.map((v, i) => v == null ? -1 : i).filter(i => i >= 0).pop();
    if (li != null && li >= 0) { if (marcas && !s.tracejado) g += `<circle cx="${X(li)}" cy="${Y(s.vals[li])}" r="4" fill="${s.cor}" stroke="var(--card)" stroke-width="2"/>`; if (s.rotulo !== false) rot.push({ x: X(li) + 8, y: Y(s.vals[li]) + 4, t: s.nome }); }
  });
  rot.sort((a, b) => a.y - b.y).forEach((r, i, a) => { if (i && r.y - a[i - 1].y < 14) r.y = a[i - 1].y + 14; }); rot.forEach(r => { g += `<text x="${r.x}" y="${r.y}" class="lb" fill="var(--choc)">${esc(r.t)}</text>`; });
  return `<svg viewBox="0 0 ${W} ${H}" class="grf" id="${id}" data-tipo="linha" role="img"><g>${g}</g><line class="xh" x1="0" x2="0" y1="${T}" y2="${T + ih}" stroke="${COR.eixo}" stroke-width="1" style="display:none"/><rect x="${L}" y="${T}" width="${iw}" height="${ih}" fill="transparent" class="hov"/></svg>`
    + `<script type="application/json" data-for="${id}">${JSON.stringify({ xs, series: series.map(s => ({ nome: s.nome, cor: s.cor, vals: s.vals })), u, L, iw, n: xs.length, W })}</script>`;
}
// barras verticais (uma ou mais séries lado a lado) com marcador de meta opcional
function grafBarras(id, xs, series, u, { h = 230, metas = null, rotulos = false } = {}) {
  const W = 640, H = h, L = 72, R = 12, T = 14, B = 26, iw = W - L - R, ih = H - T - B;
  const max = Math.max(...series.flatMap(s => s.vals), ...(metas || []).filter(v => v != null), 0), { top, passo } = escalaY(max);
  const Y = v => T + ih - v / top * ih, gw = iw / xs.length, bw = Math.max(4, Math.min(28, (gw - 8) / series.length - 2));
  let g = ''; for (let v = 0; v <= top + 1e-9; v += passo) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${COR.grid}"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" class="ax">${curto(v, u)}</text>`;
  xs.forEach((x, i) => {
    const cx = L + gw * i + gw / 2, x0 = cx - (bw * series.length + 2 * (series.length - 1)) / 2;
    series.forEach((s, j) => { const v = s.vals[i] || 0, y = Y(v), hh = T + ih - y, bx = x0 + j * (bw + 2), rr = Math.min(4, bw / 2, hh);
      if (hh > 0) g += `<rect x="${bx}" y="${y}" width="${bw}" height="${hh}" fill="${s.cor}"/>`;
      if (rotulos && v) g += `<text x="${bx + bw / 2}" y="${y - 5}" text-anchor="middle" class="ax" fill="var(--choc)">${curto(v, u)}</text>`; });
    if (metas && metas[i] != null) { const y = Y(metas[i]); g += `<line x1="${cx - gw / 2 + 4}" x2="${cx + gw / 2 - 4}" y1="${y}" y2="${y}" stroke="var(--choc)" stroke-width="2" stroke-dasharray="3 2"/>`; }
    g += `<text x="${cx}" y="${H - 6}" text-anchor="middle" class="ax">${x}</text><rect x="${cx - gw / 2}" y="${T}" width="${gw}" height="${ih}" fill="transparent" class="hb" data-i="${i}"/>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" class="grf" id="${id}" data-tipo="barra" role="img">${g}</svg><script type="application/json" data-for="${id}">${JSON.stringify({ xs, series: series.map(s => ({ nome: s.nome, cor: s.cor, vals: s.vals })), u, metas })}</script>`;
}
// barras horizontais (ranking) em HTML
function ranking(itens, u, { max = null } = {}) {
  const m = max || Math.max(...itens.map(i => i.v), 1);
  return `<div class="rank">${itens.map(i => `<div class="rk" data-tip="${esc(i.tip || '')}"><span class="rn">${esc(i.n)}</span><div class="rb"><i style="width:${Math.max(1, i.v / m * 100)}%;background:${i.c || COR.s1}"></i></div><b>${fmtV(i.v, u)}</b>${i.d != null ? `<small class="${i.d >= 0 ? 'up' : 'dn'}">${i.d >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(i.d * 100))}%</small>` : '<small></small>'}</div>`).join('')}</div>`;
}
function ligarGraficos(raiz) {
  raiz.querySelectorAll('svg.grf').forEach(svg => {
    const cfg = JSON.parse(raiz.querySelector(`script[data-for="${svg.id}"]`).textContent);
    const linhaTip = i => `<b>${cfg.xs[i]}</b>${cfg.series.map(s => s.vals[i] == null ? '' : `<div><i style="background:${s.cor}"></i>${esc(s.nome)}: <b>${fmtV(s.vals[i], cfg.u)}</b></div>`).join('')}${cfg.metas && cfg.metas[i] != null ? `<div><i style="background:var(--choc)"></i>Meta: <b>${fmtV(cfg.metas[i], cfg.u)}</b></div>` : ''}`;
    if (svg.dataset.tipo === 'linha') {
      const hov = svg.querySelector('.hov'), xh = svg.querySelector('.xh');
      hov.addEventListener('mousemove', e => { const r = svg.getBoundingClientRect(), sx = (e.clientX - r.left) * cfg.W / r.width, i = Math.max(0, Math.min(cfg.n - 1, Math.round((sx - cfg.L) / (cfg.iw / Math.max(1, cfg.n - 1))))), x = cfg.L + i * cfg.iw / Math.max(1, cfg.n - 1);
        xh.setAttribute('x1', x); xh.setAttribute('x2', x); xh.style.display = ''; dica(e, linhaTip(i)); });
      hov.addEventListener('mouseleave', e => { xh.style.display = 'none'; dica(e, null); });
    } else svg.querySelectorAll('.hb').forEach(b => { b.addEventListener('mousemove', e => dica(e, linhaTip(+b.dataset.i))); b.addEventListener('mouseleave', e => dica(e, null)); });
  });
  raiz.querySelectorAll('[data-tip]').forEach(el => { if (!el.dataset.tip) return; el.addEventListener('mousemove', e => dica(e, el.dataset.tip)); el.addEventListener('mouseleave', e => dica(e, null)); });
}
const legenda = ss => `<div class="leg">${ss.map(s => `<span><i style="background:${s.cor};${s.tracejado ? 'height:2px;border-top:2px dashed ' + s.cor + ';background:none' : ''}"></i>${esc(s.nome)}</span>`).join('')}</div>`;

/* ---- métricas de carteira e campo (sem R$: o financeiro fica na aba própria) ---- */
const FUNIL = ['visitado', 'negociacao', 'avaliacao', 'ativo'];
// funil a partir da visita: quem entrou em cada etapa, quantos passaram para a próxima e em quantos dias
function metFunil(D, vend) {
  const ent = {}; (D.etapas || []).forEach(e => { const o = ent[e.pdv_id] = ent[e.pdv_id] || {}; if (!o[e.para]) o[e.para] = { em: new Date(e.em), u: e.usuario_id }; });
  const ord = k => FUNIL.indexOf(k);
  const lista = Object.entries(ent).filter(([, o]) => o.visitado && (vend === 'todos' || o.visitado.u === vend)).map(([id, o]) => {
    const pdv = S.pdvs.find(p => p.id === id); let max = 0; FUNIL.forEach((k, i) => { if (o[k]) max = Math.max(max, i); }); if (pdv && ord(pdv.etapa) > max) max = ord(pdv.etapa);
    return { id, o, max, perdido: pdv && ['perdido', 'fechado'].includes(pdv.etapa) && max < 3 }; });
  return FUNIL.map((k, i) => { const chegou = lista.filter(x => x.max >= i), passou = lista.filter(x => x.max > i);
    const dias = lista.filter(x => x.o[k] && x.o[FUNIL[i + 1]]).map(x => (x.o[FUNIL[i + 1]].em - x.o[k].em) / DIA).filter(d => d >= 0);
    const parados = chegou.filter(x => x.max === i && !x.perdido && x.o[k]).map(x => (Date.now() - x.o[k].em) / DIA);
    return { k, n: chegou.length, passou: i < FUNIL.length - 1 ? passou.length : null, conv: i < FUNIL.length - 1 && chegou.length ? passou.length / chegou.length : null,
      dias: dias.length ? dias.reduce((a, b) => a + b, 0) / dias.length : null, parados: parados.length, paradoMed: parados.length ? parados.reduce((a, b) => a + b, 0) / parados.length : null }; });
}
// contagens por visita de um cliente (ordem de data), para sell-out, ruptura, trocas e giro
function visitasContadas(D) {
  const pv = {}; (D.contagens || []).forEach(c => { if (!c.visitas) return; const id = c.visita_id || c.visitas.em + c.visitas.pdv_id, v = (pv[c.visitas.pdv_id] = pv[c.visitas.pdv_id] || {})[id] = pv[c.visitas.pdv_id]?.[id] || { em: new Date(c.visitas.em), u: c.visitas.usuario_id, so: 0, tr: 0, lin: 0, zer: 0, cont: [] };
    v.so += +c.sellout || Math.max(0, (+c.deixado_anterior || 0) - (+c.encontrado || 0)); v.tr += +c.troca || 0; if (+c.deixado_anterior > 0) { v.lin++; if (+c.encontrado === 0) v.zer++; } v.cont.push(c); });
  const out = {}; Object.entries(pv).forEach(([id, o]) => out[id] = Object.values(o).sort((a, b) => a.em - b.em)); return out;
}
// giro do expositor: quantos dias ele leva para esvaziar no ritmo de venda do cliente
function giroDe(p, vs) {
  const ex = p.expositor_id ? expo(p.expositor_id) : null; if (!ex?.capacidade || !vs || vs.length < 2) return null;
  const u = vs.slice(-5), dias = (u[u.length - 1].em - u[0].em) / DIA; if (dias < 3) return null;
  const vd = u.slice(1).reduce((a, v) => a + v.so, 0) / dias; if (!(vd > 0)) return { ex, vd: 0, dias: null, st: 'grande', sug: S.base.expositores.slice().sort((a, b) => a.capacidade - b.capacidade)[0] };
  const d = ex.capacidade / vd, alvo = vd * 14, sug = S.base.expositores.filter(x => x.capacidade).slice().sort((a, b) => Math.abs(a.capacidade - alvo) - Math.abs(b.capacidade - alvo))[0];
  return { ex, vd, dias: d, st: d < 7 ? 'pequeno' : d > 28 ? 'grande' : 'ok', sug: sug && sug.id !== ex.id ? sug : null };
}
// saúde de cada cliente (0 a 100): ritmo de compra, sell-out, ruptura, trocas e dias sem visita
function saudeCarteira(D) {
  const VC = visitasContadas(D), R = Object.fromEntries(ritmos(D).map(r => [r.p.id, r])), agora = Date.now();
  const ultVis = {}; (D.visitas || []).forEach(v => { const t = new Date(v.em); if (!ultVis[v.pdv_id] || t > ultVis[v.pdv_id]) ultVis[v.pdv_id] = t; });
  return S.pdvs.filter(p => ['avaliacao', 'ativo', 'risco', 'revisao'].includes(p.etapa)).map(p => {
    const vs = VC[p.id] || [], r = R[p.id], u3 = vs.slice(-3), a3 = vs.slice(-6, -3);
    const ptsRit = !r ? 15 : r.atraso <= 1 ? 35 : r.atraso <= 1.5 ? 20 : r.atraso <= 2 ? 8 : 0;
    const so3 = u3.reduce((a, v) => a + v.so, 0), soA = a3.reduce((a, v) => a + v.so, 0), tend = a3.length >= 2 && soA ? so3 / u3.length / (soA / a3.length) - 1 : null;
    const ptsSo = tend == null ? 12 : tend >= -0.1 ? 20 : tend >= -0.3 ? 10 : 0;
    const lin = u3.reduce((a, v) => a + v.lin, 0), rup = lin ? u3.reduce((a, v) => a + v.zer, 0) / lin : null, ptsRup = rup == null ? 10 : rup === 0 ? 15 : rup <= 0.2 ? 8 : 0;
    const v90 = vs.filter(v => v.em > agora - 90 * DIA), so90 = v90.reduce((a, v) => a + v.so, 0), tr90 = v90.reduce((a, v) => a + v.tr, 0), troca = so90 ? tr90 / so90 : null, ptsTr = troca == null ? 10 : troca <= 0.05 ? 15 : troca <= 0.12 ? 8 : 0;
    const semVis = ultVis[p.id] ? Math.floor((agora - ultVis[p.id]) / DIA) : null, ptsVis = semVis == null ? 8 : semVis <= 21 ? 15 : semVis <= 45 ? 8 : 0;
    const nota = ptsRit + ptsSo + ptsRup + ptsTr + ptsVis, faixa = nota >= 70 ? 'ok' : nota >= 45 ? 'atencao' : 'risco';
    const dSo = vs.length >= 2 ? (vs[vs.length - 1].em - vs[Math.max(0, vs.length - 5)].em) / DIA : 0, soSem = dSo > 3 ? vs.slice(Math.max(1, vs.length - 4)).reduce((a, v) => a + v.so, 0) / dSo * 7 : null;
    return { p, nota, faixa, partes: { ritmo: ptsRit, sellout: ptsSo, ruptura: ptsRup, troca: ptsTr, visita: ptsVis }, r, tend, rup, troca, semVis, soSem, giro: giroDe(p, vs), vs };
  }).sort((a, b) => a.nota - b.nota);
}
const FAIXA_S = { ok: { n: 'Saudável', c: '#16A34A', i: '🟢' }, atencao: { n: 'Atenção', c: '#F5A524', i: '🟡' }, risco: { n: 'Risco', c: '#DC2626', i: '🔴' } };
const pctM = v => v == null ? '—' : Math.round(v * 100) + '%';
// ruptura e trocas no período (contagens das reposições), com o filtro de vendedor
function metExpositor(D, ini, fim, vend) {
  const cs = (D.contagens || []).filter(c => c.visitas && new Date(c.visitas.em) >= ini && new Date(c.visitas.em) < fim && (vend === 'todos' || c.visitas.usuario_id === vend));
  const lin = cs.filter(c => +c.deixado_anterior > 0), zer = lin.filter(c => +c.encontrado === 0);
  const so = cs.reduce((a, c) => a + (+c.sellout || Math.max(0, (+c.deixado_anterior || 0) - (+c.encontrado || 0))), 0), tr = cs.reduce((a, c) => a + (+c.troca || 0), 0);
  const porSab = {}, porCli = {}; lin.forEach(c => { const k = c.produto_id; porSab[k] = porSab[k] || { n: 0, z: 0 }; porSab[k].n++; if (+c.encontrado === 0) porSab[k].z++; const q = c.visitas.pdv_id; porCli[q] = porCli[q] || { n: 0, z: 0 }; porCli[q].n++; if (+c.encontrado === 0) porCli[q].z++; });
  return { lin: lin.length, zer: zer.length, rup: lin.length ? zer.length / lin.length : null, so, tr, troca: so ? tr / so : null, porSab, porCli, visitas: new Set(cs.map(c => c.visita_id || c.visitas.em)).size };
}
// produtividade de campo no período, para quem estiver no filtro (você, Moisés ou todos)
function metCampo(D, ini, fim, vend) {
  const em = x => new Date(x) >= ini && new Date(x) < fim, eu = u => vend === 'todos' || u === vend;
  const vis = (D.visitas || []).filter(v => em(v.em) && eu(v.usuario_id)), rep = vis.filter(v => v.tipo === 'reposicao').length, pro = vis.filter(v => v.tipo === 'prospeccao').length;
  const porDia = {}; vis.forEach(v => { const k = (v.usuario_id || '') + '|' + isoDe(new Date(v.em)); (porDia[k] = porDia[k] || []).push(new Date(v.em)); });
  const dias = Object.keys(porDia).length, gaps = Object.values(porDia).flatMap(ts => ts.sort((a, b) => a - b).slice(1).map((t, i) => (t - ts[i]) / 60000)).filter(g => g > 2 && g <= 120);
  const rotas = (D.rotas || []).filter(r => r.data && new Date(r.data + 'T12:00') >= ini && new Date(r.data + 'T12:00') < fim && new Date(r.data + 'T12:00') <= new Date() && eu(r.motorista) && (r.paradas || []).length);
  const visDia = {}; (D.visitas || []).forEach(v => visDia[v.pdv_id + '|' + isoDe(new Date(v.em))] = 1);
  let plan = 0, feitas = 0; rotas.forEach(r => (r.paradas || []).forEach(s => { plan++; if (s.status === 'feito' || s.status === 'ausente' || visDia[s.id + '|' + r.data]) feitas++; }));
  const motivos = { 'Postergada': 0, 'Cliente negou': 0, 'Não estava': 0 };
  (D.notas || []).filter(n => em(n.em) && eu(n.autor)).forEach(n => { if (/Entrega postergada/.test(n.texto)) motivos['Postergada']++; else if (/negou a reposi/.test(n.texto)) motivos['Cliente negou']++; });
  vis.filter(v => v.resultado === 'nao_estava' || v.tipo === 'nao_estava').forEach(() => motivos['Não estava']++);
  return { vis: vis.length, rep, pro, dias, porDia: dias ? vis.length / dias : null, tempo: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null, rotas: rotas.length, plan, feitas, cumprida: plan ? feitas / plan : null, motivos };
}
// consignado: quantos abrimos, quanto de mercadoria ficou, quantos viraram venda e quanto venderam no acerto
function metConsignado(D, ini, fim) {
  const prod = Object.fromEntries(S.base.produtos.map(p => [p.id, p])), ets = D.etapas || [];
  const ent = ets.filter(e => e.para === 'consignado'), sai = ets.filter(e => e.de === 'consignado');
  const cs = (D.contagens || []).filter(c => c.visitas);
  const casos = ent.map(e => {
    const em = new Date(e.em), dia = isoDe(em), p = S.pdvs.find(x => x.id === e.pdv_id) || {};
    // o que ficou: contagens do mesmo dia da entrada em consignado
    const dx = cs.filter(c => c.visitas.pdv_id === e.pdv_id && isoDe(new Date(c.visitas.em)) === dia && +c.reposto > 0);
    const un = dx.reduce((a, c) => a + +c.reposto, 0), val = dx.reduce((a, c) => a + +c.reposto * +(p.precos?.[c.produto_id] ?? prod[c.produto_id]?.preco ?? 0), 0);
    const s2 = sai.find(x => x.pdv_id === e.pdv_id && new Date(x.em) >= em), efet = s2 && ['avaliacao', 'ativo', 'risco', 'revisao'].includes(s2.para) ? s2 : null, perd = s2 && !efet ? s2 : null;
    const ped = efet ? (D.porPdv[e.pdv_id] || []).find(o => o.data >= em) : null;
    return { id: e.pdv_id, nome: p.nome || '—', em, un, val, efet, perd, venda: ped ? +ped.valor : 0, dias: efet ? (new Date(efet.em) - em) / DIA : (Date.now() - em) / DIA, aberto: p.etapa === 'consignado' };
  });
  const noPer = casos.filter(c => c.em >= ini && c.em < fim), ate = casos.filter(c => c.em < fim);
  const ef = ate.filter(c => c.efet), aberto = casos.filter(c => c.aberto), perd = ate.filter(c => c.perd);
  const soma = (l, k) => l.reduce((a, c) => a + c[k], 0), media = l => l.length ? soma(l, 'dias') / l.length : null;
  return { casos, noPer, ate, ef, aberto, perd, valPer: soma(noPer, 'val'), unPer: soma(noPer, 'un'), valAte: soma(ate, 'val'), vendaEf: soma(ef, 'venda'), deixEf: soma(ef, 'val'),
    conv: ef.length + perd.length ? ef.length / (ef.length + perd.length) : null, diasEf: media(ef), naRua: soma(aberto, 'val'), unRua: soma(aberto, 'un') };
}
function blocoConsignado(D, ini, fim, rotPer) {
  const M = metConsignado(D, ini, fim); if (!M.casos.length) return `<h2 class="psec">🤝 Consignado</h2><div class="panel"><p class="empty" style="padding:6px 0">Ainda não há aberturas em consignado. Quando você marcar <b>🤝 Consignado</b> em Cadastrar venda, aqui aparecem: quantos abrimos, quanto de mercadoria ficou nos clientes, quantos viraram venda, % vendido no acerto e o valor que está na rua.</p></div>`;
  const kp = (n, v, sub) => `<div class="kpi"><small>${n}</small><b>${v}</b>${sub ? `<small class="sub">${sub}</small>` : ''}</div>`;
  return `<h2 class="psec">🤝 Consignado</h2><div class="pgrid">
   <div class="panel"><h3>Resultado · ${rotPer}</h3><p class="psub">Aberturas em consignado: o que ficou no cliente e quanto virou venda</p>
    <div class="kpis k2">${kp('Consignados no período', M.noPer.length, `${fmt(M.unPer)} un. · ${brl(M.valPer)} deixados`)}${kp('Até o fim do período', M.ate.length, `${brl(M.valAte)} em mercadoria deixada`)}
     ${kp('Viraram venda', M.ef.length + (M.conv != null ? ` <small style="font-size:14px">(${pctM(M.conv)})</small>` : ''), M.perd.length ? `${M.perd.length} desistiram` : 'nenhuma desistência')}${kp('Vendido no acerto', M.deixEf ? pctM(M.vendaEf / M.deixEf) : '—', M.ef.length ? `${brl(M.vendaEf)} de ${brl(M.deixEf)} deixados · ${M.diasEf != null ? Math.round(M.diasEf) + ' dias até o acerto' : ''}` : 'aparece depois do primeiro acerto')}</div>
    <div class="kpis k2" style="margin-top:8px">${kp('Em consignado agora', M.aberto.length, `${fmt(M.unRua)} un. · <b>${brl(M.naRua)}</b> na rua`)}</div></div>
   <div class="panel"><h3>Clientes em consignado</h3><p class="psub">Os mais recentes primeiro</p>
    <table class="dped"><tr><th>Cliente</th><th>Desde</th><th style="text-align:right">Deixado</th><th>Situação</th></tr>${M.casos.sort((a, b) => b.em - a.em).slice(0, 12).map(c => `<tr class="lnkperfil" data-perfil="${c.id}" style="cursor:pointer"><td><b>${esc(c.nome)}</b></td><td>${dstr(isoDe(c.em) + 'T12:00')}</td><td style="text-align:right">${fmt(c.un)} un. · ${brl(c.val)}</td><td>${c.efet ? `<span class="fst" style="--c:${COR.bom}">Virou venda${c.venda ? ' · ' + brl(c.venda) : ''}</span>` : c.perd ? `<span class="fst" style="--c:${COR.ruim}">Desistiu</span>` : `<span class="fst" style="--c:#C9A46A">Em consignado · ${Math.round(c.dias)} dias</span>`}</td></tr>`).join('')}</table></div></div>`;
}
function blocoCarteira(D, ini, fim, rotPer) {
  const F = metFunil(D, PV.vend), E = metExpositor(D, ini, fim, PV.vend), C = metCampo(D, ini, fim, PV.vend), SC = saudeCarteira(D);
  const nF = k => SC.filter(x => x.faixa === k).length, giros = SC.map(x => x.giro).filter(Boolean);
  const prod = Object.fromEntries(S.base.produtos.map(p => [p.id, p]));
  const kp = (n, v, sub) => `<div class="kpi"><small>${n}</small><b>${v}</b>${sub ? `<small class="sub">${sub}</small>` : ''}</div>`;
  const maxF = Math.max(1, F[0].n);
  return `<h2 class="psec">Carteira e campo <button class="btn" id="pvDetCart" style="margin-left:10px;font-size:12px;padding:5px 10px">Detalhes da carteira →</button></h2>
  <div class="pgrid">
   <div class="panel"><h3>Funil a partir da visita</h3><p class="psub">Todos os pontos que já foram visitados${PV.vend === 'todos' ? '' : ' por ' + esc(nomeVend(PV.vend))} · % que passa para a etapa seguinte e dias até passar</p>
    <div class="funil">${F.map((f, i) => `<div class="fz"><div class="fzb" style="width:${Math.max(6, f.n / maxF * 100)}%;background:${etapa(f.k).c}"><span>${etapa(f.k).n}</span><b>${f.n}</b></div>
     ${f.conv != null ? `<div class="fzc"><b>${pctM(f.conv)}</b> passam${f.dias != null ? ` · <b>${Math.round(f.dias)} dias</b> em média` : ''}${f.parados ? ` · ${f.parados} parados aqui há ~${Math.round(f.paradoMed)} dias` : ''}</div>` : ''}</div>`).join('')}</div>
    ${F[0].n ? '' : '<p class="empty" style="padding:10px 0">Ainda não há pontos que passaram por "Visitado". O funil começa a encher quando as visitas de prospecção mudarem a etapa.</p>'}</div>
   <div class="panel"><h3>Expositor · ${rotPer}</h3><p class="psub">Das contagens de reposição</p>
    <div class="kpis k2">${kp('Ruptura', pctM(E.rup), `${E.zer} de ${E.lin} sabores encontrados zerados`)}${kp('Índice de troca', pctM(E.troca), `${fmt(E.tr)} trocas para ${fmt(E.so)} vendidas`)}
     ${kp('Expositor pequeno', giros.filter(g => g.st === 'pequeno').length, 'esvazia em menos de 7 dias')}${kp('Expositor grande', giros.filter(g => g.st === 'grande').length, 'leva mais de 28 dias para girar')}</div>
    ${Object.keys(E.porSab).length ? `<p class="psub" style="margin-top:10px">Sabores que mais zeram</p>${ranking(Object.entries(E.porSab).map(([k, v]) => ({ n: prod[k] ? (prod[k].linha || '').split(' ')[0] + ' ' + prod[k].sabor : k, v: v.z / v.n, c: COR.ruim, tip: `${v.z} de ${v.n} contagens zeradas` })).sort((a, b) => b.v - a.v).slice(0, 5), '%', { max: 1 })}` : ''}</div>
  </div>
  <div class="pgrid">
   <div class="panel"><h3>Saúde da carteira</h3><p class="psub">Nota de 0 a 100: ritmo de compra, sell-out, ruptura, trocas e dias sem visita</p>
    <div class="mixn">${['ok', 'atencao', 'risco'].map(k => `<div><b style="color:${FAIXA_S[k].c}">${nF(k)}</b><small>${FAIXA_S[k].i} ${FAIXA_S[k].n}</small></div>`).join('')}</div>
    <div class="lst" style="margin-top:10px">${SC.filter(x => x.faixa !== 'ok').slice(0, 8).map(x => `<div class="trow" data-cmet="${x.p.id}"><i style="background:${FAIXA_S[x.faixa].c}"></i><div style="flex:1"><b>${esc(x.p.nome)}</b><br><small style="color:var(--mute)">${motivoSaude(x)}</small></div><b>${x.nota}</b></div>`).join('') || '<p class="psub">Nenhum cliente em atenção ou risco.</p>'}</div></div>
   <div class="panel"><h3>Produtividade de campo · ${rotPer}</h3><p class="psub">${PV.vend === 'todos' ? 'Todos' : esc(nomeVend(PV.vend))}</p>
    <div class="kpis k2">${kp('Visitas', C.vis, `${C.rep} reposições · ${C.pro} prospecções`)}${kp('Visitas por dia de rua', C.porDia == null ? '—' : dec(C.porDia), `${C.dias} dia${C.dias === 1 ? '' : 's'} com visita`)}
     ${kp('Rota cumprida', pctM(C.cumprida), C.plan ? `${C.feitas} de ${C.plan} paradas em ${C.rotas} rota${C.rotas === 1 ? '' : 's'}` : 'sem rota salva no período')}${kp('Tempo por parada', C.tempo == null ? '—' : Math.round(C.tempo) + ' min', 'entre uma visita e a próxima')}</div>
    <p class="psub" style="margin-top:10px">Motivos de não atender</p>${ranking(Object.entries(C.motivos).map(([n, v]) => ({ n, v, c: COR.s2 })), 'n')}</div>
  </div>`;
}
function motivoSaude(x) { const m = [];
  if (x.r && x.r.atraso > 1.3) m.push(`${x.r.semPed} dias sem pedido (ritmo ${Math.round(x.r.inter)})`); if (x.tend != null && x.tend < -0.1) m.push(`sell-out ${Math.round(x.tend * 100)}%`);
  if (x.rup) m.push(`ruptura ${pctM(x.rup)}`); if (x.troca > 0.05) m.push(`troca ${pctM(x.troca)}`); if (x.semVis == null || x.semVis > 21) m.push(x.semVis == null ? 'nunca visitado' : `${x.semVis} dias sem visita`);
  return esc(m.join(' · ') || 'pouco histórico'); }
// tela: a carteira inteira com as métricas, ordenável; o nome abre os detalhes do cliente
async function telaCarteiraMet() {
  $('#main').innerHTML = '<section class="view on"><div class="loading">Calculando a carteira…</div></section>';
  try { if (!PV.dados) { PV.dados = prepararPainel(await db.painelDados()); PV.t = Date.now(); } } catch (e) { return erro(e); }
  const SC = saudeCarteira(PV.dados); S.cmOrd = S.cmOrd || 'nota';
  const col = { nota: x => x.nota, nome: x => x.p.nome, rup: x => x.rup ?? -1, troca: x => x.troca ?? -1, so: x => x.soSem ?? -1, giro: x => x.giro?.dias ?? 999, vis: x => x.semVis ?? 9999, atraso: x => x.r?.atraso ?? -1 };
  const draw = () => { const f = S.cmFil || '', ls = SC.filter(x => !f || x.faixa === f).sort((a, b) => { const va = col[S.cmOrd](a), vb = col[S.cmOrd](b); return (typeof va === 'string' ? va.localeCompare(vb) : va - vb) * (S.cmDesc ? -1 : 1); });
    $('#cmT').innerHTML = `<tr>${[['nome', 'Cliente'], ['nota', 'Saúde'], ['atraso', 'Ritmo de compra'], ['so', 'Sell-out/sem.'], ['rup', 'Ruptura'], ['troca', 'Troca'], ['giro', 'Giro do expositor'], ['vis', 'Última visita']].map(([k, n]) => `<th data-o="${k}">${n}${S.cmOrd === k ? (S.cmDesc ? ' ▼' : ' ▲') : ''}</th>`).join('')}</tr>` +
      ls.map(x => `<tr><td><a href="#" data-cli="${x.p.id}"><b>${esc(x.p.nome)}</b></a><br><small style="color:var(--mute)">${esc(etapa(x.p.etapa).n)}${x.p.bairro ? ' · ' + esc(x.p.bairro) : ''}</small></td>
       <td><span class="badge" style="background:${FAIXA_S[x.faixa].c};color:#fff">${x.nota}</span> <small>${FAIXA_S[x.faixa].n}</small></td>
       <td>${x.r ? `${x.r.semPed} d sem pedido<br><small style="color:var(--mute)">compra a cada ${Math.round(x.r.inter)} d</small>` : '—'}</td>
       <td>${x.soSem == null ? '—' : dec(x.soSem) + ' un.'}${x.tend != null ? `<br><small class="${x.tend >= 0 ? 'up' : 'dn'}">${x.tend >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(x.tend * 100))}%</small>` : ''}</td>
       <td>${pctM(x.rup)}</td><td>${pctM(x.troca)}</td>
       <td>${x.giro ? `${x.giro.dias == null ? 'parado' : Math.round(x.giro.dias) + ' dias'} <small style="color:var(--mute)">· ${esc(x.giro.ex.nome)}</small>${x.giro.st !== 'ok' ? `<br><small style="color:${x.giro.st === 'pequeno' ? 'var(--t-bad)' : 'var(--car-d)'}">${x.giro.st === 'pequeno' ? 'pequeno' : 'grande'}${x.giro.sug ? ' → ' + esc(x.giro.sug.nome) : ''}</small>` : ''}` : '<small style="color:var(--mute)">sem contagens</small>'}</td>
       <td>${x.semVis == null ? 'nunca' : x.semVis + ' dias'}</td></tr>`).join('');
    $('#cmT').querySelectorAll('th[data-o]').forEach(th => th.onclick = () => { if (S.cmOrd === th.dataset.o) S.cmDesc = !S.cmDesc; else { S.cmOrd = th.dataset.o; S.cmDesc = false; } draw(); });
    $('#cmT').querySelectorAll('[data-cli]').forEach(a => a.onclick = e => { e.preventDefault(); S.perfilId = a.dataset.cli; S.sel = a.dataset.cli; irPara('pedcli'); }); };
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl"><div class="row" style="gap:8px"><button class="btn" id="cmVoltar">← Painel</button><span style="color:var(--mute)">Detalhes da carteira · ${SC.length} clientes</span></div>
   <div class="row" style="gap:6px;flex-wrap:wrap">${[['', 'Todos'], ['risco', '🔴 Risco'], ['atencao', '🟡 Atenção'], ['ok', '🟢 Saudável']].map(([k, n]) => `<button class="mini ${(S.cmFil || '') === k ? 'on' : ''}" data-f="${k}">${n} (${k ? SC.filter(x => x.faixa === k).length : SC.length})</button>`).join('')}</div>
   <div class="panel" style="overflow-x:auto"><table class="dped" id="cmT"></table></div>
   <small style="color:var(--mute)">Saúde: ritmo de compra 35 pts · sell-out em alta ou estável 20 · sem ruptura nas 3 últimas contagens 15 · troca até 5% em 90 dias 15 · visita nos últimos 21 dias 15. Giro: dias para o expositor esvaziar no ritmo de venda (bom entre 7 e 28).</small></div></section>`;
  $('#cmVoltar').onclick = () => voltar('painel');
  document.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { S.cmFil = b.dataset.f; document.querySelectorAll('[data-f]').forEach(x => x.classList.toggle('on', x === b)); draw(); });
  draw();
}
// no detalhe do cliente: as mesmas métricas só dele
function blocoMetCliente(id) {
  if (!PV.dados) return '<div id="cliMet"></div>';
  const x = saudeCarteira(PV.dados).find(y => y.p.id === id); if (!x) return '';
  const pt = x.partes, barra = (n, v, m) => `<div class="hp"><span>${n}</span><div class="rb"><i style="width:${v / m * 100}%;background:${v / m >= .7 ? '#16A34A' : v / m >= .4 ? '#F5A524' : '#DC2626'}"></i></div><b>${v}/${m}</b></div>`;
  const vs = x.vs.slice(-8);
  return `<div class="panel"><h3>Saúde e expositor <span class="badge" style="background:${FAIXA_S[x.faixa].c};color:#fff;margin-left:6px">${x.nota} · ${FAIXA_S[x.faixa].n}</span></h3><p class="psub">${motivoSaude(x)}</p>
   <div class="pgrid" style="margin:0"><div>${barra('Ritmo de compra', pt.ritmo, 35)}${barra('Sell-out', pt.sellout, 20)}${barra('Sem ruptura', pt.ruptura, 15)}${barra('Troca baixa', pt.troca, 15)}${barra('Visita recente', pt.visita, 15)}</div>
   <div class="kpis k2" style="margin:0"><div class="kpi"><small>Ruptura (3 últimas)</small><b>${pctM(x.rup)}</b></div><div class="kpi"><small>Troca (90 dias)</small><b>${pctM(x.troca)}</b></div>
    <div class="kpi"><small>Sell-out</small><b>${x.soSem == null ? '—' : dec(x.soSem) + ' un./sem.'}</b>${x.tend != null ? `<small class="sub ${x.tend >= 0 ? 'up' : 'dn'}">${x.tend >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(x.tend * 100))}% nas 3 últimas</small>` : ''}</div>
    <div class="kpi"><small>Giro do expositor</small><b>${x.giro ? (x.giro.dias == null ? 'parado' : Math.round(x.giro.dias) + ' dias') : '—'}</b><small class="sub">${x.giro ? esc(x.giro.ex.nome) + ' · ' + x.giro.ex.capacidade + ' un.' + (x.giro.st !== 'ok' ? ` · ${x.giro.st === 'pequeno' ? 'pequeno' : 'grande'}${x.giro.sug ? ', sugestão: ' + esc(x.giro.sug.nome) : ''}` : ' · tamanho certo') : 'precisa de 2 contagens'}</small></div></div></div>
   ${vs.length >= 2 ? `<p class="psub" style="margin-top:12px">Sell-out e trocas por reposição</p>${grafBarras('cmSo', vs.map(v => v.em.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })), [{ nome: 'Sell-out', cor: COR.s1, vals: vs.map(v => v.so) }, { nome: 'Trocas', cor: COR.s2, vals: vs.map(v => v.tr) }], 'un', { h: 180 })}${legenda([{ nome: 'Sell-out', cor: COR.s1 }, { nome: 'Trocas', cor: COR.s2 }])}` : ''}</div>`;
}

/* ---- painel de um dia ---- */
function painelDia(D, vends) {
  const hojeI = hojeISO(); if (!PV.dia) PV.dia = hojeI; if (!PV.cmpDia) PV.cmpDia = 'sem';
  const ini = new Date(PV.dia + 'T00:00'), fim = new Date(+ini + DIA), dC = new Date(+ini - (PV.cmpDia === 'sem' ? 7 : 1) * DIA), fimC = new Date(+dC + DIA);
  const peds = pedidosDe(D, ini, fim), N = numeros(peds), NC = numeros(pedidosDe(D, dC, fimC));
  const rotC = PV.cmpDia === 'sem' ? `${DIAS[dC.getDay()].toLowerCase()} passada (${dstr(dC)})` : `dia anterior (${dstr(dC)})`;
  const dvar = (v, c) => c ? (v - c) / c : null;
  const card = (n, v, c, u, sub = '') => { const d = dvar(v, c); return `<div class="kpi"><small>${n}</small><b>${fmtV(v, u)}</b><div class="kmeta"><span>vs ${rotC}</span>${d == null ? `<span>${c === 0 && v ? 'novo' : '—'}</span>` : `<span class="${d >= 0 ? 'up' : 'dn'}">${d >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(d * 100))}%</span>`}</div>${sub}</div>`; };
  // últimos 30 dias até o dia escolhido
  const dias30 = Array.from({ length: 30 }, (_, i) => new Date(+ini - (29 - i) * DIA)), fat30 = dias30.map(d => numeros(pedidosDe(D, d, new Date(+d + DIA))).fat);
  const sab = {}; peds.forEach(o => o.itens.forEach(i => { const k = i.l + '|' + i.sabor; sab[k] = sab[k] || { n: i.sabor, l: i.l, q: 0 }; sab[k].q += i.q; }));
  const sabL = Object.values(sab).sort((a, b) => b.q - a.q), corL = k => (LINHAS.find(l => l.k === k) || {}).c || COR.neutro, nomeL = k => (LINHAS.find(l => l.k === k) || {}).n || '';
  const vis = D.visitas.filter(v => new Date(v.em) >= ini && new Date(v.em) < fim && (PV.vend === 'todos' || v.usuario_id === PV.vend));
  const cads = S.pdvs.filter(p => new Date(p.criado_em) >= ini && new Date(p.criado_em) < fim && !['carteira_atual', 'google_maps'].includes(p.origem));
  const nomeP = id => S.pdvs.find(p => p.id === id)?.nome || 'Cliente';
  const fds = ini.getDay() === 0 || ini.getDay() === 6;
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl">
  <div class="pfiltros"><div><h2>Painel</h2><small>${DIAS[ini.getDay()]}, ${dataLonga(ini)}${PV.dia === hojeI ? ' · hoje, até agora' : ''} · ${PV.vend === 'todos' ? 'todos os vendedores' : esc(nomeVend(PV.vend))}</small></div>
   <div class="row" style="gap:8px;flex-wrap:wrap"><select id="pvPer">${[['dia', 'Por dia'], ['semana', 'Por semana'], ['mes', 'Por mês'], ['90d', 'Últimos 90 dias'], ['6m', 'Últimos 6 meses'], ['ano', 'Por ano'], ['custom', 'Personalizado']].map(([k, n]) => `<option value="${k}" ${k === 'dia' ? 'selected' : ''}>${n}</option>`).join('')}</select>
   <button class="btn" id="pvDiaAnt" title="Dia anterior">◀</button><input type="date" id="pvDia" value="${PV.dia}" max="${hojeI}"><button class="btn" id="pvDiaProx" title="Próximo dia" ${PV.dia >= hojeI ? 'disabled' : ''}>▶</button>
   <select id="pvCmpDia"><option value="sem" ${PV.cmpDia === 'sem' ? 'selected' : ''}>vs mesmo dia da semana passada</option><option value="ant" ${PV.cmpDia === 'ant' ? 'selected' : ''}>vs dia anterior</option></select>
   <select id="pvVend"><option value="todos">Todos os vendedores</option>${vends.map(v => `<option value="${v}" ${PV.vend === v ? 'selected' : ''}>${esc(nomeVend(v))}</option>`).join('')}</select>
   <button class="btn" id="pvAtual" title="Recarregar os dados">↻</button></div></div>
  <div class="kpis">${card('Faturamento', N.fat, NC.fat, 'R$')}${card('Margem', N.margem, NC.margem, 'R$', `<small class="sub">${N.margemP != null ? Math.round(N.margemP * 100) + '% de margem' : ''}</small>`)}${card('Pedidos', peds.length, pedidosDe(D, dC, fimC).length, 'un', `<small class="sub">${N.compradores} cliente${N.compradores === 1 ? '' : 's'}</small>`)}${card('Unidades', N.un, NC.un, 'un', `<small class="sub">ticket ${fmtV(N.ticket, 'R$')}</small>`)}</div>
  <div class="pgrid">
   <div class="panel"><h3>Últimos 30 dias</h3><p class="psub">Faturamento por dia até ${dstr(ini)}</p>${grafBarras('gDia30', dias30.map(d => String(d.getDate())), [{ nome: 'Faturamento', cor: COR.s1, vals: fat30 }], 'R$')}</div>
   <div class="panel"><h3>Saída de produtos no dia</h3><p class="psub">Unidades por sabor</p>${sabL.length ? ranking(sabL.map(x => ({ n: `${x.n} · ${nomeL(x.l)}`, v: x.q, c: corL(x.l) })), 'un') : `<p class="empty">${peds.length ? 'Os pedidos do dia não têm itens detalhados.' : 'Nenhum pedido neste dia.'}</p>`}</div>
  </div>
  <div class="panel"><h3>Pedidos do dia</h3>${peds.length ? `<table class="dped"><tr><th>Cliente</th><th>Tipo</th><th>Un.</th><th>Vendedor</th><th style="text-align:right">Valor</th></tr>${peds.slice().sort((a, b) => b.valor - a.valor).map(o => `<tr class="lnk" data-pdv="${o.pdv_id}"><td><b>${esc(nomeP(o.pdv_id))}</b></td><td>${o.tipo === 'abertura' ? 'Abertura' : 'Reposição'}</td><td>${fmt(o.un)}</td><td>${esc(nomeVend(o.vend))}</td><td style="text-align:right"><b>${brl(o.valor)}</b></td></tr>`).join('')}</table>` : `<p class="empty">Nenhum pedido em ${dstr(ini)}${fds ? ' (fim de semana)' : ''}.</p>`}</div>
  <div class="pgrid">
   <div class="panel"><h3>Atividade do dia</h3><div class="kv" style="margin:0"><div><small>Visitas de prospecção</small><b>${vis.filter(v => v.tipo === 'prospeccao').length}</b></div><div><small>Reposições</small><b>${vis.filter(v => v.tipo === 'reposicao').length}</b></div><div><small>Aberturas</small><b>${vis.filter(v => v.tipo === 'abertura').length}</b></div><div><small>Pontos cadastrados</small><b>${cads.length}</b></div></div></div>
   <div class="panel"><h3>Faturamento por linha</h3>${ranking(LINHAS.map(l => ({ n: l.n, v: peds.reduce((a, o) => a + o.itens.filter(i => i.l === l.k).reduce((b, i) => b + i.rec, 0), 0), c: l.c })), 'R$')}</div>
  </div></div></section>`;
  const vai = d => { PV.dia = d > hojeI ? hojeI : d; telaPainel(); };
  $('#pvPer').onchange = e => { PV.per = e.target.value; telaPainel(); };
  $('#pvDia').onchange = e => e.target.value && vai(e.target.value);
  $('#pvDiaAnt').onclick = () => vai(isoDe(new Date(+ini - DIA)));
  $('#pvDiaProx').onclick = () => vai(isoDe(new Date(+ini + DIA)));
  $('#pvCmpDia').onchange = e => { PV.cmpDia = e.target.value; telaPainel(); };
  $('#pvVend').onchange = e => { PV.vend = e.target.value; telaPainel(); };
  $('#pvAtual').onclick = () => telaPainel(true);
  document.querySelectorAll('tr[data-pdv]').forEach(tr => tr.onclick = () => abrirPerfil(tr.dataset.pdv));
  ligarGraficos($('#main section'));
}

/* ---- a tela ---- */
async function telaPainel(recarregarDados) {
  $('#main').innerHTML = '<section class="view on"><div class="loading">Montando o painel…</div></section>';
  try { if (!PV.dados || recarregarDados || Date.now() - PV.t > 5 * 60000) { PV.dados = prepararPainel(await db.painelDados()); PV.t = Date.now(); } } catch (e) { $('#main').innerHTML = `<section class="view on"><div class="empty">Não consegui carregar o painel: ${esc(e.message)}</div></section>`; return; }
  const D = PV.dados, hoje = new Date();
  if (!PV.mes) PV.mes = mesKey(hoje); if (!PV.per) PV.per = 'mes'; if (!PV.ano) PV.ano = String(hoje.getFullYear());
  const meses = [...new Set([mesKey(hoje), ...D.pedidos.map(o => o.mes)])].sort().reverse(), anos = [...new Set(meses.map(m => m.slice(0, 4)))];
  const vends = [...new Set(D.pedidos.map(o => o.vend))];
  if (PV.per === 'dia') return painelDia(D, vends);
  // períodos: mês, ano ou uma faixa de datas (semana, últimos 3 ou 6 meses, personalizado), sempre comparada com a faixa anterior do mesmo tamanho
  const FX = ['semana', '90d', '6m', 'custom'].includes(PV.per), porAno = PV.per === 'ano', fx = FX ? faixaPainel(hoje) : null;
  const mes = FX ? mesKey(new Date(+fx.fim - DIA)) : porAno ? PV.ano + '-12' : PV.mes, mesC = PV.cmp === 'ano' ? mesSoma(mes, -12) : mesSoma(mes, -1);
  const mesesPer = porAno ? Array.from({ length: 12 }, (_, i) => PV.ano + '-' + String(i + 1).padStart(2, '0')) : [mes];
  const ini = FX ? fx.ini : porAno ? new Date(+PV.ano, 0, 1) : mesIni(mes), fim = FX ? fx.fim : porAno ? new Date(+PV.ano + 1, 0, 1) : mesFim(mes), atual = hoje >= ini && hoje < fim, corte = atual ? hoje : fim;
  const rot = FX ? fx.rot : porAno ? 'Ano de ' + PV.ano : mesNome(mes), rotC = FX ? 'período anterior' : porAno ? String(+PV.ano - 1) : mesNome(mes, true), unid = FX ? (PV.per === 'semana' ? 'semana' : 'período') : porAno ? 'ano' : 'mês';
  const rotCurto = FX ? fx.curto : porAno ? PV.ano : mesNome(mes, true), doU = unid === 'semana' ? 'da semana' : 'do ' + unid, noU = unid === 'semana' ? 'na semana' : 'no ' + unid;
  const N = numeros(pedidosDe(D, ini, fim)), duTot = FX ? diasUteisEntre(ini, fim) : mesesPer.flatMap(k => diasUteis(k)), duPass = duTot.filter(d => d <= isoDe(corte)).length;
  // comparação no mesmo ponto do período (se for o atual)
  const lenFx = +fim - +ini, iniC = FX ? new Date(+ini - lenFx) : porAno ? new Date(+PV.ano - 1, 0, 1) : mesIni(mesC), fimC0 = FX ? new Date(+ini) : porAno ? new Date(+PV.ano, 0, 1) : mesFim(mesC);
  const fimCmp = atual ? new Date(Math.min(+fimC0, +iniC + (+corte - +ini))) : fimC0, NC = numeros(pedidosDe(D, iniC, fimCmp));
  const iniAnt = FX ? iniC : porAno ? new Date(+PV.ano - 1, 0, 1) : mesIni(mesSoma(mes, -1));
  const B = base(D, ini, fim, iniAnt), BC = base(D, iniC, fimC0, FX ? new Date(+iniC - lenFx) : porAno ? new Date(+PV.ano - 2, 0, 1) : mesIni(mesSoma(mesC, -1)));
  // meta do período: no ano, soma dos meses (indicadores de soma) ou média dos meses com meta
  const metaPer = (k) => { if (FX) return null; if (!porAno) return metaDe(mes, PV.vend, k); const vs = mesesPer.map(m => metaDe(m, PV.vend, k)).filter(v => v != null); if (!vs.length) return null; if (IND.find(i => i[0] === k)[3]) return vs.length === 12 ? vs.reduce((a, b) => a + b, 0) : null; return vs.reduce((a, b) => a + b, 0) / vs.length; };
  const proj = (v) => atual && duPass ? v / duPass * duTot.length : v;
  const vals = { fat: N.fat, margem: N.margem, compradores: N.compradores, ticket: N.ticket, un: N.un, novos: B.novos, segundo: B.segundo, retencao: B.retencao };
  const valsC = { fat: NC.fat, margem: NC.margem, compradores: NC.compradores, ticket: NC.ticket, un: NC.un, novos: BC.novos, segundo: BC.segundo, retencao: BC.retencao };
  const card = (k, extra = '') => { const [, n, u, aditivo] = IND.find(i => i[0] === k), v = vals[k], m = metaPer(k), pr = aditivo ? proj(v) : v, r = m ? razao(atual && aditivo ? pr : v, m) : null, f = faixa(r), dv = u === '%' ? (v != null && valsC[k] != null ? v - valsC[k] : null) : valsC[k] ? (v - valsC[k]) / Math.abs(valsC[k]) : null;
    return `<div class="kpi"><small>${n}</small><b>${fmtV(v, u)}</b>${extra}
      ${m != null ? `<div class="kbar"><i style="width:${Math.min(100, (v / m) * 100)}%;background:${f?.c || COR.s1}"></i>${atual && aditivo ? `<em style="left:${Math.min(100, pr / m * 100)}%"></em>` : ''}</div>
      <div class="kmeta"><span>Meta ${fmtV(m, u)}</span>${f ? `<span class="st" style="--c:${f.c}">${f.ic} ${f.n} · ${Math.round(r * 100)}%</span>` : ''}</div>` : `<div class="kmeta"><span style="color:var(--mute)">sem meta · <a href="#" data-bo>definir</a></span></div>`}
      ${atual && aditivo ? `<div class="kmeta"><span>Projeção ${doU}</span><b>${fmtV(pr, u)}</b></div>` : ''}
      <div class="kmeta"><span>vs ${FX ? 'período anterior' : porAno ? 'ano anterior' : PV.cmp === 'ano' ? 'mesmo mês do ano passado' : 'mês anterior'}${atual ? ' (mesmo ponto)' : ''}</span>${dv == null ? '<span>—</span>' : `<span class="${dv >= 0 ? 'up' : 'dn'}">${dv >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(dv * 100))}${u === '%' ? ' p.p.' : '%'}</span>`}</div></div>`; };

  // ritmo do mês: acumulado dia a dia
  const bk = FX ? baldes(ini, fim) : null;
  const nd = FX ? bk.length : porAno ? 12 : new Date(fim - DIA).getDate(), xsD = FX ? bk.map(b => b.lab) : porAno ? mesesPer.map(k => mesNome(k, true).split('/')[0]) : Array.from({ length: nd }, (_, i) => String(i + 1));
  const acum = FX ? (de, peds, ate) => { let s = 0; return bk.map(b => { const a = new Date(+de + (b.a - ini)), z = new Date(+de + (b.b - ini)); if (a > ate) return null; s += peds.filter(o => o.data >= a && o.data < z).reduce((x, o) => x + o.valor, 0); return s; }); } : (de, peds, ate) => { let s = 0; return xsD.map((_, i) => { const d = porAno ? new Date(de.getFullYear(), i, 1) : new Date(+de + i * DIA); if (d > ate) return null; s += peds.filter(o => porAno ? o.data.getMonth() === i : o.data.getDate() === i + 1).reduce((a, o) => a + o.valor, 0); return s; }); };
  const pedM = pedidosDe(D, ini, fim), pedC = pedidosDe(D, iniC, fimC0), mFat = metaPer('fat');
  const serieMeta = mFat ? (porAno ? (() => { let s = 0, alguma = false; const v = mesesPer.map(k => { const m = metaDe(k, PV.vend, 'fat'); if (m != null) alguma = true; s += m || 0; return s; }); return alguma ? v : null; })() : (() => { let k = 0; return xsD.map((_, i) => { const d = isoDe(new Date(+ini + i * DIA)); if (duTot.includes(d)) k++; return mFat * k / duTot.length; }); })()) : null;
  const sRitmo = [{ nome: 'Realizado', cor: COR.s1, vals: acum(ini, pedM, corte) }, { nome: FX ? 'Período anterior' : porAno ? 'Ano anterior' : PV.cmp === 'ano' ? mesNome(mesC, true) : 'Mês anterior', cor: COR.s2, vals: acum(iniC, pedC, fimC0).slice(0, nd), tracejado: true }, ...(serieMeta ? [{ nome: 'Meta', cor: '#5A463B', vals: serieMeta, tracejado: true }] : [])];
  const falta = mFat ? Math.max(0, mFat - N.fat) : null, duRest = duTot.length - duPass;

  // 12 meses
  const m12 = porAno ? mesesPer : Array.from({ length: 12 }, (_, i) => mesSoma(mes, i - 11));
  const fat12 = m12.map(k => numeros(pedidosDe(D, mesIni(k), mesFim(k))));
  // produtos
  const unLinhaMes = (k, l) => pedidosDe(D, mesIni(k), mesFim(k)).reduce((a, o) => a + o.itens.filter(i => i.l === l).reduce((b, i) => b + i.q, 0), 0);
  const temItens = D.pedidos.some(o => o.itens.length);
  const sabores = (peds) => { const m = {}; peds.forEach(o => o.itens.forEach(i => { const k = i.l + '|' + i.sabor; m[k] = m[k] || { l: i.l, sabor: i.sabor, q: 0, rec: 0 }; m[k].q += i.q; m[k].rec += i.rec; })); return m; };
  const sabM = sabores(pedM), sabC = sabores(pedidosDe(D, iniC, fimCmp));
  const rankSab = Object.entries(sabM).sort((a, b) => b[1].q - a[1].q).map(([k, s]) => ({ n: `${s.sabor}`, v: s.q, c: LINHAS.find(l => l.k === s.l).c, d: sabC[k]?.q ? (s.q - sabC[k].q) / sabC[k].q : null, tip: `<b>${esc(LINHAS.find(l => l.k === s.l).n)} · ${esc(s.sabor)}</b><div>${fmt(s.q)} un. · ${brl(s.rec)}</div>${sabC[k] ? `<div>${PV.cmp === 'ano' ? 'Ano passado' : 'Mês anterior'}: ${fmt(sabC[k].q)} un.</div>` : ''}` }));
  // mix: clientes ativos (90 dias) por nº de linhas
  const mix = {}; D.pedidos.filter(o => o.data >= ini && o.data < fim && (PV.vend === 'todos' || o.vend === PV.vend)).forEach(o => { mix[o.pdv_id] = mix[o.pdv_id] || new Set(); o.itens.forEach(i => mix[o.pdv_id].add(i.l)); });
  const mixN = [1, 2, 3].map(n => Object.values(mix).filter(s => s.size === n).length), soUma = Object.entries(mix).filter(([, s]) => s.size === 1).map(([id, s]) => ({ p: S.pdvs.find(x => x.id === id), l: [...s][0] })).filter(x => x.p);
  // trocas (das contagens de reposição)
  const cont = D.contagens.filter(c => c.visitas && new Date(c.visitas.em) >= ini && new Date(c.visitas.em) < fim && (PV.vend === 'todos' || c.visitas.usuario_id === PV.vend));
  const trocaUn = cont.reduce((a, c) => a + (+c.troca || 0), 0), trocaR = cont.reduce((a, c) => a + (+c.troca || 0) * Number(D.prod[c.produto_id]?.custo || 2.5), 0);
  const trocaSab = {}; cont.forEach(c => { if (!c.troca) return; const p = D.prod[c.produto_id] || {}; const k = p.sabor || c.produto_id; trocaSab[k] = trocaSab[k] || { q: 0, r: 0, l: (p.bling_codigo || 'B').charAt(0) }; trocaSab[k].q += +c.troca; trocaSab[k].r += +c.troca * Number(p.custo || 2.5); });
  const trocaPdv = {}; cont.forEach(c => { if (!c.troca) return; trocaPdv[c.visitas.pdv_id] = (trocaPdv[c.visitas.pdv_id] || 0) + +c.troca; });
  // risco e potencial
  const R = ritmos(D), risco = R.filter(r => r.n >= 2 && r.atraso > 1.3 && r.semPed <= 180).sort((a, b) => b.mensal - a.mensal);
  const potencial = R.reduce((a, r) => a + r.mensal, 0), fat90 = D.pedidos.filter(o => o.data > new Date(Date.now() - 90 * DIA)).reduce((a, o) => a + o.valor, 0) / 3;
  // turmas
  const turmas = Array.from({ length: 12 }, (_, i) => mesSoma(mesKey(hoje), i - 11)).map(k => { const cl = Object.entries(D.porPdv).filter(([, ps]) => ps[0].mes === k).map(([id]) => id); return { k, n: cl.length, ret: Array.from({ length: 7 }, (_, j) => { const mk = mesSoma(k, j); if (mk > mesKey(hoje)) return null; return cl.length ? cl.filter(id => D.porPdv[id].some(o => o.mes === mk)).length / cl.length : null; }) }; }).filter(t => t.n);
  const azul = v => { if (v == null) return 'transparent'; const st = ['#cde2fb', '#b7d3f6', '#9ec5f4', '#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab']; return st[Math.min(9, Math.floor(v * 10))]; };
  // composição
  const porReg = {}, porCanal = {}, porCli = {}; pedM.forEach(o => { const p = S.pdvs.find(x => x.id === o.pdv_id); const rg = p?.regiao || '—', cn = p?.canal || 'Sem canal'; porReg[rg] = (porReg[rg] || 0) + o.valor; porCanal[cn] = (porCanal[cn] || 0) + o.valor; porCli[o.pdv_id] = (porCli[o.pdv_id] || 0) + o.valor; });
  const top10 = Object.values(porCli).sort((a, b) => b - a).slice(0, 10).reduce((a, b) => a + b, 0);
  // atividade comercial
  const vis = D.visitas.filter(v => v.tipo === 'prospeccao' && new Date(v.em) >= ini && new Date(v.em) < fim && (PV.vend === 'todos' || v.usuario_id === PV.vend));
  const cads = S.pdvs.filter(p => new Date(p.criado_em) >= ini && new Date(p.criado_em) < fim && p.origem !== 'carteira_atual' && p.origem !== 'google_maps').length;
  const MT = metas(), visMeta = (MT.visitas_dia || 0) * duTot.length, conv = vis.length ? B.novos / new Set(vis.map(v => v.pdv_id)).size : null;

  $('#main').innerHTML = `<section class="view on"><div class="dash pnl">
  <div class="pfiltros"><div><h2>Painel</h2><small>${rot}${atual && (!FX || PV.per === 'semana') ? ` · ${duPass} de ${duTot.length} dias úteis` : ''} · ${PV.vend === 'todos' ? 'todos os vendedores' : esc(nomeVend(PV.vend))}</small></div>
   <div class="row" style="gap:8px;flex-wrap:wrap"><select id="pvPer">${[['dia', 'Por dia'], ['semana', 'Por semana'], ['mes', 'Por mês'], ['90d', 'Últimos 90 dias'], ['6m', 'Últimos 6 meses'], ['ano', 'Por ano'], ['custom', 'Personalizado']].map(([k, n]) => `<option value="${k}" ${PV.per === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
   ${PV.per === 'semana' ? `<select id="pvSem">${semanasPainel(hoje).map(w => `<option value="${w.v}" ${w.v === PV.sem ? 'selected' : ''}>${w.n}</option>`).join('')}</select>` : PV.per === 'custom' ? `<button class="btn" id="pvCal">📅 ${esc(fx.curto)}</button>` : ''}
   ${FX ? '' : porAno ? `<select id="pvAno">${anos.map(a => `<option ${a === PV.ano ? 'selected' : ''}>${a}</option>`).join('')}</select>` : `<select id="pvMes">${meses.map(k => `<option value="${k}" ${k === mes ? 'selected' : ''}>${mesNome(k)}</option>`).join('')}</select>`}
   ${FX ? '<span class="pcmp">vs período anterior</span>' : porAno ? '<span class="pcmp">vs ano anterior</span>' : `<select id="pvCmp"><option value="ant" ${PV.cmp === 'ant' ? 'selected' : ''}>vs mês anterior</option><option value="ano" ${PV.cmp === 'ano' ? 'selected' : ''}>vs mesmo mês do ano passado</option></select>`}
   <select id="pvVend"><option value="todos">Todos os vendedores</option>${vends.map(v => `<option value="${v}" ${PV.vend === v ? 'selected' : ''}>${esc(nomeVend(v))}</option>`).join('')}</select>
   <button class="btn" id="pvAtual" title="Recarregar os dados">↻</button><button class="btn pri" id="pvBO">⚙️ Metas</button></div></div>

  <div class="kpis">${card('fat')}${card('margem', `<small class="sub">${N.margemP != null ? Math.round(N.margemP * 100) + '% de margem' : ''}${pedM.some(o => o.estimado) ? ' · parte estimada' : ''}</small>`)}${card('compradores', `<small class="sub">${N.pedidos} pedidos</small>`)}${card('ticket', `<small class="sub">${fmt(Math.round(N.un))} unidades</small>`)}</div>

  <div class="pgrid">
   <div class="panel"><h3>Ritmo ${doU}</h3><p class="psub">Faturamento acumulado ${FX ? (bk.semanal ? 'semana a semana' : 'dia a dia') : porAno ? 'mês a mês' : 'dia a dia'}${mFat ? ', contra a meta' : ''}</p>${grafLinhas('gRitmo', xsD, sRitmo, 'R$')}${legenda(sRitmo)}
    <div class="pnota">${mFat ? (atual ? (falta > 0 ? `Faltam <b>${brl(falta)}</b> em ${duRest} dias úteis: <b>${brl(duRest ? falta / duRest : falta)} por dia útil</b>.` : `<b>Meta ${doU} batida.</b>`) : `Fechou em ${Math.round(N.fat / mFat * 100)}% da meta.`) : 'Defina a meta de faturamento em ⚙️ Metas para ver a linha da meta.'}</div></div>
   ${porAno ? `<div class="panel"><h3>Faturamento · meses de ${PV.ano}</h3><p class="psub">Barras: faturamento · traço: meta de cada mês</p>${grafBarras('g12', m12.map(k => mesNome(k, true)), [{ nome: 'Faturamento', cor: COR.s1, vals: fat12.map(n => n.fat) }], 'R$', { metas: m12.map(k => metaDe(k, PV.vend, 'fat')) })}</div>`
     : FX ? `<div class="panel"><h3>Faturamento por ${bk.semanal ? 'semana' : 'dia'} · ${rotCurto}</h3><p class="psub">Quanto entrou em cada ${bk.semanal ? 'semana' : 'dia'} do período</p>${grafBarras('g12', xsD, [{ nome: 'Faturamento', cor: COR.s1, vals: bk.map(b => b.a > corte ? null : numeros(pedidosDe(D, b.a, b.b)).fat) }], 'R$')}</div>`
     : `<div class="panel"><h3>Faturamento por dia · ${mesNome(mes, true)}</h3><p class="psub">Quanto entrou em cada dia do mês${mFat ? ` · meta do mês ${fmtV(mFat, 'R$')}` : ''}</p>${grafBarras('g12', xsD, [{ nome: 'Faturamento', cor: COR.s1, vals: xsD.map((_, i) => { const d0 = new Date(+ini + i * DIA); return d0 > corte ? null : numeros(pedidosDe(D, d0, new Date(+d0 + DIA))).fat; }) }], 'R$')}</div>`}
  </div>

  <h2 class="psec">Saída de produtos</h2>
  ${temItens ? `<div class="pgrid">
   <div class="panel"><h3>Unidades por linha · ${porAno ? 'meses de ' + PV.ano : '12 meses'}</h3>${(() => { const ss = LINHAS.map(l => ({ nome: l.n, cor: l.c, vals: m12.map(k => k > mesKey(hoje) ? null : unLinhaMes(k, l.k)) })); return grafLinhas('gLinhas', m12.map(k => mesNome(k, true)), ss, 'n') + legenda(ss); })()}</div>
   <div class="panel"><h3>Ranking de sabores · ${rotCurto}</h3><p class="psub">Unidades ${noU} e variação ${FX ? 'contra o período anterior' : porAno || PV.cmp === 'ano' ? 'contra o ano anterior' : 'contra o mês anterior'}</p>${rankSab.length ? ranking(rankSab, 'n') + legenda(LINHAS.map(l => ({ nome: l.n, cor: l.c }))) : '<p class="empty">Sem itens neste mês.</p>'}</div>
   <div class="panel"><h3>Mix por cliente · ${rotCurto}</h3><p class="psub">Clientes que compraram ${noU}${PV.vend === 'todos' ? '' : ' (' + esc(nomeVend(PV.vend)) + ')'}, por quantas linhas levam</p>
    <div class="mixn">${mixN.map((n, i) => `<div><b>${n}</b><small>${i + 1} linha${i ? 's' : ''}</small></div>`).join('')}</div>
    ${soUma.length ? `<p class="psub" style="margin-top:10px">Compram só uma linha: oportunidade de oferecer as outras</p><div class="lst">${soUma.slice(0, 8).map(x => `<div class="trow" data-ab="${x.p.id}"><i style="background:${LINHAS.find(l => l.k === x.l)?.c}"></i><div style="flex:1">${esc(x.p.nome)}</div><small>só ${esc(LINHAS.find(l => l.k === x.l)?.n || '')}</small></div>`).join('')}</div>` : ''}</div>
   <div class="panel"><h3>Faturamento por linha · ${rotCurto}</h3>${ranking(LINHAS.map(l => ({ n: l.n, v: pedM.reduce((a, o) => a + o.itens.filter(i => i.l === l.k).reduce((b, i) => b + i.rec, 0), 0), c: l.c })), 'R$')}<p class="psub" style="margin-top:8px">Margem média dos itens: <b>${Math.round(D.margemMedia * 100)}%</b> (preço praticado menos custo da Baccaro)</p></div>
  </div>` : `<div class="panel"><p class="empty">Os itens dos pedidos ainda não foram puxados do Bling. Vá em <b>Regras e metas → Puxar itens dos pedidos</b>.</p></div>`}

  <h2 class="psec">Trocas e impacto financeiro · ${rotCurto}</h2>
  ${cont.length ? `<div class="kpis"><div class="kpi"><small>Unidades trocadas</small><b>${fmt(trocaUn)}</b><small class="sub">${N.un ? (trocaUn / N.un * 100).toFixed(1).replace('.', ',') + '% do vendido ' + noU : ''}</small></div><div class="kpi"><small>Custo das trocas</small><b>${brl(trocaR)}</b><small class="sub">produto perdido, a preço de custo</small></div><div class="kpi"><small>Margem consumida</small><b>${N.margem ? Math.round(trocaR / N.margem * 100) + '%' : '—'}</b><small class="sub">da margem bruta ${doU}</small></div><div class="kpi"><small>Pontos com troca</small><b>${Object.keys(trocaPdv).length}</b></div></div>
   <div class="pgrid"><div class="panel"><h3>Trocas por sabor · ${rotCurto}</h3>${ranking(Object.entries(trocaSab).sort((a, b) => b[1].q - a[1].q).map(([k, s]) => ({ n: k, v: s.q, c: LINHAS.find(l => l.k === s.l)?.c, tip: `<b>${esc(k)}</b><div>${s.q} un. · ${brl(s.r)} de custo</div>` })), 'n')}</div>
   <div class="panel"><h3>Pontos que mais trocam · ${rotCurto}</h3>${ranking(Object.entries(trocaPdv).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, q]) => ({ n: S.pdvs.find(p => p.id === id)?.nome || '—', v: q, c: COR.s2 })), 'n')}</div></div>`
   : `<div class="panel"><p class="empty">Sem trocas registradas em ${rot}. As trocas entram pelas contagens de reposição (aba Reposição): assim que vocês registrarem, aqui aparecem as unidades, o custo e quanto da margem elas consomem.</p></div>`}

  <h2 class="psec">Base de clientes</h2>
  <div class="pgrid">
   <div class="panel"><h3>Movimento da base · ${rotCurto}</h3><p class="psub">Cliente ativo = comprou nos últimos 90 dias</p>${ponte(B)}</div>
   <div class="panel"><h3>Saúde da base</h3><div class="kpis k2">${card('retencao', `<small class="sub">de quem comprou ${noU} anterior</small>`)}${card('segundo', `<small class="sub">${B.coorte} clientes abertos nos últimos 6 meses</small>`)}${card('novos')}
    ${(() => { const ATV = ['ativo', 'avaliacao', 'revisao'], reat = (a, b) => [...new Set((D.etapas || []).filter(e => ['inativo', 'perdido'].includes(e.de) && ATV.includes(e.para) && new Date(e.em) >= a && new Date(e.em) < b).map(e => e.pdv_id))];
      const r = reat(ini, fim), rc = reat(iniC, fimCmp), dv = r.length - rc.length, nomes = r.map(id => S.pdvs.find(p => p.id === id)?.nome).filter(Boolean);
      return `<div class="kpi"><small>Reativados</small><b>${r.length}</b><small class="sub">voltaram de inativo/perdido para ativo ${noU}${nomes.length ? ': ' + esc(nomes.slice(0, 4).join(', ')) + (nomes.length > 4 ? '…' : '') : ''}</small><div class="kmeta"><span>vs ${FX ? 'período anterior' : porAno ? 'ano anterior' : PV.cmp === 'ano' ? 'mesmo mês do ano passado' : 'mês anterior'}${atual ? ' (mesmo ponto)' : ''}</span><span class="${dv > 0 ? 'up' : dv < 0 ? 'dn' : ''}">${dv ? (dv > 0 ? '▲ ' : '▼ ') + Math.abs(dv) : '—'}</span></div></div>`; })()}
    <div class="kpi"><small>Base ativa ÷ potencial</small><b>${potencial ? Math.round(fat90 / potencial * 100) + '%' : '—'}</b><small class="sub">${brl(fat90)}/mês faturados de ${brl(potencial)}/mês possíveis se todos comprassem no seu ritmo</small></div></div></div>
  </div>
  <div class="pgrid">
   <div class="panel"><h3>Receita em risco · ${brl(risco.reduce((a, r) => a + r.mensal, 0))}/mês</h3><p class="psub">Clientes fora do próprio ritmo de compra, do maior para o menor</p>
    <div class="lst">${risco.slice(0, 12).map(r => `<div class="trow" style="cursor:default"><i style="background:${r.atraso > 2.5 ? COR.ruim : COR.aviso}"></i><div style="flex:1"><b>${esc(r.p.nome)}</b><br><small style="color:var(--mute)">comprava a cada ${Math.round(r.inter)} dias · sem pedido há ${r.semPed} dias · ${r.atraso > 2.5 ? 'parou' : 'atrasado'}</small></div><b style="margin-right:8px">${brl(r.mensal)}/mês</b><button class="mini" data-rtar="${r.p.id}">+ tarefa</button><button class="mini" data-rven="${r.p.id}">venda</button></div>`).join('') || '<p class="empty">Ninguém fora do ritmo. 👏</p>'}</div></div>
   <div class="panel"><h3>Turmas de abertura</h3><p class="psub">% dos clientes abertos em cada mês que compraram no mês 0, 1, 2… depois</p>
    <table class="coh"><tr><th>Abertura</th><th>Clientes</th>${Array.from({ length: 7 }, (_, j) => `<th>M${j}</th>`).join('')}</tr>${turmas.map(t => `<tr><td>${mesNome(t.k, true)}</td><td>${t.n}</td>${t.ret.map(v => `<td style="background:${azul(v)};color:${v != null && v > .55 ? '#fff' : 'var(--choc)'}" data-tip="${v == null ? '' : `${mesNome(t.k, true)}: ${Math.round(v * 100)}% compraram`}">${v == null ? '' : Math.round(v * 100) + '%'}</td>`).join('')}</tr>`).join('')}</table></div>
  </div>

  <h2 class="psec">Composição · ${rotCurto}</h2>
  <div class="pgrid">
   <div class="panel"><h3>Por região</h3>${ranking(Object.entries(porReg).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ n: k + (regNome(k) !== 'sem região' ? ' · ' + regNome(k) : ''), v, c: COR.s1 })), 'R$')}</div>
   <div class="panel"><h3>Por canal</h3>${ranking(Object.entries(porCanal).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => ({ n: k, v, c: COR.s1 })), 'R$')}<p class="psub" style="margin-top:8px">Os 10 maiores clientes fizeram <b>${N.fat ? Math.round(top10 / N.fat * 100) : 0}%</b> do faturamento do ${unid}.</p></div>
  </div>

  <h2 class="psec">Atividade comercial · ${rotCurto}</h2>
  <div class="kpis"><div class="kpi"><small>Visitas de prospecção</small><b>${vis.length}</b>${visMeta ? `<div class="kbar"><i style="width:${Math.min(100, vis.length / visMeta * 100)}%;background:${faixa(vis.length / visMeta).c}"></i></div><div class="kmeta"><span>Meta ${visMeta}</span></div>` : ''}</div>
   <div class="kpi"><small>Conversão visita → cliente</small><b>${conv == null ? '—' : Math.round(conv * 100) + '%'}</b><small class="sub">${B.novos} novos de ${new Set(vis.map(v => v.pdv_id)).size} pontos visitados</small></div>
   <div class="kpi"><small>Pontos cadastrados</small><b>${cads}</b><small class="sub">meta ${(MT.cadastros_semana || 0) * Math.round(duTot.length / 6)} ${noU}</small></div>
   <div class="kpi"><small>Tarefas atrasadas</small><b>${S.pdvs.filter(p => p.acao_data && ymd(p.acao_data) < hojeISO()).length}</b></div></div>

  ${blocoCarteira(D, ini, fim, rotCurto)}${blocoConsignado(D, ini, fim, rotCurto)}
  <div id="orfaosBling"></div>
  ${(() => { const al = alertasProsp(); return al.length ? `<div class="panel alertas"><h3>Alertas de prospecção (${al.length}) · visitados sem próxima ação</h3>${al.slice(0, 30).map(p => `<div class="trow" style="cursor:default"><i style="background:${p.ultimo_resultado === 'nao_estava' ? '#3F6FA8' : etapa(p.etapa).c}"></i><div style="flex:1"><b>${esc(p.nome)}</b><br><small style="color:var(--mute)">${RESULTADOS[p.ultimo_resultado]?.n || 'Visitado'} em ${dstr(p.ultima_prospeccao)}${p.melhor_horario ? ' · melhor horário: ' + esc(p.melhor_horario) : ''}</small></div><button class="mini" data-altar="${p.id}">+ tarefa</button><button class="mini" data-alab="${p.id}">abrir</button></div>`).join('')}</div>` : ''; })()}
  </div></section>`;

  const sec = $('#main section'); ligarGraficos(sec);
  $('#pvPer').onchange = e => { PV.per = e.target.value; if (PV.per === 'custom' && !PV.de) { PV.de = isoDe(new Date(Date.now() - 29 * DIA)); PV.ate = hojeISO(); } telaPainel(); if (PV.per === 'custom') setTimeout(() => $('#pvCal')?.click(), 50); };
  if ($('#pvSem')) $('#pvSem').onchange = e => { PV.sem = e.target.value; telaPainel(); };
  if ($('#pvCal')) $('#pvCal').onclick = e => { e.stopPropagation(); calendarioFaixa($('#pvCal'), PV.de, PV.ate, (de, ate) => { PV.de = de; PV.ate = ate; telaPainel(); }); };
  if ($('#pvMes')) $('#pvMes').onchange = e => { PV.mes = e.target.value; telaPainel(); };
  if ($('#pvAno')) $('#pvAno').onchange = e => { PV.ano = e.target.value; telaPainel(); };
  if ($('#pvCmp')) $('#pvCmp').onchange = e => { PV.cmp = e.target.value; telaPainel(); };
  $('#pvVend').onchange = e => { PV.vend = e.target.value; telaPainel(); };
  $('#pvAtual').onclick = () => telaPainel(true);
  $('#pvDetCart').onclick = () => irPara('carteiramet');
  document.querySelectorAll('#main tr[data-perfil]').forEach(tr => tr.onclick = () => abrirPerfil(tr.dataset.perfil));
  sec.querySelectorAll('[data-cmet]').forEach(d => d.onclick = () => { S.perfilId = d.dataset.cmet; S.sel = d.dataset.cmet; irPara('pedcli'); });
  $('#pvBO').onclick = () => telaBackoffice(); sec.querySelectorAll('[data-bo]').forEach(a => a.onclick = e => { e.preventDefault(); telaBackoffice(); });
  sec.querySelectorAll('[data-ab]').forEach(d => d.onclick = () => abrirPerfil(d.dataset.ab));
  sec.querySelectorAll('[data-rtar]').forEach(b => b.onclick = () => { const p = S.pdvs.find(x => x.id === b.dataset.rtar); modalTarefa({ data: hojeISO(), titulo: 'Recuperar: ' + p.nome, tipo: 'ligacao', pdv_id: p.id, contato_id: p.contato_id }, () => telaPainel()); });
  sec.querySelectorAll('[data-rven]').forEach(b => b.onclick = () => { S.abPdv = b.dataset.rven; S.vendaVolta = null; irPara('abertura'); });
  document.querySelectorAll('[data-altar]').forEach(b => b.onclick = () => { const p = S.pdvs.find(x => x.id === b.dataset.altar); modalTarefa({ data: hojeISO(), titulo: 'Retorno: ' + p.nome, pdv_id: p.id, contato_id: p.contato_id }, () => telaPainel()); });
  document.querySelectorAll('[data-alab]').forEach(b => b.onclick = () => abrirPerfil(b.dataset.alab));
  db.blingOrfaos().then(ls => { const el = $('#orfaosBling'); if (!el || !ls.length) return;
    el.innerHTML = `<div class="panel alertas"><h3>Pedidos do Bling sem cliente no app (${ls.length})</h3><p style="color:var(--soft);margin-top:0">Cadastre o cliente (com o mesmo CNPJ) e o pedido entra na próxima sincronização, ou ignore.</p>${ls.slice(0, 30).map(o => `<div class="trow" style="cursor:default"><div style="flex:1"><b>${esc(o.contato_nome || '—')}</b><br><small style="color:var(--mute)">nº ${esc(o.numero)} · ${o.data ? new Date(o.data + 'T12:00').toLocaleDateString('pt-BR') : ''} · ${brl(o.total)} · ${esc(o.situacao || '')}${o.documento ? ' · doc ' + esc(o.documento) : ''}</small></div><button class="mini" data-orign="${o.bling_id}">ignorar</button></div>`).join('')}</div>`;
    el.querySelectorAll('[data-orign]').forEach(b => b.onclick = async () => { try { await db.blingIgnorar(b.dataset.orign); b.closest('.trow').remove(); } catch (e) { erro(e); } });
  }).catch(() => { });
}
// ponte da base: início + novos + recuperados − perdidos = fim
// ---- períodos do painel: semana, últimos 3/6 meses e personalizado ----
const segundaDe = d => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const w = (x.getDay() + 6) % 7; return new Date(+x - w * DIA); };
const ddmm = d => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
function semanasPainel(hoje) { const s0 = segundaDe(hoje); return Array.from({ length: 26 }, (_, i) => { const a = new Date(+s0 - i * 7 * DIA), b = new Date(+a + 6 * DIA); return { v: isoDe(a), n: (i === 0 ? 'Esta semana · ' : i === 1 ? 'Semana passada · ' : '') + `${ddmm(a)} a ${ddmm(b)}` }; }); }
function faixaPainel(hoje) {
  const amanha = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 1);
  if (PV.per === 'semana') { if (!PV.sem) PV.sem = isoDe(segundaDe(hoje)); const ini = new Date(PV.sem + 'T00:00'), fim = new Date(+ini + 7 * DIA); return { ini, fim, rot: `Semana de ${ddmm(ini)} a ${ddmm(new Date(+fim - DIA))}`, curto: `semana ${ddmm(ini)}` }; }
  if (PV.per === '90d') { const ini = new Date(+amanha - 90 * DIA); return { ini, fim: amanha, rot: `Últimos 90 dias · ${ddmm(ini)} a ${ddmm(hoje)}`, curto: 'últimos 90 dias' }; }
  if (PV.per === '6m') { const ini = new Date(hoje.getFullYear(), hoje.getMonth() - 6, hoje.getDate() + 1); return { ini, fim: amanha, rot: `Últimos 6 meses · ${ddmm(ini)} a ${ddmm(hoje)}`, curto: 'últimos 6 meses' }; }
  if (!PV.de) { PV.de = isoDe(new Date(+hoje - 29 * DIA)); PV.ate = isoDe(hoje); }
  const ini = new Date(PV.de + 'T00:00'), fim = new Date(new Date(PV.ate + 'T00:00').getTime() + DIA), y = d => d.getFullYear() !== hoje.getFullYear() ? '/' + String(d.getFullYear()).slice(2) : '';
  return { ini, fim, rot: `De ${ddmm(ini)}${y(ini)} a ${ddmm(new Date(+fim - DIA))}${y(new Date(+fim - DIA))}`, curto: `${ddmm(ini)}${y(ini)} – ${ddmm(new Date(+fim - DIA))}${y(new Date(+fim - DIA))}` };
}
function diasUteisEntre(ini, fim) { const fer = new Set(metasV2().feriados || []), out = []; for (let d = new Date(ini); d < fim; d = new Date(+d + DIA)) if (d.getDay() !== 0 && !fer.has(isoDe(d))) out.push(isoDe(d)); return out; }
// divide a faixa em dias (até 62 dias) ou em semanas
function baldes(ini, fim) { const dias = Math.round((fim - ini) / DIA), sem = dias > 62, passo = sem ? 7 : 1, out = [];
  for (let a = new Date(ini); a < fim; a = new Date(+a + passo * DIA)) { const b = new Date(Math.min(+fim, +a + passo * DIA)); out.push({ a, b, lab: sem ? ddmm(a) : dias <= 7 ? DIAS_SEM[a.getDay()] + ' ' + a.getDate() : String(a.getDate()) }); }
  out.semanal = sem; return out; }
// calendário: 1º clique escolhe o dia inicial, 2º o final (um mês por vez; o hover só repinta as classes, sem refazer os botões)
function calendarioFaixa(ancora, de, ate, ok) {
  document.getElementById('calFx')?.remove();
  let a = de ? new Date(de + 'T12:00') : null, b = ate ? new Date(ate + 'T12:00') : null, ver = new Date((b || new Date()).getFullYear(), (b || new Date()).getMonth(), 1);
  const el = document.createElement('div'); el.id = 'calFx'; el.className = 'calfx'; document.body.appendChild(el);
  const r = ancora.getBoundingClientRect(); el.style.top = (r.bottom + 6) + 'px'; el.style.left = Math.max(8, Math.min(r.left, innerWidth - 300)) + 'px';
  const marca = (hov = null) => { const fimR = b || (a && hov) || null, lo = a && fimR ? (a < fimR ? a : fimR) : a, hi = a && fimR ? (a < fimR ? fimR : a) : a;
    el.querySelectorAll('[data-d]').forEach(x => { const dt = new Date(x.dataset.d + 'T12:00'), iso = x.dataset.d;
      x.classList.toggle('ini', !!lo && isoDe(lo) === iso); x.classList.toggle('fim', !!hi && isoDe(hi) === iso); x.classList.toggle('meio', !!(lo && hi && dt > lo && dt < hi)); });
    const m = el.querySelector('.calmsg'); if (m) m.textContent = !a || b ? 'Clique no dia inicial' : 'Agora clique no dia final';
    el.querySelector('.calft small').textContent = a ? ddmm(a) + (b ? ' – ' + ddmm(b) : ' – …') : ''; el.querySelector('[data-ok]').disabled = !(a && b); };
  const pinta = () => { const pri = new Date(ver.getFullYear(), ver.getMonth(), 1), off = (pri.getDay() + 6) % 7, n = new Date(ver.getFullYear(), ver.getMonth() + 1, 0).getDate();
    let g = ''; for (let d = 1; d <= n; d++) { const iso = isoDe(new Date(ver.getFullYear(), ver.getMonth(), d, 12)); g += `<button type="button" data-d="${iso}" class="${iso === hojeISO() ? 'hj' : ''}">${d}</button>`; }
    el.innerHTML = `<div class="calhd"><button type="button" data-n="-1">‹</button><b>${pri.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</b><button type="button" data-n="1">›</button></div><small class="calmsg"></small>
     <div class="calg">${['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map(x => `<i>${x}</i>`).join('')}${'<span></span>'.repeat(off)}${g}</div>
     <div class="calft"><small></small><span><button type="button" class="mini" data-x>Cancelar</button> <button type="button" class="mini on" data-ok>Aplicar</button></span></div>`;
    marca(); };
  // a mensagem fica numa linha própria
  const msg = () => el.querySelector('.calmsg');
  pinta();
  const marcaMsg = () => { if (msg()) msg().textContent = !a || b ? 'Clique no dia inicial' : 'Agora clique no dia final'; };
  el.addEventListener('click', e => { e.stopPropagation(); const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.n) { ver = new Date(ver.getFullYear(), ver.getMonth() + +t.dataset.n, 1); pinta(); return marcaMsg(); }
    if (t.dataset.d) { const d = new Date(t.dataset.d + 'T12:00'); if (!a || b) { a = d; b = null; } else { b = d; if (b < a) [a, b] = [b, a]; } marca(); return marcaMsg(); }
    if ('x' in t.dataset) return el.remove();
    if ('ok' in t.dataset && a && b) { el.remove(); ok(isoDe(a), isoDe(b)); } });
  el.addEventListener('mouseover', e => { const t = e.target.closest('[data-d]'); if (t && a && !b) marca(new Date(t.dataset.d + 'T12:00')); });
  marcaMsg();
  setTimeout(() => document.addEventListener('click', function fora(ev) { if (!document.body.contains(el)) return document.removeEventListener('click', fora); if (!el.contains(ev.target)) { el.remove(); document.removeEventListener('click', fora); } }), 0);
}
function ponte(B) {
  const passos = [['Ativos no início', B.ativosIni, 'tot'], ['Novos', B.novos, 'mais'], ['Recuperados', B.recup, 'mais'], ['Perdidos', -B.perdidos, 'menos'], ['Ativos agora', B.ativosFim, 'tot']];
  const W = 640, H = 220, L = 20, R = 20, T = 22, Bm = 40, iw = W - L - R, ih = H - T - Bm, max = Math.max(B.ativosIni + B.novos + B.recup, B.ativosFim, 1), Y = v => T + ih - v / max * ih, gw = iw / passos.length, bw = Math.min(70, gw - 18);
  let acc = 0, g = '';
  passos.forEach(([n, v, t], i) => { const x = L + gw * i + (gw - bw) / 2; let y0, y1;
    if (t === 'tot') { y0 = 0; y1 = v; acc = v; } else { y0 = acc; y1 = acc + v; acc = y1; }
    const top = Y(Math.max(y0, y1)), bot = Y(Math.min(y0, y1)), cor = t === 'tot' ? COR.s1 : t === 'mais' ? COR.bom : COR.ruim;
    g += `<rect x="${x}" y="${top}" width="${bw}" height="${Math.max(2, bot - top)}" fill="${cor}" data-tip="${esc(n)}: ${Math.abs(v)} clientes"/><text x="${x + bw / 2}" y="${top - 6}" text-anchor="middle" class="lb" fill="var(--choc)">${t === 'tot' ? v : (v >= 0 ? '+' : '−') + Math.abs(v)}</text><text x="${x + bw / 2}" y="${H - 22}" text-anchor="middle" class="ax">${n}</text>`;
    if (i < passos.length - 1) g += `<line x1="${x + bw}" x2="${x + gw}" y1="${Y(acc)}" y2="${Y(acc)}" stroke="${COR.eixo}" stroke-dasharray="2 3"/>`; });
  return `<svg viewBox="0 0 ${W} ${H}" class="grf2" role="img">${g}</svg>`;
}

/* ---- backoffice de metas ---- */
async function telaBackoffice() {
  const M = metasV2(); let mes = PV.mes || mesKey(new Date());
  if (!PV.dados) PV.dados = prepararPainel(await db.painelDados());
  const vends = ['todos', ...new Set([...PV.dados.pedidos.map(o => o.vend), ...PV.dados.perfis.map(p => p.id)])];
  const sugestao = k => { const N3 = [1, 2, 3].map(i => numeros(pedidosDe(PV.dados, mesIni(mesSoma(mes, -i)), mesFim(mesSoma(mes, -i)), 'todos'))); const v = N3.map(n => n[k]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const desenhar = () => {
    const mm = M.meses[mes] || {};
    $('#main').innerHTML = `<section class="view on"><div class="dash pnl">
    <div class="pfiltros"><div><h2>⚙️ Backoffice de metas</h2><small>As metas valem para o Painel. Cada mês guarda a sua meta, então o histórico fica comparável.</small></div><button class="btn" id="boVolta">← Voltar ao painel</button></div>
    <div class="panel"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:10px"><div class="row" style="gap:6px"><button class="btn" id="boAnt">‹</button><h3 style="margin:0;min-width:170px;text-align:center">${mesNome(mes)}</h3><button class="btn" id="boProx">›</button></div>
     <div class="row" style="gap:6px"><button class="btn" id="boCopia">Copiar do mês anterior</button><button class="btn" id="boSug">Sugerir pela média dos últimos 3 meses</button></div></div>
     <p class="psub">${diasUteis(mes).length} dias úteis (segunda a sábado, sem feriados). Deixe em branco o que não tiver meta. Em "Todos", os indicadores de soma usam a soma dos vendedores quando ficarem em branco.</p>
     <div style="overflow:auto"><table class="bo"><tr><th>Indicador</th>${vends.map(v => `<th>${v === 'todos' ? 'Todos' : esc(nomeVend(v))}</th>`).join('')}</tr>
     ${IND.map(([k, n, u]) => `<tr><td><b>${n}</b><br><small style="color:var(--mute)">${u === 'R$' ? 'em reais' : u === '%' ? 'em %' : 'quantidade'}</small></td>${vends.map(v => { const val = mm[v]?.[k]; return `<td><input type="number" step="${u === '%' ? 1 : u === 'R$' ? 10 : 1}" data-v="${v}" data-k="${k}" data-u="${u}" value="${val == null || val === '' ? '' : u === '%' ? Math.round(val * 100) : val}" placeholder="—"></td>`; }).join('')}</tr>`).join('')}</table></div>
     <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn pri" id="boSalva">Salvar metas de ${mesNome(mes)}</button></div></div>

    <div class="pgrid">
     <div class="panel"><h3>Meta anual com sazonalidade</h3><p class="psub">Informe o faturamento do ano e o peso de cada mês. "Distribuir" preenche a meta de faturamento (Todos) mês a mês.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap"><label class="lb" style="margin:0">Ano <input type="number" id="anAno" value="${mes.slice(0, 4)}" style="width:90px"></label><label class="lb" style="margin:0">Faturamento do ano (R$) <input type="number" id="anVal" step="1000" value="${M.anual?.[mes.slice(0, 4)]?.valor || ''}" style="width:140px"></label></div>
      <div class="pesos">${Array.from({ length: 12 }, (_, i) => `<label><small>${mesNome(mes.slice(0, 4) + '-' + String(i + 1).padStart(2, '0'), true).split('/')[0]}</small><input type="number" class="peso" value="${M.anual?.[mes.slice(0, 4)]?.pesos?.[i] ?? 100}"></label>`).join('')}</div>
      <p class="psub">Pesos relativos: 100 = mês normal, 120 = 20% acima, 80 = 20% abaixo.</p><button class="btn" id="anDist">Distribuir no ano</button></div>
     <div class="panel"><h3>Cores das metas</h3><p class="psub">Quando o resultado fica verde, amarelo ou vermelho</p>
      <div class="row" style="gap:10px;flex-wrap:wrap"><label class="lb" style="margin:0">✓ Verde a partir de <input type="number" id="fxV" value="${M.faixas.verde}" style="width:70px">%</label><label class="lb" style="margin:0">! Amarelo a partir de <input type="number" id="fxA" value="${M.faixas.amarelo}" style="width:70px">%</label></div>
      <p class="psub">Abaixo do amarelo fica vermelho. No mês atual, o painel compara a projeção de fechamento com a meta.</p>
      <h3 style="margin-top:16px">Feriados</h3><p class="psub">Um por linha (dd/mm/aaaa). Saem da contagem de dias úteis.</p><textarea id="fer" rows="5" style="width:100%">${(M.feriados || []).map(d => d.split('-').reverse().join('/')).join('\n')}</textarea>
      <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="btn pri" id="fxSalva">Salvar cores e feriados</button></div></div>
    </div></div></section>`;
    const salvar = async (msg) => { try { await db.salvarRegra('metas_v2', M); S.base.regras.metas_v2 = JSON.parse(JSON.stringify(M)); toast(msg); } catch (e) { erro(e); } };
    $('#boVolta').onclick = () => telaPainel(); $('#boAnt').onclick = () => { mes = mesSoma(mes, -1); desenhar(); }; $('#boProx').onclick = () => { mes = mesSoma(mes, 1); desenhar(); };
    $('#boSalva').onclick = () => { const o = {}; document.querySelectorAll('table.bo input').forEach(i => { if (i.value === '') return; (o[i.dataset.v] = o[i.dataset.v] || {})[i.dataset.k] = i.dataset.u === '%' ? +i.value / 100 : +i.value; }); M.meses[mes] = o; salvar(`Metas de ${mesNome(mes)} salvas`); };
    $('#boCopia').onclick = () => { const a = M.meses[mesSoma(mes, -1)]; if (!a) return toast('O mês anterior não tem metas'); M.meses[mes] = JSON.parse(JSON.stringify(a)); desenhar(); toast('Copiado. Confira e clique em Salvar.'); };
    $('#boSug').onclick = () => { document.querySelectorAll('table.bo input[data-v="todos"]').forEach(i => { const v = sugestao(i.dataset.k); if (v != null && i.value === '') i.value = i.dataset.u === '%' ? Math.round(v * 100) : Math.round(v); }); toast('Sugestão preenchida em "Todos" (só onde estava vazio). Ajuste e salve.'); };
    $('#anDist').onclick = () => { const ano = $('#anAno').value, val = +$('#anVal').value, pesos = [...document.querySelectorAll('.peso')].map(i => +i.value || 0), sp = pesos.reduce((a, b) => a + b, 0); if (!val || !sp) return toast('Informe o faturamento do ano e os pesos');
      M.anual = M.anual || {}; M.anual[ano] = { valor: val, pesos }; pesos.forEach((p, i) => { const k = ano + '-' + String(i + 1).padStart(2, '0'); M.meses[k] = M.meses[k] || {}; M.meses[k].todos = { ...(M.meses[k].todos || {}), fat: Math.round(val * p / sp) }; }); salvar(`Meta de ${ano} distribuída nos 12 meses`).then(desenhar); };
    $('#fxSalva').onclick = () => { M.faixas = { verde: +$('#fxV').value || 100, amarelo: +$('#fxA').value || 85 }; M.feriados = $('#fer').value.split(/\n+/).map(s => s.trim()).filter(Boolean).map(s => { const [d, m, a] = s.split('/'); return a && m && d ? `${a}-${m.padStart(2, '0')}-${d.padStart(2, '0')}` : null; }).filter(Boolean); salvar('Cores e feriados salvos'); };
  };
  desenhar();
}

/* =================== regras =================== */
/* =================== custos de produção (Regras e metas) =================== */
// insumos (preço e embalagem), fichas técnicas (massa base, recheio), adicionais de cada sabor e premissas → custo de cada produto
const CUSTOS_SEED = {"insumos": [{"id": "farinha_de_trigo", "nome": "Farinha de trigo", "compra": "1 kg", "preco": 3.86, "conteudo": 1000.0, "unid": "g", "cotacao": "2026-08-09"}, {"id": "sal", "nome": "Sal", "compra": "Pacote 1 kg", "preco": 3.0, "conteudo": 1000.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "propionato_de_calcio", "nome": "Propionato de cálcio", "compra": "1 kg", "preco": 80.0, "conteudo": 1000.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "sorbato_de_potassio", "nome": "Sorbato de potássio", "compra": "1 kg", "preco": 65.21, "conteudo": 1000.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "agua", "nome": "Água", "compra": "5 l", "preco": 5.49, "conteudo": 5000.0, "unid": "ml", "cotacao": "2026-08-04"}, {"id": "ovo_em_po", "nome": "Ovo em pó", "compra": "720 g", "preco": 36.5, "conteudo": 720.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "sorbitol", "nome": "Sorbitol", "compra": "25kg", "preco": 356.0, "conteudo": 25000.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "acucar", "nome": "Açúcar", "compra": "1 kg", "preco": 3.29, "conteudo": 1000.0, "unid": "g", "cotacao": "2026-09-06"}, {"id": "oleo", "nome": "Óleo", "compra": "900 ml", "preco": 7.19, "conteudo": 900.0, "unid": "ml", "cotacao": "2026-08-04"}, {"id": "cacau", "nome": "Cacau", "compra": "1 kg", "preco": 58.27, "conteudo": 1000.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "cobertura", "nome": "Cobertura", "compra": "20kg", "preco": 395.5, "conteudo": 20000.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "mm_s", "nome": "MM's", "compra": "820g", "preco": 80.0, "conteudo": 820.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "stikadinho", "nome": "Stikadinho", "compra": "32 Um", "preco": 31.94, "conteudo": 32.0, "unid": "un", "cotacao": "2026-08-04"}, {"id": "creme_culinario", "nome": "Creme culinário", "compra": "200 ml", "preco": 1.69, "conteudo": 200.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "benzoato_de_sodio", "nome": "Benzoato de sódio", "compra": "1kg", "preco": 28.33, "conteudo": 1000.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "leite_em_po", "nome": "Leite em pó", "compra": "400g", "preco": 13.16, "conteudo": 400.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "acucar_invertido", "nome": "Açúcar invertido", "compra": "1kg", "preco": 15.0, "conteudo": 1000.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "leite_condensado", "nome": "Leite condensado", "compra": "5 kg", "preco": 59.99, "conteudo": 5000.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "xarope_de_glucose", "nome": "Xarope de glucose", "compra": "1 kg", "preco": 15.0, "conteudo": 1000.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "acido_citrico", "nome": "Ácido cítrico", "compra": "1kg", "preco": 27.21, "conteudo": 1000.0, "unid": "g", "cotacao": "2026-08-04"}, {"id": "acido_sorbico", "nome": "Ácido sórbico", "compra": "1 kg", "preco": 54.19, "conteudo": 1000.0, "unid": "g", "cotacao": "2026-08-04"}], "receitas": [{"id": "massa", "nome": "Massa base do brownie", "rend": 30, "urend": "un", "itens": [{"ref": "ins:farinha_de_trigo", "qtd": 383.4, "nome": "Farinha de trigo"}, {"ref": "ins:sal", "qtd": 7.71, "nome": "Sal"}, {"ref": "ins:propionato_de_calcio", "qtd": 1.2, "nome": "Propionato de cálcio"}, {"ref": "ins:sorbato_de_potassio", "qtd": 14.61, "nome": "Sorbato de potássio"}, {"ref": "ins:agua", "qtd": 26.2, "nome": "Água para sorbato"}, {"ref": "ins:ovo_em_po", "qtd": 103.5, "nome": "Ovo em pó"}, {"ref": "ins:agua", "qtd": 310.6, "nome": "Água para ovo em pó"}, {"ref": "ins:sorbitol", "qtd": 61.29, "nome": "Sorbitol"}, {"ref": "ins:acucar", "qtd": 920.19, "nome": "Açúcar"}, {"ref": "ins:oleo", "qtd": 287.61, "nome": "Óleo"}, {"ref": "ins:cacau", "qtd": 92.01, "nome": "Cacau"}, {"ref": "ins:cobertura", "qtd": 191.7, "nome": "Cobertura"}]}, {"id": "recheio", "nome": "Recheio (beijinho)", "rend": 3100, "urend": "g", "itens": [{"ref": "ins:creme_culinario", "qtd": 574.848, "nome": "Creme culinário"}, {"ref": "ins:benzoato_de_sodio", "qtd": 3.744, "nome": "Benzoato de sódio"}, {"ref": "ins:leite_em_po", "qtd": 459.648, "nome": "Leite em pó"}, {"ref": "ins:sorbitol", "qtd": 63.072, "nome": "Sorbitol"}, {"ref": "ins:acucar_invertido", "qtd": 43.2, "nome": "Açúcar invertido"}, {"ref": "ins:leite_condensado", "qtd": 2298.816, "nome": "Leite condensado"}, {"ref": "ins:xarope_de_glucose", "qtd": 63.072, "nome": "Xarope de glucose"}, {"ref": "ins:acido_citrico", "qtd": 3.744, "nome": "Ácido cítrico"}, {"ref": "ins:acido_sorbico", "qtd": 3.744, "nome": "Ácido sórbico"}]}], "premissas": {"embalagem": 0.19, "mao_obra": 0.58, "cif_pct": 0}, "sabores": {"B1": {"base": "rec:massa", "add": []}, "B2": {"base": "rec:massa", "add": [{"ref": "ins:mm_s", "qtd": 6}]}, "B3": {"base": "rec:massa", "add": [{"ref": "rec:recheio", "qtd": 20}]}, "B4": {"base": "rec:massa", "add": [{"ref": "ins:stikadinho", "qtd": 0.7333}]}}};
// ajuste único: a receita do recheio de beijinho rende 3,10 kg (antes estava 1.500 g)
function migrarCustos() { const cp = S.base.regras.custos_producao, r = cp?.receitas?.find(x => x.id === 'recheio'); if (r && (+r.rend === 1500 || +r.rend < 100)) { r.rend = 3100; r.urend = 'g'; db.salvarRegra('custos_producao', cp).catch(() => { }); } }
const custosCfg = () => { migrarCustos(); return JSON.parse(JSON.stringify(S.base.regras.custos_producao || CUSTOS_SEED)); };
const insDe = (c, id) => c.insumos.find(i => i.id === id), recDe = (c, id) => c.receitas.find(r => r.id === id);
const custoUnIns = i => i && +i.conteudo ? +i.preco / +i.conteudo : 0;
const custoReceita = (c, id) => { const r = recDe(c, id); return r ? r.itens.reduce((a, it) => a + custoRef(c, it.ref, +it.qtd || 0), 0) : 0; };
function custoRef(c, ref, qtd) { const [t, id] = String(ref).split(':'); if (t === 'ins') return custoUnIns(insDe(c, id)) * qtd; const r = recDe(c, id); return r && +r.rend ? custoReceita(c, id) / +r.rend * qtd : 0; }
const nomeRef = (c, ref) => { const [t, id] = String(ref).split(':'); return t === 'ins' ? insDe(c, id)?.nome || id : recDe(c, id)?.nome || id; };
const unidRef = (c, ref) => { const [t, id] = String(ref).split(':'); return t === 'ins' ? insDe(c, id)?.unid || '' : recDe(c, id)?.urend || ''; };
// custo de produção de um produto (só os que vocês produzem; os de revenda usam o custo de compra do cadastro)
function custoProducao(c, p) {
  const sb = c.sabores[p.bling_codigo]; if (!sb) return null;
  const ingr = custoRef(c, sb.base, 1) + sb.add.reduce((a, x) => a + custoRef(c, x.ref, +x.qtd || 0), 0), pr = c.premissas;
  const sub = ingr + (+pr.embalagem || 0) + (+pr.mao_obra || 0), cif = sub * (+pr.cif_pct || 0) / 100;
  return { ingr, emb: +pr.embalagem || 0, mo: +pr.mao_obra || 0, cif, total: sub + cif };
}
// variação do custo por unidade do insumo contra a compra anterior (histórico guardado a cada mudança de preço)
function varIns(i) { const h = (i.hist || []).filter(x => +x.preco > 0 && +x.conteudo > 0).slice(-1)[0]; if (!h) return '<small style="color:var(--mute)">—</small>';
  const ant = +h.preco / +h.conteudo, at = custoUnIns(i); if (!ant) return '—'; const v = at / ant - 1;
  return `<b style="color:${v > 0.005 ? 'var(--t-bad)' : v < -0.005 ? 'var(--t-ok)' : 'inherit'}" title="Antes: R$ ${(+h.preco).toFixed(2).replace('.', ',')} por ${esc(String(h.conteudo))} ${esc(i.unid)}${h.data ? ' em ' + dstr(h.data + 'T12:00') : ''}">${v > 0 ? '▲ +' : v < 0 ? '▼ ' : ''}${(v * 100).toFixed(1).replace('.', ',')}%</b>`; }
// quanto de cada insumo vai em 1 unidade de um produto (abre as receitas: massa, recheio…)
function usoInsumos(c, ref, qtd, acc = {}) { const [t, id] = String(ref).split(':'); if (t === 'ins') { acc[id] = (acc[id] || 0) + qtd; return acc; }
  const r = recDe(c, id); if (!r || !+r.rend) return acc; r.itens.forEach(it => usoInsumos(c, it.ref, (+it.qtd || 0) * qtd / +r.rend, acc)); return acc; }
// curva ABC: gasto por mês com cada insumo = vendas dos últimos 30 dias de cada sabor × quanto do insumo vai em cada unidade × custo por unidade
function abcInsumosHtml(c) {
  if (!PV.dados) { db.painelDados().then(raw => { PV.dados = prepararPainel(raw); PV.t = Date.now(); const el = document.getElementById('cuABC'); if (el) el.innerHTML = abcInsumosHtml(custosCfg()); }).catch(() => { }); return '<p class="psub">Calculando a curva ABC com as vendas dos últimos 30 dias…</p>'; }
  const ini = new Date(Date.now() - 30 * DIA), un = {}; PV.dados.pedidos.filter(o => o.data >= ini).forEach(o => (o.itens || []).forEach(i => { if (c.sabores[i.cod]) un[i.cod] = (un[i.cod] || 0) + i.q; }));
  const gasto = {}, qtd = {}; Object.entries(un).forEach(([cod, q]) => { const sb = c.sabores[cod]; const acc = usoInsumos(c, sb.base, 1); sb.add.forEach(x => usoInsumos(c, x.ref, +x.qtd || 0, acc));
    Object.entries(acc).forEach(([id, uso]) => { const ins = insDe(c, id); if (!ins) return; qtd[id] = (qtd[id] || 0) + uso * q; gasto[id] = (gasto[id] || 0) + uso * q * custoUnIns(ins); }); });
  const tot = Object.values(gasto).reduce((a, b) => a + b, 0), totUn = Object.values(un).reduce((a, b) => a + b, 0); if (!tot) return '<p class="psub">Sem vendas de produtos com ficha técnica nos últimos 30 dias.</p>';
  let acum = 0; const ls = Object.entries(gasto).sort((a, b) => b[1] - a[1]).map(([id, g]) => { const ant = acum; acum += g / tot; return { ins: insDe(c, id), g, q: qtd[id], p: g / tot, acum, cl: ant < 0.8 ? 'A' : ant < 0.95 ? 'B' : 'C' }; });
  const corCl = { A: 'var(--t-bad)', B: 'var(--car-d)', C: 'var(--t-ok)' }, fq = (v, u) => u === 'g' && v >= 1000 ? (v / 1000).toFixed(1).replace('.', ',') + ' kg' : u === 'ml' && v >= 1000 ? (v / 1000).toFixed(1).replace('.', ',') + ' L' : Math.round(v) + ' ' + u;
  const n = k => ls.filter(x => x.cl === k).length;
  return `<h4 style="margin:0 0 4px">Curva ABC dos insumos</h4><p class="psub">Gasto por mês com cada insumo, pelas vendas dos últimos 30 dias (${fmt(totUn)} unidades vendidas). <b>A</b> = ${n('A')} insumos que somam 80% do gasto: é onde negociar preço vale mais. <b>B</b> = ${n('B')} até 95%, <b>C</b> = ${n('C')} o resto.</p>
   <div style="overflow-x:auto"><table class="dped"><tr><th>Classe</th><th>Insumo</th><th style="text-align:right">Consumo/mês</th><th style="text-align:right">Gasto/mês</th><th style="text-align:right">% do gasto</th><th style="text-align:right">Acumulado</th><th>Var. vs compra anterior</th></tr>
   ${ls.map(x => `<tr><td><span class="badge" style="background:${corCl[x.cl]};color:#fff">${x.cl}</span></td><td>${esc(x.ins.nome)}</td><td style="text-align:right">${fq(x.q, x.ins.unid)}</td><td style="text-align:right"><b>${brl(x.g)}</b></td><td style="text-align:right">${(x.p * 100).toFixed(1).replace('.', ',')}%</td><td style="text-align:right">${(x.acum * 100).toFixed(0)}%</td><td>${varIns(x.ins)}</td></tr>`).join('')}
   <tr style="font-weight:700"><td></td><td>Total</td><td></td><td style="text-align:right">${brl(tot)}</td><td style="text-align:right">100%</td><td></td><td></td></tr></table></div>
   <small style="color:var(--mute)">A variação aparece quando você muda o preço de um insumo: o app guarda o preço anterior e compara o custo por unidade.</small>`;
}
function painelCustos() {
  const el = document.getElementById('custosPanel'); if (!el) return;
  const c = custosCfg(), R2 = v => brl(v), R4 = v => 'R$ ' + (+v).toFixed(4).replace('.', ',');
  let tmr; const salvar = (msg) => { clearTimeout(tmr); tmr = setTimeout(async () => { try { await db.salvarRegra('custos_producao', c); S.base.regras.custos_producao = JSON.parse(JSON.stringify(c)); sincCustos(); PV.dados = null; if (msg) toast(msg); pintar(); } catch (e) { erro(e); } }, 400); };
  const pintar = () => {
    const prods = S.base.produtos, refsOpc = [...c.insumos.map(i => ['ins:' + i.id, i.nome]), ...c.receitas.map(r => ['rec:' + r.id, '🧾 ' + r.nome])];
    el.innerHTML = `<h3>Custos de produção</h3><p class="psub">Atualize o preço dos insumos quando mudar: o custo de cada brownie e a margem recalculam sozinhos. Os produtos de revenda (Baccaro) usam o custo de compra.</p>
     <h4 style="margin:12px 0 6px">Premissas por unidade</h4><div class="row" style="gap:12px;flex-wrap:wrap">
      <label>Embalagem e rótulo (R$/un)<br><input type="number" step="0.01" class="cuP" data-k="embalagem" value="${c.premissas.embalagem}" style="width:100px"></label>
      <label>Mão de obra direta (R$/un)<br><input type="number" step="0.01" class="cuP" data-k="mao_obra" value="${c.premissas.mao_obra}" style="width:100px"></label>
      <label>Custos indiretos de fabricação (% sobre o subtotal)<br><input type="number" step="0.5" class="cuP" data-k="cif_pct" value="${c.premissas.cif_pct}" style="width:100px"></label></div>
     <h4 style="margin:16px 0 6px">Insumos</h4><div style="overflow-x:auto"><table class="dped"><tr><th>Insumo</th><th>Embalagem de compra</th><th>Preço pago</th><th>Conteúdo</th><th>Unid.</th><th>Custo por unid.</th><th>Cotação</th><th title="Variação do custo por unidade em relação à compra anterior">Var. vs compra anterior</th><th></th></tr>
      ${c.insumos.map((i, k) => `<tr><td><input class="cuI" data-i="${k}" data-k="nome" value="${esc(i.nome)}" style="width:150px"></td><td><input class="cuI" data-i="${k}" data-k="compra" value="${esc(i.compra || '')}" style="width:90px"></td>
        <td><input type="number" step="0.01" class="cuI" data-i="${k}" data-k="preco" value="${i.preco}" style="width:84px"></td><td><input type="number" step="1" class="cuI" data-i="${k}" data-k="conteudo" value="${i.conteudo}" style="width:80px"></td>
        <td><select class="cuI" data-i="${k}" data-k="unid">${['g', 'ml', 'un'].map(u => `<option ${u === i.unid ? 'selected' : ''}>${u}</option>`).join('')}</select></td><td>${R4(custoUnIns(i))}/${esc(i.unid)}</td><td><small>${i.cotacao ? dstr(i.cotacao + 'T12:00') : '—'}</small></td><td>${varIns(i)}</td><td><button class="mini" data-delins="${k}" title="Tirar insumo">✕</button></td></tr>`).join('')}</table></div>
     <button class="mini" id="cuAddIns" style="margin-top:6px">+ insumo</button>
     <div id="cuABC" style="margin-top:16px">${abcInsumosHtml(c)}</div>
     ${c.receitas.map((r, k) => `<details style="margin-top:14px"><summary><b>Ficha técnica · ${esc(r.nome)}</b> · rende <input type="number" class="cuR" data-r="${k}" value="${r.rend}" style="width:70px" onclick="event.stopPropagation()"> ${esc(r.urend)} · custo ${R2(custoReceita(c, r.id))} (${R4(custoReceita(c, r.id) / (+r.rend || 1))}/${esc(r.urend)})</summary>
       <table class="dped" style="margin-top:6px"><tr><th>Ingrediente</th><th>Insumo</th><th>Quantidade</th><th>Custo</th><th></th></tr>${r.itens.map((it, j) => `<tr><td><input class="cuRi" data-r="${k}" data-j="${j}" data-k="nome" value="${esc(it.nome || '')}" style="width:150px"></td>
        <td><select class="cuRi" data-r="${k}" data-j="${j}" data-k="ref">${c.insumos.map(i => `<option value="ins:${i.id}" ${'ins:' + i.id === it.ref ? 'selected' : ''}>${esc(i.nome)}</option>`).join('')}</select></td>
        <td><input type="number" step="0.01" class="cuRi" data-r="${k}" data-j="${j}" data-k="qtd" value="${it.qtd}" style="width:84px"> ${esc(unidRef(c, it.ref))}</td><td>${R2(custoRef(c, it.ref, +it.qtd || 0))}</td><td><button class="mini" data-delri="${k}:${j}">✕</button></td></tr>`).join('')}</table>
       <button class="mini" data-addri="${k}" style="margin-top:6px">+ ingrediente</button></details>`).join('')}
     <h4 style="margin:16px 0 6px">Adicional de cada sabor (por unidade, além da base)</h4><table class="dped"><tr><th>Sabor</th><th>Base</th><th>Adicional</th><th>Quantidade por unidade</th><th></th></tr>
      ${prods.filter(p => c.sabores[p.bling_codigo]).map(p => { const sb = c.sabores[p.bling_codigo]; return `<tr><td><b>${esc(nomeProd(p))}</b></td><td>${esc(nomeRef(c, sb.base))}</td><td colspan="3">${sb.add.map((x, j) => `<div class="row" style="gap:6px;margin:2px 0"><select class="cuS" data-c="${p.bling_codigo}" data-j="${j}" data-k="ref">${refsOpc.map(([v, n]) => `<option value="${v}" ${v === x.ref ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select><input type="number" step="0.01" class="cuS" data-c="${p.bling_codigo}" data-j="${j}" data-k="qtd" value="${x.qtd}" style="width:80px"> ${esc(unidRef(c, x.ref))}<button class="mini" data-dels="${p.bling_codigo}:${j}">✕</button></div>`).join('') || '<small style="color:var(--mute)">sem adicional</small>'} <button class="mini" data-adds="${p.bling_codigo}">+ adicional</button></td></tr>`; }).join('')}</table>
     <h4 style="margin:16px 0 6px">Custo e margem por produto</h4><div style="overflow-x:auto"><table class="dped"><tr><th>Produto</th><th>Ingredientes</th><th>Embalagem</th><th>Mão de obra</th><th>CIF</th><th>Custo</th><th>Preço</th><th>Margem</th></tr>
      ${prods.map(p => { const k = custoProducao(c, p), cu = k ? k.total : +p.custo || 0, mg = +p.preco ? (+p.preco - cu) / +p.preco : null; return `<tr><td>${esc(nomeProd(p))}${k ? '' : ' <small style="color:var(--mute)">revenda</small>'}</td>
        ${k ? `<td>${R2(k.ingr)}</td><td>${R2(k.emb)}</td><td>${R2(k.mo)}</td><td>${R2(k.cif)}</td><td><b>${R2(k.total)}</b></td>` : `<td colspan="4"><small style="color:var(--mute)">custo de compra →</small></td><td><input type="number" step="0.01" class="cuRev" data-p="${p.id}" value="${(+p.custo || 0).toFixed(2)}" style="width:80px"></td>`}
        <td><input type="number" step="0.05" min="0" class="cuPreco" data-p="${p.id}" value="${(+p.preco || 0).toFixed(2)}" style="width:80px" title="Preço de tabela: vale para todos os clientes sem preço próprio"></td><td><b style="color:${mg == null ? 'inherit' : mg >= 0.45 ? 'var(--t-ok)' : mg >= 0.3 ? 'var(--car-d)' : 'var(--t-bad)'}">${mg == null ? '—' : Math.round(mg * 100) + '%'}</b></td></tr>`; }).join('')}</table></div>
     <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn pri" id="cuAplicar">Enviar estes custos para o Bling</button></div>
     <small style="color:var(--mute)">A coluna Custo é a base do Painel e do Financeiro (margem, perdas, CAC). Muda sozinha quando você altera insumos, fichas ou premissas.</small>`;
    el.querySelectorAll('.cuP').forEach(i => i.onchange = () => { c.premissas[i.dataset.k] = +i.value || 0; salvar(); });
    el.querySelectorAll('.cuI').forEach(i => i.onchange = () => { const x = c.insumos[+i.dataset.i]; const v = ['preco', 'conteudo'].includes(i.dataset.k) ? +i.value || 0 : i.value; if (i.dataset.k === 'preco' && v !== x.preco) { x.hist = [...(x.hist || []), { preco: x.preco, conteudo: x.conteudo, data: x.cotacao || null }].slice(-12); x.cotacao = hojeISO(); } x[i.dataset.k] = v; salvar(); });
    el.querySelectorAll('[data-delins]').forEach(b => b.onclick = () => { const x = c.insumos[+b.dataset.delins]; const usa = c.receitas.some(r => r.itens.some(it => it.ref === 'ins:' + x.id)) || Object.values(c.sabores).some(s => s.add.some(a => a.ref === 'ins:' + x.id)); if (usa) return toast(x.nome + ' está numa ficha técnica: tire de lá primeiro'); c.insumos.splice(+b.dataset.delins, 1); salvar('Insumo removido'); });
    el.querySelector('#cuAddIns').onclick = () => { const nome = prompt('Nome do insumo'); if (!nome) return; let id = nome.normalize('NFKD').replace(/[^\w]+/g, '_').toLowerCase(); while (insDe(c, id)) id += '_'; c.insumos.push({ id, nome, compra: '', preco: 0, conteudo: 1000, unid: 'g', cotacao: hojeISO() }); salvar(); };
    el.querySelectorAll('.cuR').forEach(i => i.onchange = () => { c.receitas[+i.dataset.r].rend = +i.value || 1; salvar(); });
    el.querySelectorAll('.cuRi').forEach(i => i.onchange = () => { const it = c.receitas[+i.dataset.r].itens[+i.dataset.j]; it[i.dataset.k] = i.dataset.k === 'qtd' ? +i.value || 0 : i.value; salvar(); });
    el.querySelectorAll('[data-delri]').forEach(b => b.onclick = () => { const [r, j] = b.dataset.delri.split(':').map(Number); c.receitas[r].itens.splice(j, 1); salvar(); });
    el.querySelectorAll('[data-addri]').forEach(b => b.onclick = () => { c.receitas[+b.dataset.addri].itens.push({ ref: 'ins:' + c.insumos[0].id, qtd: 0, nome: '' }); salvar(); });
    el.querySelectorAll('.cuS').forEach(i => i.onchange = () => { const x = c.sabores[i.dataset.c].add[+i.dataset.j]; x[i.dataset.k] = i.dataset.k === 'qtd' ? +i.value || 0 : i.value; salvar(); });
    el.querySelectorAll('[data-dels]').forEach(b => b.onclick = () => { const [cod, j] = b.dataset.dels.split(':'); c.sabores[cod].add.splice(+j, 1); salvar(); });
    el.querySelectorAll('[data-adds]').forEach(b => b.onclick = () => { c.sabores[b.dataset.adds].add.push({ ref: 'ins:' + c.insumos[0].id, qtd: 0 }); salvar(); });
    el.querySelectorAll('.cuRev').forEach(i => i.onchange = async () => { try { await db.atualizarProduto(+i.dataset.p, { custo: +i.value || 0 }); S.base.produtos.find(p => p.id === +i.dataset.p).custo = +i.value || 0; toast('Custo de compra salvo'); pintar(); } catch (e) { erro(e); } });
    el.querySelectorAll('.cuPreco').forEach(i => i.onchange = () => mudarPrecoTabela(S.base.produtos.find(p => p.id === +i.dataset.p), Math.round(+i.value * 100) / 100, pintar));
    el.querySelector('#cuAplicar').onclick = async () => { const b = el.querySelector('#cuAplicar'), ls = S.base.produtos.map(p => [p, custoProducao(c, p)]).filter(([, k]) => k); b.disabled = true; b.textContent = 'Atualizando…';
      try { for (const [p, k] of ls) { const v = Math.round(k.total * 100) / 100; await db.atualizarProduto(p.id, { custo: v }); p.custo = v; }
        const noBling = ls.filter(([p]) => p.bling_produto_id).map(([p]) => ({ id: p.bling_produto_id, custo: p.custo }));
        let msg = `Custo atualizado em ${ls.length} produtos no app`;
        if (noBling.length) { try { const r = await db.bling('atualizar_custos', { itens: noBling }), ok = (r.itens || []).filter(x => x.ok).length, falha = (r.itens || []).filter(x => !x.ok);
            msg += ` · Bling: ${ok} de ${noBling.length} atualizados`; if (falha.length) console.warn('custos Bling', falha); if (falha.length) msg += ` (falhou: ${falha.map(x => x.nome || x.id).join(', ')}${falha[0]?.erro ? ' — ' + falha[0].erro.slice(0, 120) : ''})`; }
          catch (e) { msg += ` · Bling não atualizado: ${/ação desconhecida/.test(e.message) ? 'publique a função bling-oauth nova' : e.message}`; } }
        toast(msg); } catch (e) { erro(e); } pintar(); };
  };
  pintar();
}

// custo do produto: o calculado pela ficha técnica (Regras e metas → Custos de produção); revenda, o custo de compra digitado
// novo preço de tabela: clientes sem preço próprio passam a pagar o novo; quem tem preço guardado continua com o dele
async function mudarPrecoTabela(prod, novo, depois) {
  if (!prod || !(novo > 0) || Math.abs(novo - +prod.preco) < 0.001) return depois?.();
  const irmaos = S.base.produtos.filter(x => x.id !== prod.id && x.linha && x.linha === prod.linha && Math.abs(+x.preco - +prod.preco) < 0.001);
  const ps = [prod, ...(irmaos.length && confirm(`Aplicar ${brl(novo)} também aos outros sabores da linha ${prod.linha} (${irmaos.map(x => x.sabor || x.nome).join(', ')})?`) ? irmaos : [])];
  let prop = []; try { prop = await db.precosProprios(); } catch (e) { }
  const comProprio = prop.filter(c => ps.some(x => c.precos[x.id] != null));
  if (!confirm(`Novo preço de tabela: ${brl(+prod.preco)} → ${brl(novo)} (${ps.map(x => nomeProd(x)).join(', ')}).\n\nVale para todos os clientes sem preço próprio.${comProprio.length ? `\n${comProprio.length} cliente${comProprio.length === 1 ? '' : 's'} com preço próprio continua${comProprio.length === 1 ? '' : 'm'} com o dele: ${comProprio.slice(0, 8).map(c => c.nome).join(', ')}${comProprio.length > 8 ? '…' : ''}.` : ''}\n\nTambém atualizo o preço no Bling. Confirmar?`)) return depois?.();
  try {
    for (const x of ps) { await db.atualizarProduto(x.id, { preco: novo }); x.preco = novo; }
    let msg = `Preço de tabela agora é ${brl(novo)}`;
    const nb = ps.filter(x => x.bling_produto_id).map(x => ({ id: x.bling_produto_id, preco: novo }));
    if (nb.length) { try { const r = await db.bling('atualizar_precos', { itens: nb }), ok = (r.itens || []).filter(x => x.ok).length; msg += ` · Bling: ${ok} de ${nb.length}`; if (ok < nb.length) console.warn('preços Bling', r.itens); }
      catch (e) { msg += ` · Bling não atualizado: ${/ação desconhecida/.test(e.message) ? 'publique a função bling-oauth nova' : e.message}`; } }
    PV.dados = null; toast(msg);
  } catch (e) { erro(e); }
  depois?.();
}
function custoAtual(p) { const k = p && S.base?.regras?.custos_producao ? custoProducao(custosCfg(), p) : null; return k ? Math.round(k.total * 100) / 100 : +(p?.custo || 0); }
// mantém o custo gravado no cadastro do app igual ao calculado (usado por relatórios e pelo Bling)
function sincCustos() { (S.base?.produtos || []).forEach(p => { const v = custoAtual(p); if (Math.abs(v - (+p.custo || 0)) > 0.004) { p.custo = v; db.atualizarProduto(p.id, { custo: v }).catch(() => { }); } }); }
// conta financeira do Bling onde cai cada forma quando o pedido é marcado como Pago
async function painelPortadores() {
  const el = document.getElementById('portPanel'); if (!el) return;
  el.innerHTML = '<h3>Recebimentos no Bling</h3><small style="color:var(--mute)">lendo as contas financeiras do Bling…</small>';
  let cs = []; try { cs = (await db.bling('fin_listar', { caminho: '/contas-contabeis', paginas: 2 })).data || []; } catch (e) { el.innerHTML = `<h3>Recebimentos no Bling</h3><small style="color:var(--t-bad)">Não consegui ler as contas financeiras: ${esc(e.message)}</small>`; return; }
  const P = S.base.regras.fin_portadores || {}, bc = cs.find(c => /bling conta/i.test(c.descricao))?.id;
  const padrao = { Pix: bc || '' }, val = f => P[f] !== undefined ? String(P[f] || '') : String(padrao[f] || '');
  el.innerHTML = `<h3>Recebimentos no Bling</h3><p class="psub">Quando a venda é marcada como <b>Pago</b>, o app lança a conta a receber do pedido e dá baixa nesta conta financeira. Boleto não é baixado: fica em aberto até o cliente pagar.</p>
   <table class="ftab" style="max-width:560px"><tr><th>Forma</th><th>Cai na conta</th></tr>${FORMAS.filter(f => f !== 'Boleto').map(f => `<tr><td>${f}</td><td><select class="ptC" data-f="${f}"><option value="">Sem conta (padrão do Bling)</option>${cs.map(c => `<option value="${c.id}" ${val(f) === String(c.id) ? 'selected' : ''}>${esc(c.descricao)}</option>`).join('')}</select></td></tr>`).join('')}</table>`;
  el.querySelectorAll('.ptC').forEach(i => i.onchange = async () => { const v = { ...Object.fromEntries(FORMAS.filter(f => f !== 'Boleto').map(f => [f, val(f)])), [i.dataset.f]: i.value };
    try { await db.salvarRegra('fin_portadores', v); S.base.regras.fin_portadores = v; toast('Salvo'); } catch (e) { erro(e); } });
  if (S.base.regras.fin_portadores === undefined && bc) { const v = Object.fromEntries(FORMAS.filter(f => f !== 'Boleto').map(f => [f, val(f)])); db.salvarRegra('fin_portadores', v).then(() => S.base.regras.fin_portadores = v).catch(() => { }); }
}
function painelExpositores() {
  const el = document.getElementById('expPanel'); if (!el) return;
  const hist = S.base.regras.expositores_hist || {}, usa = {}; S.pdvs.forEach(p => { if (p.expositor_id) usa[p.expositor_id] = (usa[p.expositor_id] || 0) + 1; });
  el.innerHTML = `<h3>Expositores</h3><p class="psub">Custo de cada tipo de expositor. Entra no CAC do Painel financeiro pelo expositor que cada cliente novo recebeu.</p>
   <table class="ftab" style="max-width:640px"><tr><th>Nome</th><th>Capacidade</th><th>Custo</th><th>Clientes com ele</th></tr>
   ${S.base.expositores.map(e => `<tr><td><input class="exC" data-id="${e.id}" data-k="nome" value="${esc(e.nome)}" style="width:150px"></td><td><span class="row" style="gap:4px;justify-content:flex-end"><input type="number" min="1" class="exC" data-id="${e.id}" data-k="capacidade" value="${e.capacidade}" style="width:70px"> un</span></td><td><span class="row" style="gap:4px;justify-content:flex-end">R$ <input type="number" step="0.01" min="0" class="exC" data-id="${e.id}" data-k="custo" value="${e.custo ?? ''}" style="width:90px"></span></td><td>${usa[e.id] || 0}</td></tr>`).join('')}</table>
   <button class="btn" id="exNovo" style="margin-top:10px">+ Novo tipo de expositor</button>`;
  el.querySelectorAll('.exC').forEach(i => i.onchange = async () => { const k = i.dataset.k, v = k === 'nome' ? i.value.trim() : +i.value; if (k !== 'custo' && !v) return erro(new Error('Preencha o nome e a capacidade'));
    try { const n = await db.salvarExpositor(+i.dataset.id, { [k]: v }); Object.assign(S.base.expositores.find(x => x.id === n.id), n); toast('Expositor salvo'); } catch (e) { erro(e); } });
  $('#exNovo').onclick = async () => { const cap = parseInt(prompt('Capacidade do novo expositor (unidades)?'), 10); if (!(cap > 0)) return; const custo = parseFloat(String(prompt('Custo (R$)?') || '').replace(',', '.'));
    try { const n = await db.criarExpositor({ nome: `${cap} unidades`, capacidade: cap, custo: isFinite(custo) ? custo : null }); S.base.expositores.push(n); S.base.expositores.sort((a, b) => a.capacidade - b.capacidade); toast('Expositor criado'); painelExpositores(); } catch (e) { erro(e); } };
}
// frete por nossa conta → conta a pagar da transportadora (o Bling lança quando o pedido vai para o Bling)
async function painelFrete() {
  const el = document.getElementById('fretePanel'); if (!el) return; el.innerHTML = '<h3>Frete por nossa conta</h3><small style="color:var(--mute)">carregando…</small>';
  try { await finCadastros(); } catch (e) { }
  const cfg = S.base.regras.frete_cfg || {}, mapa = S.base.regras.frete_contas || {};
  let peds = []; try { peds = await db.pedidosFreteNosso('2026-11-01'); } catch (e) { }
  const falta = peds.filter(o => o.bling_id && !mapa[o.id]);
  el.innerHTML = `<h3>Frete por nossa conta</h3><p style="color:var(--soft);margin-top:0">Quando a entrega terceirizada é por nossa conta, o app cria no Bling uma <b>conta a pagar</b> para a transportadora, com o valor do frete (e atualiza se o pedido for editado).</p>
   <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end"><div style="flex:1;min-width:240px"><label>Transportadora (cadastro no Bling)</label><div class="mbusca"><input id="frQ" value="${esc(cfg.contato_nome || '')}" placeholder="Digite o nome e escolha" autocomplete="off"><div class="sugs" id="frS"></div></div><input type="hidden" id="frId" value="${esc(cfg.contato_id || '')}"></div>
    <div style="flex:1;min-width:200px"><label>Categoria</label><select id="frCat">${opcoes(catsDo('pagar', cfg.categoria_id), cfg.categoria_id || (catsDo('pagar').find(c => /frete|transport|log[ií]st/i.test(c.descricao || ''))?.id || ''), '— sem categoria —')}</select></div>
    <div><label>Vence quantos dias depois do pedido</label><input type="number" min="0" id="frDias" value="${cfg.dias ?? 0}" style="width:90px"></div>
    <div style="flex:1;min-width:180px"><label>Conta financeira <small>(opcional)</small></label><select id="frPort">${opcoes(FIN.contas || [], cfg.portador_id || '', '— nenhuma —')}</select></div><button class="btn pri" id="frSalvar">Salvar</button></div>
   ${falta.length ? `<p style="margin:14px 0 6px"><b>${falta.length} pedido${falta.length > 1 ? 's' : ''} com frete por nossa conta sem conta a pagar:</b></p><table class="dped">${falta.map(o => `<tr><td>Pedido ${esc(String(o.bling_pedido_id || o.numero))}</td><td>${esc(o.pdvs?.nome || '')}</td><td>${dstr(o.criado_em)}</td><td style="text-align:right"><b>${brl(+o.frete)}</b></td></tr>`).join('')}</table>
     <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="btn" id="frLancar" ${cfg.contato_id ? '' : 'disabled title="Escolha e salve a transportadora antes"'}>Lançar essas contas a pagar no Bling</button></div>` : `<p class="psub" style="margin-top:10px">${Object.keys(mapa).length} conta${Object.keys(mapa).length === 1 ? '' : 's'} de frete lançada${Object.keys(mapa).length === 1 ? '' : 's'} pelo app. Nenhum pedido pendente.</p>`}`;
  let tmr; $('#frQ').oninput = () => { clearTimeout(tmr); $('#frId').value = ''; const q = $('#frQ').value.trim(); if (q.length < 2) { $('#frS').style.display = 'none'; return; }
    tmr = setTimeout(async () => { try { const r = await finUm('/contatos?pesquisa=' + encodeURIComponent(q) + '&limite=10'); const ls = Array.isArray(r) ? r : [];
      $('#frS').innerHTML = ls.map(c => `<div data-ci="${c.id}" data-cn="${esc(c.nome)}"><b>${esc(c.nome)}</b>${c.numeroDocumento ? ' <small>' + esc(c.numeroDocumento) + '</small>' : ''}</div>`).join('') || '<div><small>Nada encontrado: cadastre a transportadora no Bling (ou em Estoque → Fornecedores)</small></div>'; $('#frS').style.display = 'block';
      $('#frS').querySelectorAll('[data-ci]').forEach(d => d.onmousedown = () => { $('#frId').value = d.dataset.ci; $('#frQ').value = d.dataset.cn; $('#frS').style.display = 'none'; }); } catch (e) { } }, 400); };
  $('#frSalvar').onclick = async () => { if (!$('#frId').value) return toast('Escolha a transportadora na lista');
    const v = { contato_id: +$('#frId').value, contato_nome: $('#frQ').value.trim(), categoria_id: +$('#frCat').value || null, dias: Math.max(0, +$('#frDias').value || 0), portador_id: +$('#frPort').value || null };
    try { await db.salvarRegra('frete_cfg', v); S.base.regras.frete_cfg = v; toast('Salvo: os próximos fretes por nossa conta viram conta a pagar'); painelFrete(); } catch (e) { erro(e); } };
  if ($('#frLancar')) $('#frLancar').onclick = async () => { $('#frLancar').disabled = true; let ok = 0; const avisos = [];
    for (const o of falta) { try { const r = await db.bling('conta_frete', { pedido_id: o.id }); if (r?.criada || r?.ja) ok++; else if (r?.aviso) avisos.push(r.aviso); } catch (e) { avisos.push(e.message); } }
    const rg = await db.carregarBase().catch(() => null); if (rg) S.base.regras.frete_contas = rg.regras.frete_contas || {};
    toast(`${ok} conta${ok === 1 ? '' : 's'} de frete lançada${ok === 1 ? '' : 's'} no Bling`); if (avisos.length) setTimeout(() => alert(avisos.join('\n')), 300); painelFrete(); };
}
function painelLogistica() {
  const el = document.getElementById('logPanel'); if (!el) return;
  const P = finPrem(), campo = (k, n, step, u) => `<label>${n}<br><span class="row" style="gap:6px"><input type="number" step="${step}" min="0" class="lgP" data-k="${k}" value="${P[k]}" style="width:100px"> <small>${u}</small></span></label>`;
  el.innerHTML = `<h3>Custos de logística e prospecção</h3><p class="psub">Usados no Painel financeiro: custo logístico (km rodados nas rotas) e CAC (visitas de prospecção).</p>
   <div class="row" style="gap:14px;flex-wrap:wrap;align-items:flex-end">${campo('gasolina', 'Preço da gasolina', '0.01', 'R$/litro')}${campo('consumo', 'Consumo do carro', '0.5', 'km/litro')}${campo('desgaste', 'Desgaste e manutenção', '0.01', 'R$/km')}
    <div class="kpi" style="padding:8px 14px"><small>Custo do km</small><b style="font-size:22px">${brl(P.custo_km)}</b><small class="sub">${brl(P.gasolina / (+P.consumo || 1))} combustível + ${brl(+P.desgaste || 0)} desgaste</small></div>
    ${campo('custo_visita', 'Custo por visita de prospecção', '1', 'R$')}</div>
   <small style="color:var(--mute)">Desgaste: pneus, óleo, revisões e depreciação do carro divididos pelos km do ano (referência: R$ 0,30 a R$ 0,60/km).</small>`;
  el.querySelectorAll('.lgP').forEach(i => i.onchange = async () => { const r = finPrem(), v = { gasolina: r.gasolina, consumo: r.consumo, desgaste: r.desgaste, custo_visita: r.custo_visita, [i.dataset.k]: +i.value || 0 }; v.custo_km = v.gasolina / (v.consumo || 1) + v.desgaste;
    try { await db.salvarRegra('fin_premissas', v); S.base.regras.fin_premissas = v; toast('Custo salvo'); painelLogistica(); } catch (e) { erro(e); } });
}

function painelTributos() {
  const el = document.getElementById('tribPanel'); if (!el) return;
  if (!PV.dados) { el.innerHTML = '<h3>Tributos · Simples Nacional</h3><small style="color:var(--mute)">calculando o faturamento dos últimos 12 meses…</small>'; db.painelDados().then(r => { PV.dados = prepararPainel(r); PV.t = Date.now(); painelTributos(); }).catch(e => erro(e)); return; }
  const T = taxasTrib(PV.dados, new Date()), c = T.c, opA = (k, v) => `<select class="trC" data-k="${k}">${Object.entries(SIMPLES).map(([a, x]) => `<option value="${a}" ${v === a ? 'selected' : ''}>${x.n}</option>`).join('')}</select>`;
  const tabela = a => `<table class="ftab" style="margin-top:6px"><tr><th>Faixa · RBT12 até</th><th>Nominal</th><th>Parcela a deduzir</th><th>Efetiva</th></tr>${SIMPLES[a].f.map((f, i) => `<tr style="${T.ap.faixa === i + 1 && a === c.anexo_prod || T.ar.faixa === i + 1 && a === c.anexo_rev ? 'font-weight:700' : ''}"><td>${i + 1}ª · ${brl(f[0])}</td><td>${pctS2(f[1])}</td><td>${brl(f[2])}</td><td>${T.ap.faixa === i + 1 ? pctS2(aliqSimples(a, T.rbt12.v).efetiva) + ' ◀' : ''}</td></tr>`).join('')}</table>`;
  el.innerHTML = `<h3>Tributos · Simples Nacional</h3><p class="psub">O DAS é descontado da margem bruta, da margem por cliente, do LTV e do ponto de equilíbrio no Painel financeiro. Confirme o anexo e a alíquota com o seu contador.</p>
   <div class="row" style="gap:14px;flex-wrap:wrap;align-items:flex-end">
    <label><input type="checkbox" class="trC" data-k="ativo" ${c.ativo !== false ? 'checked' : ''}> Considerar impostos</label>
    <label>Produção própria (brownie, cookie, palha)<br>${opA('anexo_prod', c.anexo_prod)}</label>
    <label>Revenda (produtos sem ficha técnica)<br>${opA('anexo_rev', c.anexo_rev)}</label>
    <label>Receita dos últimos 12 meses (RBT12)<br><span class="row" style="gap:6px"><input type="number" step="100" min="0" class="trC" data-k="rbt12_manual" value="${c.rbt12_manual || ''}" placeholder="${Math.round(rbt12De(PV.dados, new Date()).v)}" style="width:130px"> <small>vazio = calcula pelos pedidos</small></span></label></div>
   <div class="row" style="gap:14px;flex-wrap:wrap;align-items:flex-end;margin-top:12px">
    <div class="kpi" style="padding:8px 14px"><small>Produção · efetiva</small><b style="font-size:22px">${pctS2(T.prod)}</b><small class="sub">anexo ${c.anexo_prod} · faixa ${T.ap.faixa}</small></div>
    <div class="kpi" style="padding:8px 14px"><small>Revenda · efetiva</small><b style="font-size:22px">${pctS2(T.rev)}</b><small class="sub">anexo ${c.anexo_rev} · faixa ${T.ar.faixa}</small></div>
    <div class="kpi" style="padding:8px 14px"><small>RBT12</small><b style="font-size:22px">${brl(T.rbt12.v)}</b><small class="sub">${T.rbt12.manual ? 'informada' : T.rbt12.meses < 12 ? `média de ${T.rbt12.meses} ${T.rbt12.meses === 1 ? 'mês' : 'meses'} × 12 (início de atividade)` : 'pedidos dos últimos 12 meses'}</small></div>
    <label>Alíquota efetiva do DAS · produção (%)<br><input type="number" step="0.01" min="0" class="trC" data-k="efetiva_prod" value="${c.efetiva_prod ?? ''}" placeholder="automática" style="width:110px"></label>
    <label>Alíquota efetiva · revenda (%)<br><input type="number" step="0.01" min="0" class="trC" data-k="efetiva_rev" value="${c.efetiva_rev ?? ''}" placeholder="automática" style="width:110px"></label></div>
   <details style="margin-top:12px"><summary><b>Tabelas do Simples Nacional</b> (faixas, alíquotas e parcela a deduzir)</summary><div class="fcols" style="margin-top:8px"><div><p class="ftit">${SIMPLES.II.n}</p>${tabela('II')}</div><div><p class="ftit">${SIMPLES.I.n}</p>${tabela('I')}</div></div></details>
   <small style="color:var(--mute)">Alíquota efetiva = (RBT12 × nominal − parcela a deduzir) ÷ RBT12. Preencha a alíquota efetiva só se quiser usar a do DAS que o contador calculou. A partir de 2027 a reforma tributária muda o Simples (CBS/IBS): revise com o contador.</small>`;
  el.querySelectorAll('.trC').forEach(i => i.onchange = async () => { const v = tribCfg(), k = i.dataset.k; v[k] = k === 'ativo' ? i.checked : ['anexo_prod', 'anexo_rev'].includes(k) ? i.value : i.value === '' ? null : +i.value;
    try { await db.salvarRegra('tributos', v); S.base.regras.tributos = v; toast('Tributos salvos'); painelTributos(); } catch (e) { erro(e); } });
}
const pctS2 = v => (Math.round(v * 10000) / 100).toFixed(2).replace('.', ',') + '%';

function telaRegras() {
  const r = regraAval(), cp = cadPadrao();
  setTimeout(painelBling, 0); setTimeout(painelCustos, 0); setTimeout(painelLogistica, 0); setTimeout(painelFrete, 0); setTimeout(painelExpositores, 0); setTimeout(painelPortadores, 0); setTimeout(painelTributos, 0);
  $('#main').innerHTML = `<section class="view on"><div class="dash">
  <div class="panel" id="custosPanel"></div>
  <div class="panel" id="expPanel"></div>
  <div class="panel" id="portPanel"></div>
  <div class="panel" id="logPanel"></div>
  <div class="panel" id="fretePanel"></div>
  <div class="panel" id="tribPanel"></div>
  <div class="panel" id="blingPanel"><h3>Integração com o Bling</h3><small style="color:var(--mute)">verificando…</small></div>
  <div class="panel"><h3>Metas do comercial</h3><p style="color:var(--soft);margin-top:0">Aparecem no topo do CRM, com barra de progresso. Os dias de trabalho contam de segunda a sábado.</p>
   <div class="metas">${[['visitas_dia', 'Visitas de prospecção por dia', 'visitas'], ['vendas_dia', 'Vendas (novos clientes) por dia', 'vendas'], ['valor_mes', 'Valor em vendas novas por mês', 'R$'], ['cadastros_semana', 'Novos pontos cadastrados por semana', 'pontos']].map(([k, n, u]) => `<label><span>${n}</span><span class="row" style="gap:6px"><input type="number" min="0" class="rMeta" data-k="${k}" value="${metas()[k]}" style="width:110px"> <small>${u}</small></span></label>`).join('')}</div></div>
  <div class="panel"><h3>Esteira de avaliação</h3><div class="row" style="flex-wrap:wrap;gap:10px">Avaliação de <input type="number" id="rRep" value="${r.reposicoes}" style="width:70px"> reposições. Aprova com sell-out médio de pelo menos <input type="number" id="rMin" value="${r.meta_minima_sellout}" style="width:70px"> un. por reposição.</div></div>
  <div class="panel"><h3>Frequência padrão de reposição por etapa</h3><table><tr><th>Etapa</th><th>Repor a cada</th><th>PDVs</th></tr>${['consignado', 'avaliacao', 'ativo', 'risco', 'revisao'].map(k => `<tr><td><i class="dot" style="background:${etapa(k).c}"></i> ${etapa(k).n}</td><td><input type="number" class="rCad" data-k="${k}" value="${cp[k] || ''}" style="width:70px"> dias</td><td>${S.pdvs.filter(p => p.etapa === k).length}</td></tr>`).join('')}</table></div>
  <div class="panel"><h3>Dia de rota por região</h3><table><tr><th>Região</th><th>Dia</th><th>PDVs com reposição</th></tr>${S.base.regioes.map(g => `<tr><td><b style="color:${g.cor}">${g.codigo}</b> · ${esc(g.nome)}</td><td><select class="rDia" data-c="${g.codigo}"><option value="" ${g.dia_rota == null ? 'selected' : ''}>Sem dia fixo</option>${DIAS.map((d, i) => `<option value="${i}" ${g.dia_rota === i ? 'selected' : ''}>${d}</option>`).join('')}</select></td><td>${S.pdvs.filter(p => p.regiao === g.codigo && ROTA_ETAPAS.includes(p.etapa)).length}</td></tr>`).join('')}</table>
   ${(() => { const sem = S.pdvs.filter(p => repoe(p) && !S.base.regioes.some(g => g.codigo === p.regiao)); return sem.length ? `<h4 style="margin:14px 0 6px">Clientes com reposição sem região (${sem.length})</h4><p style="font-size:13px;color:var(--soft);margin:0 0 6px">Sem região, o cliente não segue o dia de rota: entra só pela urgência.</p><table>${sem.map(p => `<tr><td>${esc(p.nome)} <small style="color:var(--mute)">${esc(p.bairro || p.cidade || '')}</small></td><td><select class="rSemReg" data-p="${p.id}"><option value="">— escolha —</option>${S.base.regioes.map(g => `<option value="${g.codigo}">${g.codigo} · ${esc(g.nome)}</option>`).join('')}</select></td></tr>`).join('')}</table>` : ''; })()}</div>
  <div class="panel"><h3>Rota</h3>${(() => { const c = cfgRota(), n = (k, d) => c[k] != null ? c[k] : d, MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
     return `<label class="chkcomp"><input type="checkbox" class="rtC" data-k="seguir_regiao" ${c.seguir_regiao === false ? '' : 'checked'}> A rota segue o dia da região (fora dele só entra quem zera ou não aguenta até o dia; quem está perto vira encaixe)</label>
     <div class="row" style="gap:14px;flex-wrap:wrap;margin-top:8px">
      <label>Encaixe até <input type="number" step="0.1" min="0" class="rtC" data-k="encaixe_km" value="${n('encaixe_km', 1.5)}" style="width:70px"> km de uma parada</label>
      <label>Folga na carga do carro <input type="number" min="0" class="rtC" data-k="margem_carga" value="${n('margem_carga', 10)}" style="width:60px"> %</label>
      <label>Custo da hora <input type="number" min="0" class="rtC" data-k="custo_hora" value="${n('custo_hora', 30)}" style="width:70px"> R$</label>
      <label>Km por parada <input type="number" step="0.5" min="0" class="rtC" data-k="km_parada" value="${n('km_parada', 5)}" style="width:60px"></label>
      <label>Alerta quando atender custa mais de <input type="number" min="1" class="rtC" data-k="limite_custo" value="${n('limite_custo', 15)}" style="width:60px"> % da compra do mês</label></div>
     <h4 style="margin:14px 0 6px">Temporada · ajuste da venda por mês</h4><p style="font-size:13px;color:var(--soft);margin:0 0 6px">Ex.: +20% em janeiro e fevereiro no litoral, −15% nas férias escolares em pontos perto de escola. Muda a previsão de quando cada cliente zera.</p>
     <div class="row" style="gap:8px;flex-wrap:wrap">${MES.map((m, i) => `<label style="text-align:center">${m}<br><input type="number" class="rtT" data-m="${i + 1}" value="${(c.temporada || {})[i + 1] || ''}" placeholder="0" style="width:58px"> %</label>`).join('')}</div>`; })()}</div></div></section>`;
  const salvarAval = async () => { const v = { reposicoes: +$('#rRep').value || 13, meta_minima_sellout: +$('#rMin').value || 6 }; try { await db.salvarRegra('avaliacao', v); S.base.regras.avaliacao = v; toast('Regra da avaliação salva'); } catch (e) { erro(e); } };
  $('#rRep').onchange = $('#rMin').onchange = salvarAval;
  document.querySelectorAll('.rMeta').forEach(i => i.onchange = async () => { const v = { ...metas(), [i.dataset.k]: +i.value || 0 }; try { await db.salvarRegra('metas', v); S.base.regras.metas = v; toast('Meta salva'); } catch (e) { erro(e); } });
  document.querySelectorAll('.rCad').forEach(i => i.onchange = async () => { const v = { ...cadPadrao(), [i.dataset.k]: +i.value || 7 }; try { await db.salvarRegra('cadencia_padrao', v); S.base.regras.cadencia_padrao = v; await recarregar(); toast('Frequência salva'); } catch (e) { erro(e); } });
  const salvaRt = async patch => { const v = { ...(S.base.regras.rota || {}), ...patch }; try { await db.salvarRegra('rota', v); S.base.regras.rota = v; toast('Rota salva'); } catch (e) { erro(e); } };
  document.querySelectorAll('.rtC').forEach(i => i.onchange = () => salvaRt({ [i.dataset.k]: i.type === 'checkbox' ? i.checked : i.value === '' ? null : +i.value }));
  document.querySelectorAll('.rtT').forEach(i => i.onchange = () => { const t = { ...(cfgRota().temporada || {}) }; if (i.value === '' || +i.value === 0) delete t[i.dataset.m]; else t[i.dataset.m] = +i.value; salvaRt({ temporada: t }); });
  document.querySelectorAll('.rSemReg').forEach(sl => sl.onchange = async () => { if (!sl.value) return; try { await db.atualizarPdv(sl.dataset.p, { regiao: sl.value }); const p = S.pdvs.find(x => x.id === sl.dataset.p); if (p) p.regiao = sl.value; toast('Região salva'); telaRegras(); } catch (e) { erro(e); } });
  document.querySelectorAll('.rDia').forEach(s => s.onchange = async () => { try { const v = s.value === '' ? null : +s.value; await db.salvarRegiao(s.dataset.c, { dia_rota: v }); S.base.regioes.find(g => g.codigo === s.dataset.c).dia_rota = v; S.rotaReg = null; toast('Dia de rota salvo'); } catch (e) { erro(e); } });
}

/* =================== dia de rota (um carro por dia) =================== */
// janela de cada período, em minutos do dia
const JANELAS = { manha: [8 * 60, 12 * 60], tarde: [13 * 60, 18 * 60], noite: [18 * 60, 22 * 60], dia_todo: [8 * 60, 20 * 60] };
const TIPOS_DIA = { reposicao: 'Reposição', prospeccao: 'Prospecção', misto: 'Misto' };
const URG = { ruptura: { n: 'Possível zerado (até 2 dias)', i: '🔴', c: '#d03b3b' }, ideal: { n: 'Janela ideal', i: '🟠', c: '#fab219' }, espera: { n: 'Pode esperar', i: '⚪', c: '#9A8F86' } };

const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
const minDe = s => { const [h, m] = String(s || '08:00').split(':'); return +h * 60 + (+m || 0); };
const hoje = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const km = (a, b) => { const R = 6371, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lng - a.lng) * r; const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
// tempo de carro na cidade: distância em linha reta × 1,35 (ruas), a 25 km/h, mais 3 min para estacionar
// tempos e distâncias reais pelas ruas (OSRM, o mesmo tipo de cálculo do Google Maps); sem internet, cai na estimativa em linha reta
const MZ = { idx: {}, dur: [], dist: [] }, chaveP = p => p.lat.toFixed(5) + ',' + p.lng.toFixed(5);
const mzIJ = (a, b) => { const i = MZ.idx[chaveP(a)], j = MZ.idx[chaveP(b)]; return i != null && j != null && MZ.dur[i]?.[j] != null ? [i, j] : null; };
const viagem = (a, b) => { const ij = mzIJ(a, b); if (ij) return ij[0] === ij[1] ? 0 : MZ.dur[ij[0]][ij[1]] / 60 + 2; return km(a, b) < 0.05 ? 0 : km(a, b) * 1.35 / 25 * 60 + 3; };
const kmRua = (a, b) => { const ij = mzIJ(a, b); return ij && MZ.dist[ij[0]]?.[ij[1]] != null ? MZ.dist[ij[0]][ij[1]] / 1000 : km(a, b) * 1.35; };
async function garantirMatriz(pontos) {
  const uniq = [...new Map(pontos.filter(p => p && p.lat).map(p => [chaveP(p), p])).values()];
  if (uniq.every(p => MZ.idx[chaveP(p)] != null) || uniq.length < 2) return false;
  const todos = [...new Map([...Object.keys(MZ.idx).map(k => { const [lat, lng] = k.split(',').map(Number); return [k, { lat, lng }]; }), ...uniq.map(p => [chaveP(p), p])]).values()];
  const lista = todos.length > 95 ? uniq.slice(0, 95) : todos;
  try { const ctl = new AbortController(); setTimeout(() => ctl.abort(), 12000);
    const r = await (await fetch(`https://router.project-osrm.org/table/v1/driving/${lista.map(p => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';')}?annotations=duration,distance`, { signal: ctl.signal })).json();
    if (r.code !== 'Ok') return false;
    MZ.idx = Object.fromEntries(lista.map((p, i) => [chaveP(p), i])); MZ.dur = r.durations; MZ.dist = r.distances || []; return true;
  } catch { return false; } }
const ehCanoas = p => ['CAN', 'C1', 'C2'].includes(p.regiao) || norm(p.cidade) === 'canoas';
const cfgRota = () => ({ tempo_rep: 20, tempo_prosp: 15, ...(S.base.regras.rota || {}) });
const diaSemana = data => new Date(data + 'T12:00').getDay();
// ---------- rota pelo dia da região (fase 1) e frequência em calendário (fase 2) ----------
const diaRegiaoCod = p => { const r = S.base.regioes.find(g => g.codigo === p?.regiao), d = r?.dia_rota; return d != null && +d >= 1 && +d <= 6 ? +d : null; };
const ateDia = (dow, data) => (dow - diaSemana(data) + 7) % 7;
const DOW_MIN = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
// frequência em semanas pela cadência do cliente ("Repor a cada N dias"): 7 = semanal, 14 = quinzenal, 28 = mensal
const semanasFreq = p => { const c = +p?.cadencia_dias || 0; return c ? Math.max(1, Math.min(4, Math.round(c / 7))) : 0; };
const NOME_FREQ = ['', 'semanal', 'quinzenal', 'a cada 3 semanas', 'mensal'];
// decide se o cliente entra na rota de `data` e por quê: segue o dia da região; quem zera entra em qualquer dia;
// fora do dia da região só entra quem não aguenta até ele (os outros podem entrar como encaixe, se estiverem perto da rota)
function motivoRota(p, pv, data) {
  if (!pv) return { entra: false };
  const reg = cfgRota().seguir_regiao === false ? null : diaRegiaoCod(p);
  if (reg == null) return { entra: pv.urg !== 'espera', motivo: pv.urg === 'ruptura' ? 'zerando' : '' };
  if (pv.urg === 'ruptura') return { entra: true, motivo: 'zerando' };
  const ate = ateDia(reg, data);
  if (ate === 0) { const sem = semanasFreq(p), desde = pv.ultRepo ? (new Date(data + 'T12:00') - new Date(pv.ultRepo)) / DIA : 999;
    if (sem && desde >= sem * 7 - 3) return { entra: true, motivo: `dia da região · ${NOME_FREQ[sem]}` };
    if (pv.dias < 7) return { entra: true, motivo: `dia da região · não aguenta até a próxima ${DOW_MIN[reg]}` };
    return { entra: false, espera: 'aguenta até a próxima ' + DOW_MIN[reg] }; }
  if (pv.dias < ate) return { entra: true, motivo: `não aguenta até ${DOW_MIN[reg]} (dia da região)` };
  return { entra: false, espera: DOW_MIN[reg] + ' (dia da região)', encaixavel: pv.urg !== 'espera' || pv.dias < ate + 7 };
}
// temporada: ajuste da venda por mês (%), em Regras e metas
const fatorTemporada = data => 1 + (+((cfgRota().temporada || {})[+String(data || hoje()).slice(5, 7)]) || 0) / 100;
// semana da rota: quem entra em cada um dos próximos 6 dias úteis (quem já entrou num dia não conta de novo na semana)
function semanaRota() { const out = [], ja = new Set(), d0 = new Date(hoje() + 'T12:00'), encs = S.base.regras.encomendas || {};
  for (let i = 0, n = 0; n < 6 && i < 10; i++) { const dt = isoDe(new Date(+d0 + i * DIA)), dow = diaSemana(dt); if (dow === 0) continue; n++;
    const pv = prever(RT.raw, dt), regs = S.base.regioes.filter(g => +g.dia_rota === dow).map(g => g.codigo);
    const ls = S.pdvs.filter(p => repoe(p) && p.lat && !ja.has(p.id) && !adiadoAte(p, dt) && (encDoDia(encs[p.id], dt) || motivoRota(p, pv[p.id], dt).entra));
    ls.forEach(p => ja.add(p.id));
    out.push({ dt, dow, regs, n: ls.length, un: ls.reduce((a, p) => a + (pv[p.id]?.un || 0), 0), zer: ls.filter(p => pv[p.id]?.urg === 'ruptura').length, fora: ls.filter(p => diaRegiaoCod(p) != null && diaRegiaoCod(p) !== dow).length }); }
  return out; }
// custo de atender (fase 4): custo por parada × visitas por mês ÷ venda do mês
function custoAtender() { const c = cfgRota(), P = finPrem(), hora = +c.custo_hora || 30, kmP = c.km_parada != null ? +c.km_parada : 5, lim = (+c.limite_custo || 15) / 100;
  const parada = (+c.tempo_rep || 20) / 60 * hora + kmP * P.custo_km, d90 = Date.now() - 90 * DIA, venda = {};
  (RT.raw?.pedidos || []).forEach(o => { if (new Date(o.criado_em) >= d90) venda[o.pdv_id] = (venda[o.pdv_id] || 0) + (+o.valor || 0); });
  const ls = S.pdvs.filter(p => repoe(p)).map(p => { const cad = +p.cadencia_efetiva || +p.cadencia_dias || 14, vis = 30 / cad, custo = parada * vis, vm = (venda[p.id] || 0) / 3;
    return { p, cad, vis, custo, vm, r: vm > 0 ? custo / vm : Infinity }; });
  return { parada, lim, ls: ls.filter(x => x.r > lim).sort((a, b) => b.r - a.r) }; }
function proximoDiaJanela(p, data) { const ds = p.janela_dias?.length ? p.janela_dias : [1, 2, 3, 4, 5, 6]; for (let i = 1; i <= 7; i++) { const d = new Date(new Date(data + 'T12:00').getTime() + i * DIA); if (ds.includes(d.getDay())) return `${DIAS_SEM[d.getDay()]} ${dstr(d)}`; } return '—'; }

// previsão de ruptura de cada cliente: contagem (quando tem) ou ritmo de pedidos; cai na cadência se não tiver nada
function prever(raw, data) {
  const porPdv = {}; raw.pedidos.forEach(o => (porPdv[o.pdv_id] = porPdv[o.pdv_id] || []).push(o));
  const pi = {}; raw.pitens.forEach(i => (pi[i.pedido_id] = pi[i.pedido_id] || []).push(i));
  const bi = {}; raw.bitens.forEach(i => (bi[i.pedido_id] = bi[i.pedido_id] || []).push(i));
  const porCod = {}; S.base.produtos.forEach(p => { if (p.bling_codigo) porCod[p.bling_codigo] = p.id; });
  const ult = {}; raw.contagens.forEach(c => { const v = c.visitas; const u = ult[v.pdv_id]; if (!u || v.em > u.em) ult[v.pdv_id] = { id: v.id, em: v.em, por: {} }; });
  raw.contagens.forEach(c => { const u = ult[c.visitas.pdv_id]; if (u && u.id === c.visitas.id) u.por[c.produto_id] = (u.por[c.produto_id] || 0) + c.deixado_agora; });
  const agora = data && data !== hoje() ? new Date(data + 'T08:00').getTime() : Date.now(), out = {};
  S.pdvs.filter(p => repoe(p)).forEach(p => {
    const ps = (porPdv[p.id] || []).slice(-7), r = { fonte: 'cadência', dias: null, vd: null, estoque: null, pedido: {}, un: 0 };
    if (ps.length >= 2) { const span = (new Date(ps[ps.length - 1].criado_em) - new Date(ps[0].criado_em)) / DIA, inter = span / (ps.length - 1);
      const unMed = ps.reduce((a, o) => a + (o.unidades || 0), 0) / ps.length; if (inter > 0) { r.vd = unMed / inter;
        r.dias = inter - (agora - new Date(ps[ps.length - 1].criado_em)) / DIA; r.fonte = 'ritmo de pedidos'; } }
    const sel = (S.sellouts[p.id] || []).slice(-6), u = ult[p.id];
    if (sel.length >= 2) { const d = (new Date(sel[sel.length - 1].em) - new Date(sel[0].em)) / DIA; if (d > 0) r.vd = sel.slice(1).reduce((a, s) => a + s.sellout, 0) / d; }
    if (u && r.vd) { // contagem + o que foi vendido depois dela sem contar o expositor (reposição por fora, pedido pelo WhatsApp)
      let est = Object.values(u.por).reduce((a, b) => a + b, 0), t0 = new Date(u.em).getTime();
      ps.filter(o => new Date(o.criado_em).getTime() > t0 + 6e5).forEach(o => { const t = new Date(o.criado_em).getTime(), q = (pi[o.id] || []).reduce((a, i) => a + (+i.quantidade || 0), 0) || +o.unidades || 0;
        est = Math.max(0, est - r.vd * (t - t0) / DIA) + q; t0 = t; });
      r.estoque = Math.max(0, est - r.vd * (agora - t0) / DIA); r.dias = r.estoque / r.vd; r.fonte = 'contagem'; }
    if (r.dias === null && ps.length === 1) { const inter = p.cadencia_efetiva || 14; r.vd = (ps[0].unidades || 0) / inter; r.dias = inter - (agora - new Date(ps[0].criado_em)) / DIA; r.fonte = 'cadência'; }
    if (r.dias === null && p.proxima_reposicao) r.dias = (new Date(p.proxima_reposicao) - agora) / DIA;
    if (r.dias === null) { r.dias = 99; r.fonte = 'sem histórico'; }
    // temporada (férias, verão): ajusta o ritmo de venda do mês
    const ft = fatorTemporada(data); if (ft !== 1 && r.fonte !== 'sem histórico') { if (r.estoque != null && r.vd) { r.vd *= ft; r.dias = r.estoque / r.vd; } else if (r.dias > 0) r.dias /= ft; if (r.vd && r.estoque == null) r.vd *= ft; }
    // resposta da ligação de estoque dos últimos dias manda mais que a estimativa
    const lig = ((S.base.regras.resp_estoque || {})[p.id] || []).slice(-1)[0], dLig = lig ? (agora - new Date(lig.d + 'T12:00').getTime()) / DIA : 99;
    if (lig && dLig <= 4) { const cap = p.expositor_id ? +(S.base.expositores.find(e => String(e.id) === String(p.expositor_id))?.capacidade || 0) : 0;
      if (lig.r === 'zerou') { r.estoque = 0; r.dias = Math.min(r.dias, 0.5); r.fonte = 'ligação (zerando)'; }
      else if (lig.r === 'repor') { if (cap) r.estoque = Math.min(r.estoque ?? cap * 0.3, cap * 0.3); r.dias = Math.min(r.dias, 2); r.fonte = 'ligação (repor)'; } }
    r.urg = r.dias <= 2 ? 'ruptura' : r.dias <= 5 ? 'ideal' : 'espera';
    // pedido esperado: os itens do último pedido (se o ponto tem contagem e expositor, completa o expositor)
    const ul = ps[ps.length - 1];
    if (ul) { (pi[ul.id] || []).forEach(i => r.pedido[i.produto_id] = (r.pedido[i.produto_id] || 0) + +i.quantidade);
      if (!Object.keys(r.pedido).length) (bi[ul.id] || []).forEach(i => { const id = porCod[i.codigo]; if (id) r.pedido[id] = (r.pedido[id] || 0) + +i.quantidade; }); }
    // deixado: o que ficou no cliente (última contagem ou o último pedido entregue) e a estimativa de quanto ainda tem hoje
    const qPed = Object.values(r.pedido).reduce((a, b) => a + b, 0) || Math.round(ul?.unidades || 0);
    if (u && (!ul || new Date(u.em) >= new Date(ul.criado_em) - 6e5)) { r.deixado = Object.values(u.por).reduce((a, b) => a + b, 0); r.deixadoEm = u.em; }
    else if (ul) { r.deixado = qPed; r.deixadoEm = ul.criado_em; }
    if (r.deixado != null && r.estoque == null && r.vd != null) r.estoque = Math.max(0, r.deixado - r.vd * (agora - new Date(r.deixadoEm)) / DIA);
    if (u && p.expositor_id && r.vd) { const fr = r.estoque / Math.max(1, Object.values(u.por).reduce((a, b) => a + b, 0)); const ped = {};
      S.base.produtos.forEach(pr => { const q = alvo(p.expositor_id, pr.id) - Math.round((u.por[pr.id] || 0) * fr); if (q > 0) ped[pr.id] = q; }); if (Object.keys(ped).length) r.pedido = ped; }
    // sem contagem, mas com expositor e estoque estimado: completa até o nível alvo (fase 3), na proporção do alvo de cada sabor
    if (!u && p.expositor_id && r.estoque != null) { const tot = S.base.produtos.reduce((a, pr) => a + alvo(p.expositor_id, pr.id), 0);
      if (tot > 0) { const ped = {}; S.base.produtos.forEach(pr => { const a = alvo(p.expositor_id, pr.id), q = a - Math.round(r.estoque * a / tot); if (q > 0) ped[pr.id] = q; }); if (Object.keys(ped).length) { r.pedido = ped; r.peloAlvo = true; } } }
    else if (u && p.expositor_id && r.vd) r.peloAlvo = true;
    r.ultRepo = [u?.em, ul?.criado_em].filter(Boolean).sort().pop() || null;
    r.un = Object.values(r.pedido).reduce((a, b) => a + b, 0) || Math.round(ul?.unidades || 0);
    out[p.id] = r;
  });
  return out;
}

// simula uma ordem fixa de paradas; devolve horários ou null se alguma parada não couber
function simular(ordem, ini, fim, base, t0 = ini, pos0 = base) {
  let t = t0, pos = pos0; const hs = [];
  for (const s of ordem) {
    const chega = t + viagem(pos, s.p), w = s.jan.find(([a, b]) => Math.max(chega, a) + s.serv <= b); // primeira janela em que ainda dá para atender
    if (!w) return null; const comeca = Math.max(chega, w[0]);
    hs.push({ chega, comeca, espera: comeca - chega }); t = comeca + s.serv; pos = s.p;
  }
  const volta = t + viagem(pos, base); if (volta > fim) return null;
  return { hs, volta, km: ordem.reduce((a, s, i) => a + kmRua(i ? ordem[i - 1].p : pos0, s.p), 0) + (ordem.length ? kmRua(ordem[ordem.length - 1].p, base) : 0) };
}
// monta a ordem: a urgência só decide QUEM entra; a ordem é pela proximidade, saindo da base e voltando para ela.
// janela de horário só pesa para quem tem horário cadastrado (vira restrição, não preferência)
function montarOrdem(reps, prosps, ini, fim, base, t0, pos0) {
  // caminho a partir da saída, do mais perto para o mais longe; a volta para casa não entra na ordem (é direta no fim)
  const dist = o => o.reduce((a, s, i) => a + kmRua(i ? o[i - 1].p : pos0, s.p), 0);
  const sim = o => simular(o, ini, fim, base, t0, pos0);
  // vizinho mais próximo a partir da saída
  const vizinho = lista => { const o = []; let resto = lista.slice(), pos = pos0;
    while (resto.length) { let b = resto[0]; resto.forEach(s => { if (kmRua(pos, s.p) < kmRua(pos, b.p)) b = s; }); o.push(b); pos = b.p; resto = resto.filter(s => s !== b); } return o; };
  // 2-opt: desfaz cruzamentos enquanto encurtar o caminho (e não quebrar janela de quem tem horário)
  const melhorar = o => { let melhorou = true, d = dist(o), ok = !!sim(o);
    while (melhorou && o.length > 2) { melhorou = false;
      for (let i = 0; i < o.length - 1; i++) for (let j = i + 1; j < o.length; j++) {
        const nova = [...o.slice(0, i), ...o.slice(i, j + 1).reverse(), ...o.slice(j + 1)], d2 = dist(nova);
        if (d2 < d - 0.01) { const ok2 = !!sim(nova); if (ok2 || !ok) { o = nova; d = d2; ok = ok2; melhorou = true; } } } }
    // move uma parada para a posição onde ela custa menos (or-opt)
    melhorou = true;
    while (melhorou && o.length > 2) { melhorou = false;
      for (let i = 0; i < o.length && !melhorou; i++) { const sem = [...o.slice(0, i), ...o.slice(i + 1)];
        for (let k = 0; k <= sem.length && !melhorou; k++) { if (k === i) continue; const nova = [...sem.slice(0, k), o[i], ...sem.slice(k)], d2 = dist(nova);
          if (d2 < d - 0.01) { const ok2 = !!sim(nova); if (ok2 || !ok) { o = nova; d = d2; ok = ok2; melhorou = true; } } } } }
    return o; };
  let ordem = melhorar(vizinho(reps));
  // quem tem janela e ficou fora dela: tenta reposicionar na melhor posição que respeite os horários
  if (!sim(ordem)) ordem.filter(s => s.temJan).forEach(s => { const sem = ordem.filter(x => x !== s); let best = null, bd = 1e9;
    for (let k = 0; k <= sem.length; k++) { const nova = [...sem.slice(0, k), s, ...sem.slice(k)]; if (sim(nova) && dist(nova) < bd) { bd = dist(nova); best = nova; } }
    if (best) ordem = best; });
  // não cabe no dia: sai primeiro o menos urgente, e entre eles o que mais desvia o caminho
  // horários mesmo quando passa do fim da jornada ou da janela de algum cliente
  const solto = o => { let t = t0, pos = pos0; const hs = []; for (const s of o) { const chega = t + viagem(pos, s.p), w = s.jan.find(([a, b]) => Math.max(chega, a) + s.serv <= b), comeca = w ? Math.max(chega, w[0]) : chega;
    hs.push({ chega, comeca, espera: comeca - chega, foraJanela: !w }); t = comeca + s.serv; pos = s.p; } return { hs, volta: t + viagem(pos, base), km: dist(o) + (o.length ? kmRua(o[o.length - 1].p, base) : 0) }; };
  // cabe no dia = volta para casa até o fim da jornada. Uma janela de cliente que não fecha não derruba os outros (fica o aviso na parada)
  const cabe = o => solto(o).volta <= fim;
  // não cabe: sai primeiro o menos urgente, e entre eles o que mais desvia; quem você pôs na rota (e entrega combinada) nunca sai
  const prio = { ruptura: 2, ideal: 1, espera: 0 }, foraRep = [];
  while (ordem.length && !cabe(ordem)) {
    let pior = null, pc = -1e9;
    ordem.forEach((s, i) => { if (s.livre) return; const nova = ordem.filter((_, k) => k !== i), ganho = dist(ordem) - dist(nova) + (cabe(nova) ? 1000 : 0) - prio[s.urg] * 10000; if (ganho > pc) { pc = ganho; pior = s; } });
    if (!pior) break;
    ordem = melhorar(ordem.filter(s => s !== pior)); foraRep.push(pior);
  }
  // prospecções: encaixa onde aumentar menos o caminho
  let pz = prosps.slice(); const foraP = [];
  while (pz.length) {
    let best = null, bc = 1e9, bo = null;
    pz.forEach(s => { for (let k = 0; k <= ordem.length; k++) { const nova = [...ordem.slice(0, k), s, ...ordem.slice(k)];
      if (cabe(nova) && !solto(nova).hs[k].foraJanela) { const c = dist(nova) - dist(ordem); if (c < bc) { bc = c; best = s; bo = nova; } } } });
    if (!best) { foraP.push(...pz.filter(s => !s.livre)); pz = pz.filter(s => s.livre); break; }
    ordem = bo; pz = pz.filter(s => s !== best);
  }
  // prospect que você pôs na rota entra mesmo sem caber: no ponto em que menos aumenta o caminho
  pz.forEach(s => { let bo = null, bc = 1e9; for (let k = 0; k <= ordem.length; k++) { const nova = [...ordem.slice(0, k), s, ...ordem.slice(k)], c = dist(nova); if (c < bc) { bc = c; bo = nova; } } ordem = bo; });
  const ok = sim(ordem);
  return { ordem, sim: ok || (ordem.length ? solto(ordem) : null), estoura: ordem.length > 0 && !cabe(ordem), foraRep, foraP };
}

const RT = { data: null, cfg: null, raw: null, prev: null, perfis: [], salvo: null, plano: null, visitas: [], mapa: null };
async function telaRota() {
  $('#main').innerHTML = '<section class="view on"><div class="loading">Montando o dia de rota…</div></section>';
  RT.data = RT.data || hoje();
  try {
    if (!S.vendasCorrigidas) { S.vendasCorrigidas = true; await db.corrigirVendasSemVisita(30, Object.values(S.base.regras.encomendas || {}).map(e => e.pedido_id).filter(Boolean)).catch(() => 0); }
    await recarregar();
    const [raw, perfis, doDia, vis] = await Promise.all([db.dadosRota(), RT.perfis.length ? RT.perfis : db.perfisTodos().catch(() => [S.eu]), db.rotasDoDia(RT.data).catch(e => { RT.semTabela = true; return []; }), db.visitasDoDia(RT.data)]);
    RT.raw = raw; RT.perfis = perfis; RT.visitas = vis; RT.prev = prever(raw, RT.data);
    RT.cont = await db.contagensDasVisitas(vis.filter(v => v.tipo === 'reposicao').map(v => v.id)).catch(() => []);
    RT.pedPdv = {}; (await db.pedidosDasVisitas(vis.filter(v => v.tipo === 'reposicao').map(v => v.id)).catch(() => [])).forEach(o => RT.pedPdv[o.pdv_id] = o.id);
    // cada pessoa tem a sua rota no dia: abre a de quem está escolhido em "Rota de" (padrão: quem está usando o app)
    RT.motorista = RT.motorista || S.eu.id;
    const salvo = doDia.find(r => r.motorista === RT.motorista);
    RT.outras = doDia.filter(r => r.motorista !== RT.motorista);
    RT.salvo = salvo || { data: RT.data, motorista: RT.motorista, tipo: 'reposicao', inicio: '08:00', fim: '18:00', incluir: [], tirar: [], paradas: [] };
    // tarefas do dia ligadas a negócios (as da visita por voz mostram o horário marcado e se vai atrasar)
    RT.tarPdv = {}; (await db.listarTarefas(RT.motorista, RT.data, RT.data).catch(() => [])).filter(t => t.pdv_id && !t.concluida).forEach(t => { const a = RT.tarPdv[t.pdv_id]; if (!a || (t.hora && (!a.hora || t.hora < a.hora))) RT.tarPdv[t.pdv_id] = t; });
  } catch (e) { return erro(e); }
  RT.salvo.data = RT.data;
  desenharRota();
}
function baseRota() { const c = cfgRota(); return c.lat ? { lat: c.lat, lng: c.lng, end: c.endereco } : { lat: -29.9177, lng: -51.1836, end: null }; }
function calcularRota() {
  const R = RT.salvo, c = cfgRota(), base = baseRota(), dow = diaSemana(R.data), ini = minDe(R.inicio), fim = minDe(R.fim);
  const mot = RT.perfis.find(x => x.id === R.motorista) || S.eu, moises = /mois/i.test(semAcento(mot.nome || ''));
  const feitos = new Set(RT.visitas.filter(v => { const p = S.pdvs.find(q => q.id === v.pdv_id); return ROTA_ETAPAS.includes(p?.etapa) ? v.tipo === 'reposicao' : v.tipo === 'prospeccao'; }).map(v => v.pdv_id)), incl = new Set(R.incluir), tira = new Set(R.tirar); // cliente só conta como atendido com reposição; prospect, com visita de prospecção
  // janelas do cliente: um intervalo por período marcado (manhã e noite viram dois intervalos); sem período, a jornada toda
  const jan = p => { const ks = perList(p); return ks.length ? ks.map(k => JANELAS[k]).sort((a, b) => a[0] - b[0]) : [[ini, fim]]; };
  const atendeHoje = p => !p.janela_dias?.length || p.janela_dias.includes(dow);
  // fila de reposição
  const fila = S.pdvs.filter(p => repoe(p) && p.lat && !tira.has(p.id) && (incl.has(p.id) || !adiadoAte(p, R.data))).map(p => ({ p, ...RT.prev[p.id] })).filter(x => x.urg).sort((a, b) => a.dias - b.dias);
  // quem já está na rota do outro no mesmo dia não entra sozinho nesta
  const doOutro = new Set((RT.outras || []).flatMap(r => [...(r.paradas || []).map(s => s.id), ...(r.incluir || [])]));
  const encs = S.base.regras.encomendas || {};
  const entra = x => { if (tira.has(x.p.id)) return false; if (incl.has(x.p.id)) return true; if (doOutro.has(x.p.id)) return false; if (encDoDia(encs[x.p.id], R.data)) return true; if (R.tipo === 'prospeccao') return false;
    if (!atendeHoje(x.p)) return false; if (ehCanoas(x.p) && !moises && x.urg !== 'ruptura') return false; const m = motivoRota(x.p, x, R.data); x.motivo = m.motivo; x.espera = m.espera; x.encaixavel = m.encaixavel; return m.entra; };
  const reps = fila.filter(entra).map(x => ({ id: x.p.id, tipo: 'rep', p: x.p, urg: x.urg, jan: jan(x.p), temJan: !!x.p.janela_periodo, serv: c.tempo_rep, livre: incl.has(x.p.id), motivo: incl.has(x.p.id) ? '' : x.motivo }));
  // encaixe oportunista: quem ainda pode esperar o dia da região, mas está pertinho de uma parada de hoje
  if (R.tipo !== 'prospeccao' && c.seguir_regiao !== false && reps.length) { const lim = c.encaixe_km != null ? +c.encaixe_km : 1.5, base0 = reps.slice();
    fila.filter(x => x.encaixavel && !reps.some(r => r.id === x.p.id)).forEach(x => { const d = Math.min(...base0.map(r => km(r.p, x.p)));
      if (d <= lim) reps.push({ id: x.p.id, tipo: 'rep', p: x.p, urg: x.urg, jan: jan(x.p), temJan: !!x.p.janela_periodo, serv: c.tempo_rep, motivo: `encaixe · a ${d < 1 ? Math.round(d * 1000) + ' m' : dec(d) + ' km'} de uma parada`, encaixe: true }); }); }
  // prospecções: no misto, até 500 m de alguma parada de reposição; na prospecção, as que você escolheu
  let prosps = [];
  if (R.tipo !== 'reposicao') {
    const perto = S.pdvs.filter(p => PROSP_ETAPAS.includes(p.etapa) && p.lat && !tira.has(p.id) && (incl.has(p.id) || !doOutro.has(p.id)) && atendeHoje(p) && (incl.has(p.id) || (R.tipo === 'misto' && reps.some(r => km(r.p, p) <= 0.5))));
    prosps = perto.sort((a, b) => (b.potencial || 0) - (a.potencial || 0)).slice(0, 25).map(p => ({ id: p.id, tipo: 'prosp', p, urg: 'espera', jan: jan(p), serv: c.tempo_prosp, livre: incl.has(p.id) }));
  }
  // clientes colocados à mão na rota (qualquer um, mesmo sem urgência ou consumidor final)
  [...R.incluir, ...Object.keys(encs).filter(id => !doOutro.has(id) && encDoDia(encs[id], R.data))].forEach(id => { if (tira.has(id) || reps.some(x => x.id === id) || prosps.some(x => x.id === id)) return; const p = S.pdvs.find(q => q.id === id); if (!p || !p.lat) return;
    const pr = PROSP_ETAPAS.includes(p.etapa) && !encs[id]; (pr ? prosps : reps).push({ id, tipo: pr ? 'prosp' : 'rep', p, urg: RT.prev[id]?.urg || 'espera', jan: jan(p), temJan: !!p.janela_periodo, serv: pr ? c.tempo_prosp : c.tempo_rep, livre: true }); });
  // entregas marcadas para hoje: prioridade (não saem da rota) e no período combinado
  reps.forEach(x => { const e = encs[x.id]; if (!encDoDia(e, R.data)) return; x.urg = 'ruptura'; x.livre = true; x.enc = e; if (e.periodo && e.periodo !== 'dia_todo' && JANELAS[e.periodo]) { x.jan = [JANELAS[e.periodo]]; x.temJan = true; } });
  // rota já em andamento: o que foi feito fica, o resto é recalculado a partir de agora
  const st = Object.fromEntries((R.paradas || []).map(s => [s.id, s.status]));
  const feito = s => feitos.has(s.id) || st[s.id] === 'feito' || st[s.id] === 'ausente';
  const ordemSalva = (R.paradas || []).map(s => [...reps, ...prosps].find(x => x.id === s.id) || (() => { const p = S.pdvs.find(q => q.id === s.id); return p && p.lat ? { id: p.id, tipo: s.tipo, p, urg: RT.prev[p.id]?.urg || 'espera', jan: jan(p), serv: s.tipo === 'prosp' ? c.tempo_prosp : c.tempo_rep } : null; })()).filter(Boolean);
  const doTipo = s => R.tipo === 'misto' || (R.tipo === 'reposicao' ? s.tipo === 'rep' : s.tipo === 'prosp');
  const fixos = ordemSalva.filter(s => feito(s) && doTipo(s));
  // quem já foi atendido hoje (mesmo fora da rota salva) entra como feito
  RT.visitas.filter(v => feitos.has(v.pdv_id)).forEach(v => { if (fixos.some(f => f.id === v.pdv_id)) return; const p = S.pdvs.find(q => q.id === v.pdv_id); if (!p || !p.lat) return;
    const s = { id: p.id, tipo: v.tipo === 'reposicao' ? 'rep' : 'prosp', p, urg: RT.prev[p.id]?.urg || 'espera', jan: jan(p), serv: v.tipo === 'reposicao' ? c.tempo_rep : c.tempo_prosp }; if (doTipo(s)) fixos.push(s); });
  // paradas que já estavam na rota salva continuam nela, mesmo que tenham deixado de ser urgentes
  ordemSalva.filter(s => !feito(s) && !tira.has(s.id) && doTipo(s) && (incl.has(s.id) || !doOutro.has(s.id))).forEach(s => { if (s.tipo === 'rep' && !reps.some(x => x.id === s.id)) reps.push(s); if (s.tipo === 'prosp' && !prosps.some(x => x.id === s.id)) prosps.push(s); });
  [...reps, ...prosps].filter(s => feitos.has(s.id) && !fixos.some(f => f.id === s.id)).forEach(s => fixos.push(s));
  const ehHoje = R.data === hoje(), agoraMin = new Date().getHours() * 60 + new Date().getMinutes();
  const emAndamento = fixos.length && ehHoje && agoraMin > ini && agoraMin < fim; // fora do horário (ex.: testando à noite) a rota parte da casa
  let t0 = emAndamento ? agoraMin : ini, pos0 = emAndamento ? fixos[fixos.length - 1].p : base;
  // visita por voz: a cada áudio novo, o resto da rota sai do lugar e da hora em que ele foi enviado
  const au = (S.base.regras.audio_pos || {})[R.motorista]; let saidaAudio = null;
  if (ehHoje && au?.lat && isoDe(new Date(au.em)) === R.data) { const d = new Date(au.em), am = d.getHours() * 60 + d.getMinutes(); if (am >= t0 && am < fim) { t0 = am; pos0 = { lat: +au.lat, lng: +au.lng }; saidaAudio = am; } }
  const pend = x => !fixos.some(f => f.id === x.id);
  // ordem manual (setas ↑ ↓): mantém a sequência escolhida e só calcula os horários; o que entrar depois vai para o fim
  const manual = (R.paradas || []).some(s => s.manual);
  const simLivre = o => { let t = t0, pos = pos0; const hs = [];
    for (const s of o) { const chega = t + viagem(pos, s.p), w = s.jan.find(([a, b]) => Math.max(chega, a) + s.serv <= b), comeca = w ? Math.max(chega, w[0]) : chega;
      hs.push({ chega, comeca, espera: comeca - chega, foraJanela: !w }); t = comeca + s.serv; pos = s.p; }
    return { hs, volta: t + viagem(pos, base), km: o.reduce((a, s, i) => a + kmRua(i ? o[i - 1].p : pos0, s.p), 0) + (o.length ? kmRua(o[o.length - 1].p, base) : 0) }; };
  let m;
  if (manual) { const pt = [...reps, ...prosps].filter(pend), ids = (R.paradas || []).map(s => s.id);
    const ordem = [...ids.map(id => pt.find(x => x.id === id)).filter(Boolean), ...pt.filter(x => !ids.includes(x.id) && incl.has(x.id))]; // os urgentes que não estavam na ordem ficam na fila, com "+ pôr na rota"
    m = { ordem, sim: simLivre(ordem), foraRep: [], foraP: [] }; }
  else m = montarOrdem(reps.filter(pend), prosps.filter(pend), ini, fim, base, t0, pos0);
  const naoHoje = fila.filter(x => R.tipo !== 'prospeccao' && !tira.has(x.p.id) && x.urg !== 'espera' && !atendeHoje(x.p) && !incl.has(x.p.id));
  return { base, ini, fim, t0, pos0, fixos, ordem: m.ordem, sim: m.sim, estoura: m.estoura || (manual && m.sim && m.sim.volta > fim), foraRep: m.foraRep, foraP: m.foraP, fila: fila.filter(x => incl.has(x.p.id) || !doOutro.has(x.p.id)), naoHoje: naoHoje.filter(x => !doOutro.has(x.p.id)), moises, mot, st, feitos, manual, saidaAudio };
}
function carga(ordem) {
  const tot = {}; ordem.filter(s => s.tipo === 'rep').forEach(s => Object.entries(RT.prev[s.id]?.pedido || {}).forEach(([k, q]) => tot[k] = (tot[k] || 0) + q));
  const mg = cfgRota().margem_carga != null ? +cfgRota().margem_carga : 10;
  return S.base.produtos.filter(p => tot[p.id]).map(p => ({ p, q: tot[p.id], levar: Math.ceil(tot[p.id] * (1 + mg / 100)) }));
}
// rota no Google Maps parando nas fichas dos estabelecimentos (código do lugar guardado em link_maps);
// quem não tem ficha guardada entra pela coordenada. Até 9 paradas por trecho, como o Google permite.
// carga do carro: sugestão pelo pedido esperado de cada parada (+10%), que pode ser ajustada à mão e fica salva na rota
function cargaFinal(cg) { const aj = RT.salvo?.carga; const sug = Object.fromEntries(cg.map(x => [x.p.id, x.levar]));
  if (!aj || !Object.keys(aj).length) return { aj: false, q: sug };
  return { aj: true, q: Object.fromEntries(Object.entries(aj).map(([k, v]) => [k, +v]).filter(([, v]) => v > 0)) }; }
function painelCarga(cg) {
  const { aj, q } = cargaFinal(cg), prev = Object.fromEntries(cg.map(x => [x.p.id, x.q]));
  const saiu = RT.saiu || {}, temSaida = Object.values(saiu).some(v => v > 0);
  const ids = [...new Set([...cg.map(x => String(x.p.id)), ...Object.keys(q), ...Object.keys(saiu).filter(k => saiu[k] > 0)])], prods = S.base.produtos.filter(p => ids.includes(String(p.id)));
  const nome = p => `${esc(p.linha.split(' ')[0])} · ${esc(p.sabor)}`, outros = S.base.produtos.filter(p => !ids.includes(String(p.id)));
  return `<h3 style="margin-top:0">🚗 Carga do carro <small style="font-weight:400;color:var(--mute)">· ${aj ? '<b style="color:var(--choc)">ajustada à mão</b>' : `sugestão: completar cada expositor até o nível alvo (estoque estimado pela contagem e pela ligação) + ${cfgRota().margem_carga != null ? +cfgRota().margem_carga : 10}% para trocas`}</small></h3>
   ${prods.length ? `<table class="rcarga"><tr><th>Produto</th><th>Previsto</th><th>Levar</th>${temSaida ? '<th>Saiu</th><th>Sobra</th>' : ''}</tr>${prods.map(p => `<tr><td>${nome(p)}</td><td>${prev[p.id] || '—'}</td><td><input type="number" min="0" inputmode="numeric" class="cgq" data-cg="${p.id}" value="${q[p.id] || 0}" style="width:70px"></td>${temSaida ? `<td>${saiu[p.id] || 0}</td><td class="cgsob" data-sob="${p.id}" style="${(q[p.id] || 0) - (saiu[p.id] || 0) < 0 ? 'color:#B8402A;font-weight:700' : ''}">${(q[p.id] || 0) - (saiu[p.id] || 0)}</td>` : ''}</tr>`).join('')}
    <tr><td><b>Total</b></td><td>${cg.reduce((a, x) => a + x.q, 0)}</td><td><b id="cgTot">${Object.values(q).reduce((a, b) => a + b, 0)}</b></td>${temSaida ? `<td>${Object.values(saiu).reduce((a, b) => a + b, 0)}</td><td></td>` : ''}</tr></table>
    <small style="color:var(--mute)">Em caixas: ${KITS.map(kt => { const tot = Object.keys(kt.q).reduce((a, cod) => { const pr = S.base.produtos.find(x => x.bling_codigo === cod); return a + (pr ? q[pr.id] || 0 : 0); }, 0), cx = Object.values(kt.q).reduce((a, b) => a + b, 0); return `${kt.n.split(' ')[0]} ${dec(tot / cx)} cx`; }).join(' · ')}</small>` : '<span style="color:var(--mute)">Sem reposições na rota. Monte a carga com as caixas abaixo.</span>'}
   <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px"><b style="font-size:13px">Caixas:</b>${KITS.map((kt, i) => `<span class="cxbtn"><button class="mini" data-cxm="${i}" title="Tirar 1 caixa">−</button><button class="mini" data-cx="${i}" title="Somar 1 caixa: ${Object.entries(kt.q).map(([c, n]) => n + ' ' + (S.base.produtos.find(x => x.bling_codigo === c)?.sabor || c)).join(', ')}">+1 cx ${kt.n}</button></span>`).join('')}</div>
   <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">${outros.length ? `<select id="cgAdd" style="max-width:220px"><option value="">+ outro produto…</option>${outros.map(p => `<option value="${p.id}">${nome(p)}</option>`).join('')}</select>` : ''}${aj ? '<button class="mini" id="cgReset">voltar à sugestão</button>' : ''}<small id="cgSalvo" style="color:var(--mute)"></small></div>`;
}
function ligarCarga(cg) {
  const box = $('#rCarga'); if (!box) return; let tm = null;
  const salvar = carga => { clearTimeout(tm); tm = setTimeout(async () => { await salvarRotaDia({ carga }); const el = $('#cgSalvo'); if (el && !RT.semTabela) el.textContent = carga ? '✓ carga salva' : ''; }, 500); };
  const ler = () => Object.fromEntries([...box.querySelectorAll('[data-cg]')].map(i => [i.dataset.cg, Math.max(0, Math.round(+i.value || 0))]));
  box.querySelectorAll('[data-cg]').forEach(i => i.oninput = () => { const c = ler(); $('#cgTot').textContent = Object.values(c).reduce((a, b) => a + b, 0);
    box.querySelectorAll('[data-sob]').forEach(t => { const v = (c[t.dataset.sob] || 0) - ((RT.saiu || {})[t.dataset.sob] || 0); t.textContent = v; t.style.color = v < 0 ? '#B8402A' : ''; }); salvar(c); });
  if ($('#cgAdd')) $('#cgAdd').onchange = e => { if (!e.target.value) return; const c = { ...cargaFinal(cg).q, ...ler(), [e.target.value]: 1 }; RT.salvo.carga = c; box.innerHTML = painelCarga(cg); ligarCarga(cg); salvar(c); };
  if ($('#cgReset')) $('#cgReset').onclick = () => { RT.salvo.carga = null; box.innerHTML = painelCarga(cg); ligarCarga(cg); salvar(null); };
  // caixa fechada: soma (ou tira) a composição da caixa em "Levar"
  const caixa = (i, sinal) => { const c = { ...cargaFinal(cg).q, ...ler() }; Object.entries(KITS[i].q).forEach(([cod, n]) => { const pr = S.base.produtos.find(x => x.bling_codigo === cod); if (pr) c[pr.id] = Math.max(0, (c[pr.id] || 0) + sinal * n); });
    RT.salvo.carga = c; box.innerHTML = painelCarga(cg); ligarCarga(cg); salvar(c); };
  box.querySelectorAll('[data-cx]').forEach(b => b.onclick = () => caixa(+b.dataset.cx, 1));
  box.querySelectorAll('[data-cxm]').forEach(b => b.onclick = () => caixa(+b.dataset.cxm, -1));
}
// as outras pessoas que podem rodar (para "jogar" um cliente para a rota delas)
const outrosMot = () => (RT.perfis || []).filter(p => p.id !== RT.salvo?.motorista);
async function passarCliente(id, para) {
  const R = RT.salvo, p = S.pdvs.find(x => x.id === id), quem = RT.perfis.find(x => x.id === para)?.nome || 'outro';
  const r = (RT.outras || []).find(x => x.motorista === para) || { data: R.data, motorista: para, tipo: 'reposicao', inicio: R.inicio, fim: R.fim, incluir: [], tirar: [], paradas: [] };
  try { const nv = await db.salvarRota({ data: r.data, motorista: para, tipo: r.tipo, inicio: r.inicio, fim: r.fim, incluir: [...new Set([...(r.incluir || []), id])], tirar: (r.tirar || []).filter(x => x !== id), paradas: r.paradas || [] });
    nv.data = R.data; RT.outras = [...(RT.outras || []).filter(x => x.motorista !== para), nv];
  } catch (e) { return toast(/on conflict|unique or exclusion/i.test(e.message || '') ? 'Rode o 031_rota_por_pessoa.sql no Supabase para ter uma rota para cada um' : 'Erro: ' + e.message); }
  await salvarRotaDia({ tirar: [...new Set([...R.tirar, id])], incluir: R.incluir.filter(x => x !== id), paradas: (R.paradas || []).filter(x => x.id !== id) }, `${p?.nome || 'Cliente'} foi para a rota de ${quem}`);
  desenharRota();
}
function linksMaps(base, ordem, de = null, pulo = 0, aqui = null) { // aqui: localização atual do celular (o trajeto sai dela) e termina na última parada // de: última parada concluída (o trajeto sai dela); pulo: quantas já foram feitas, para numerar
  const pto = p => { const hex = (String(p.link_maps || '').match(/(0x[0-9a-f]+:0x[0-9a-f]+)/i) || [])[1];
    return hex ? { seg: encodeURIComponent(p.nome || 'Parada').replace(/%20/g, '+'), blk: `!1m5!1m1!1s${hex}!2m2!1d${(+p.lng).toFixed(6)}!2d${(+p.lat).toFixed(6)}`, n: 6, ficha: true }
      : { seg: `${(+p.lat).toFixed(5)},${(+p.lng).toFixed(5)}`, blk: '!1m0', n: 1, ficha: false }; };
  const o = pto({ lat: base.lat, lng: base.lng }), o0 = aqui ? pto(aqui) : de ? pto(de) : o, pts = ordem.map(s => pto(s.p)), out = [];
  for (let i = 0; i < pts.length; i += 9) { const tr = pts.slice(i, i + 9), fimTr = i + 9 >= pts.length;
    const lista = [i ? pts[i - 1] : o0, ...tr, ...(fimTr && !aqui ? [o] : [])], dentro = lista.reduce((a, x) => a + x.n, 0) + 1;
    out.push({ n: `${pulo + i + 1}–${pulo + i + tr.length}`, fichas: tr.filter(x => x.ficha).length, url: `https://www.google.com/maps/dir/${lista.map(x => x.seg).join('/')}/data=!4m${dentro + 1}!4m${dentro}${lista.map(x => x.blk).join('')}!3e0` }); }
  return out;
}
async function salvarRotaDia(patch, msg) {
  Object.assign(RT.salvo, patch);
  try { const { data, motorista, tipo, inicio, fim, incluir, tirar, paradas, carga } = RT.salvo; RT.salvo = await db.salvarRota({ data, motorista, tipo, inicio, fim, incluir, tirar, paradas, ...(carga !== undefined ? { carga } : {}) }); RT.salvo.data = data; RT.semTabela = false; if (msg) toast(msg); }
  catch (e) { RT.semTabela = true; if (/carga/.test(e.message || '')) { delete RT.salvo.carga; return toast('Para salvar a carga ajustada, rode o 032_carga_da_rota.sql no Supabase'); } toast(/on conflict|unique or exclusion/i.test(e.message || '') ? 'Não salvou: rode o 031_rota_por_pessoa.sql no Supabase (uma rota para cada um no mesmo dia)' : 'Não salvou: rode o 019_dia_de_rota.sql no Supabase'); }
}
async function desenharRota() {
  let k = calcularRota();
  // distâncias pelas ruas também para os clientes que podem entrar na rota das outras pessoas (o mapa mostra as rotas de todos)
  const extra = [...k.fila.filter(x => x.urg !== 'espera' || x.dias < 8).map(x => x.p), ...(RT.outras || []).flatMap(r => [...(r.paradas || []).map(s => s.id), ...(r.incluir || [])]).map(id => S.pdvs.find(p => p.id === id))].filter(Boolean).slice(0, 60);
  if (await garantirMatriz([k.base, ...k.fixos.map(s => s.p), ...k.ordem.map(s => s.p), ...k.foraRep.map(s => s.p), ...extra])) k = calcularRota();
  pintarRota(k);
}
function pintarRota(k) {
  const R = RT.salvo, c = cfgRota();
  const todas = [...k.fixos, ...k.ordem], hs = k.sim ? k.sim.hs : [];
  const linha = (s, i, h) => { const p = s.p, pv = RT.prev[p.id] || {}, est = k.feitos.has(p.id) || k.st[p.id] === 'feito' ? 'feito' : k.st[p.id] === 'ausente' ? 'ausente' : null;
    const u = URG[pv.urg] || URG.espera, rep = s.tipo === 'rep';
    return `<div class="stop rstop ${est ? 'done' : ''}" data-id="${p.id}">${!est && i >= k.fixos.length ? `<div class="grip" data-grip="${p.id}" title="Arraste para mudar a ordem">⠿</div>` : ''}<div class="n" style="background:${corPin(s, est)}">${est === 'feito' ? '✓' : est === 'ausente' ? '🚪' : i + 1}</div>
     <div class="info"><div class="rhora">${est === 'feito' ? '✅ feito' : est === 'ausente' ? '🚪 não estava' : h ? `${hhmm(h.comeca)}${h.espera > 4 ? ` <small>(chega ${hhmm(h.chega)}, espera ${Math.round(h.espera)} min)</small>` : ''}${h.foraJanela ? ' <small style="color:#B8402A">⚠️ fora do horário do cliente</small>' : ''}` : ''}</div>
      ${!rep && !est ? `<a href="#" class="lnkfin" data-fincad="${p.id}" title="Finalizar o cadastro e abrir o ponto (lançar a venda)">${esc(p.nome)}</a>` : `<b class="lnkperfil" data-perfil="${p.id}" title="Abrir o perfil do negócio">${esc(p.nome)}</b>`}${(() => { const tf = !rep && !est && RT.tarPdv?.[p.id]; if (!tf) return ''; const hm = tf.hora ? minDe(String(tf.hora).slice(0, 5)) : null, atr = h && hm != null && h.chega > hm + 10;
        return ` <span class="badge" style="background:${atr ? 'var(--bg-bad)' : 'var(--bg-vio)'}" title="${esc(tf.titulo)}">${/🎙️/.test(tf.descricao || '') ? '🎙️ ' : '📌 '}${hm != null ? 'marcado ' + String(tf.hora).slice(0, 5) : 'tarefa do dia'}${h ? ` · chega ~${hhmm(h.chega)}` : ''}${atr ? ` · ⏰ atrasada ${Math.round(h.chega - hm)} min` : ''}</span>`; })()}${s.motivo && !est ? ` <span class="badge" style="background:${s.encaixe ? 'var(--bg-vio)' : /zerando/.test(s.motivo) ? 'var(--bg-bad)' : 'var(--bg-info)'}">${esc(s.motivo)}</span>` : ''}${p.etapa === 'consignado' ? ' <span class="badge" style="background:#C9A46A;color:#151312">🤝 Consignado · acerto</span>' : ''}${encDoDia((S.base.regras.encomendas || {})[p.id], R.data) && !est ? (e => ` <span class="badge" style="background:var(--bg-ok)" title="${esc(e.obs || 'Pedido já combinado')}">📦 ${e.tipo === 'venda' ? 'venda para entregar' : 'pedido para entrega'}${entregaTxt(e) ? ' · ' + esc(entregaTxt(e)) : ''}</span>`)(S.base.regras.encomendas[p.id]) : ''} ${est ? '' : rep && pv.dias != null && !isNaN(pv.dias) ? `<span class="badge" style="background:${u.c}22">${u.i} ${pv.dias <= 0 ? 'possível zerado' : `~${Math.round(pv.dias)} dia${Math.round(pv.dias) === 1 ? '' : 's'}`}</span>` : rep ? '' : '<span class="badge" style="background:#7B4FC022">🟣 prospecção</span>'}
      ${p.precisa_dono !== false && (p.janela_dias?.length || p.janela_periodo) ? ' <span title="Precisa do dono">🔒</span>' : ''}${ehCanoas(p) ? ' <span class="badge">Canoas</span>' : ''}
      <br><small style="color:var(--mute)">${esc(p.bairro || '')}${janelaTxt(p) ? ' · 🕘 ' + esc(janelaTxt(p)) : ' · sem janela cadastrada'}${rep && pv.deixado != null ? ` · deixado ${pv.deixado} un. em ${dstr(pv.deixadoEm)}${pv.estoque != null ? ` · estimado ~${Math.round(pv.estoque)}` : ''}` : ''}${rep && pv.un ? ` · repor ~${pv.un} un.` : ''}${rep && pv.fonte ? ` · previsão por ${pv.fonte}` : ''}</small></div>
     ${est === 'feito' && rep && RT.visitas.some(v => v.pdv_id === p.id && v.tipo === 'reposicao') ? `<div class="racoes">${RT.pedPdv?.[p.id] ? `<button class="mini" data-verped="${RT.pedPdv[p.id]}" data-pdv="${p.id}">ver pedido</button>` : ''}<button class="mini reabrir" data-reab="${p.id}">reabrir reposição</button></div>` : ''}${est ? '' : `<div class="racoes">${encVenda(p.id) && encDoDia(encVenda(p.id), R.data) ? `<button class="btn pri" data-entv="${p.id}">Entregar</button>` : rep ? `<button class="btn pri" data-rep="${p.id}">Repor</button>` : `<button class="btn pri" data-pv="${p.id}">Visitei</button>`}<button class="mini" data-aus="${p.id}">não estava</button><button class="mini" data-tira="${p.id}">tirar</button>${outrosMot().map(m => `<button class="mini" data-passa="${p.id}" data-para="${m.id}" title="Passar para a rota de ${esc(m.nome)}">→ ${esc(m.nome)}</button>`).join('')}</div>`}</div>`; };
  const nRep = todas.filter(s => s.tipo === 'rep'), nPr = todas.filter(s => s.tipo === 'prosp');
  const feitosN = l => l.filter(s => k.feitos.has(s.id) || k.st[s.id] === 'feito').length;
  const cg = carga(todas.filter(s => !k.feitos.has(s.id)));
  // o que já saiu do carro hoje nas reposições desta rota (inclui trocas e bonificação)
  const ids = new Set(todas.map(s => s.id)), vRota = new Set((RT.visitas || []).filter(v => v.tipo === 'reposicao' && ids.has(v.pdv_id)).map(v => v.id));
  RT.saiu = {}; (RT.cont || []).filter(c => vRota.has(c.visita_id)).forEach(c => RT.saiu[c.produto_id] = (RT.saiu[c.produto_id] || 0) + (c.reposto || 0));
  // rotas das outras pessoas no dia (a salva ou a que o app montaria para elas): quem está nelas não aparece como "ficou fora" aqui
  k.outrosR = RT.perfis.filter(x => x.id !== R.motorista).map(x => ({ x, ps: rotaDeOutro(x.id, todas) }));
  const naOutra = id => k.outrosR.find(o => o.ps.some(s => s.id === id))?.x.nome;
  const foraLista = [...k.foraRep.filter(s => !s.encaixe && !naOutra(s.id)).map(s => ({ p: s.p, m: 'não cabe no horário' })), ...k.naoHoje.map(x => ({ p: x.p, m: 'não atende neste dia' }))];
  const naFila = k.fila.filter(x => !todas.some(s => s.id === x.p.id) && !foraLista.some(f => f.p.id === x.p.id) && !naOutra(x.p.id));
  const base = k.base;
  $('#main').innerHTML = `<section class="view on"><div class="route rotadia">
  <div class="toolbar"><h2 style="font-family:var(--fh);margin:0 10px 0 0">Dia de rota</h2>
   <input type="date" id="rData" value="${R.data}"><label class="rlbl">Rota de <select id="rMot">${RT.perfis.map(p => `<option value="${p.id}" ${p.id === R.motorista ? 'selected' : ''}>${esc(p.nome)}</option>`).join('')}</select></label>
   <div class="seg" id="rTipo">${Object.entries(TIPOS_DIA).map(([t, n]) => `<button class="${R.tipo === t ? 'on' : ''}" data-t="${t}">${n}</button>`).join('')}</div>
   <label class="rlbl">das <input type="time" id="rIni" value="${R.inicio}"></label><label class="rlbl">às <input type="time" id="rFim" value="${R.fim}"></label></div>
  <div class="toolbar"><span class="rbase">🏠 Saída e volta: <b>${base.end ? esc(base.end) : '⚠️ endereço do Moisés não cadastrado (usando o centro de Canoas)'}</b> <button class="mini" id="rBase">alterar</button></span>
   ${RT.semTabela ? '<span class="badge" style="background:var(--bg-bad)">A rota não está salvando: rode o SQL indicado no aviso</span>' : ''}
   ${(RT.outras || []).filter(r => (r.paradas || []).length || (r.incluir || []).length).map(r => `<span class="badge" style="background:var(--bg-info)">🚗 Rota de ${esc(RT.perfis.find(p => p.id === r.motorista)?.nome || 'outro')} neste dia: ${(r.paradas || []).length || (r.incluir || []).length} parada(s) <a href="#" data-verrota="${r.motorista}">ver</a></span>`).join(' ')}</div>
  <div class="tiles rtiles"><div class="tile hi"><small>Paradas</small><b>${todas.length}</b><small>${nRep.length} reposição · ${nPr.length} prospecção</small></div>
   <div class="tile"${k.estoura ? ' style="outline:2px solid #B8402A"' : ''}><small>Volta para casa</small><b>${k.sim ? hhmm(k.sim.volta) : '—'}</b>${k.estoura ? `<small style="color:#B8402A">⚠️ passa das ${esc(R.fim)}: quem você pôs na rota fica nela</small>` : ''}<small id="rKm">${k.sim ? `~${Math.round(k.sim.km)} km rodados` : ''}</small></div>
   <div class="tile"><small>🔵 Reposição</small><b>${feitosN(nRep)}/${nRep.length}</b><small>feitas</small></div>
   <div class="tile"><small>🟣 Prospecção</small><b>${feitosN(nPr)}/${nPr.length}</b><small>visitadas</small></div></div>
  <div class="rgrid"><div>
   <div class="toolbar">${k.ordem.length ? linksMaps(base, k.ordem, k.fixos.length ? k.fixos[k.fixos.length - 1].p : null, k.fixos.length, RT.aqui).map((l, i) => `<a class="btn car gmlink" data-gmi="${i}" href="${l.url}" target="_blank" rel="noopener" style="text-decoration:none">Google Maps · paradas ${l.n} ↗</a>`).join('') + ` <small style="color:var(--mute)" id="gmDe">${RT.aqui ? 'saindo da sua localização atual' : k.fixos.length ? 'só o que falta, saindo de ' + esc(k.fixos[k.fixos.length - 1].p.nome) : 'buscando sua localização…'}</small>` : todas.length ? '<span class="badge" style="background:var(--bg-ok)">✅ Todas as paradas concluídas</span>' : ''}
    ${k.manual ? '<span class="badge" style="background:var(--bg-warn)">✋ ordem definida à mão</span>' : ''}<button class="btn" id="rRecalc">${k.manual ? '↻ Voltar à ordem automática' : '↻ Recalcular o resto'}</button>${R.data === hoje() ? '<button class="btn car" id="rComecar" title="Começa agora: refaz a previsão de horário a partir deste momento">▶ Começar rota agora</button>' : ''}<button class="btn pri" id="rSalvar">Salvar rota</button></div>
   <div class="stop rstop rcasa"><div class="n">🏠</div><div class="info"><div class="rhora">${R.inicio}</div><b>Saída</b> <small style="color:var(--mute)">carregar o carro (lista abaixo)</small>${k.saidaAudio != null ? `<br><small style="color:var(--choc)">🎙️ O que falta foi recalculado a partir do último áudio (${hhmm(k.saidaAudio)}, no lugar em que você estava)</small>` : ''}</div></div>
   ${todas.map((s, i) => linha(s, i, i >= k.fixos.length ? hs[i - k.fixos.length] : null)).join('') || '<div class="empty">Nenhuma parada para este dia. Escolha clientes na fila abaixo.</div>'}
   ${todas.length ? `<div class="stop rstop rcasa"><div class="n">🏠</div><div class="info"><div class="rhora">${k.sim ? hhmm(k.sim.volta) : ''}</div><b>Volta</b></div></div>` : ''}
  </div><div><div id="rmap"></div>
   <div class="panel" style="margin-top:12px" id="rCarga">${painelCarga(cg)}</div></div></div>
  ${foraLista.length ? `<div class="panel rfora"><h3 style="margin-top:0">⚠️ Urgentes que ficaram fora</h3>${foraLista.map(f => `<div class="rfila"><span>${URG[RT.prev[f.p.id]?.urg]?.i || ''} <b>${esc(f.p.nome)}</b> <small>${f.m} · próximo dia na janela: ${proximoDiaJanela(f.p, R.data)}</small></span>${f.m === 'não cabe no horário' ? `<button class="mini" data-tira="${f.p.id}">tirar de hoje</button>` : `<button class="mini" data-inc="${f.p.id}">pôr mesmo assim</button>`}</div>`).join('')}</div>` : ''}
  <details class="panel" style="margin-top:12px" id="rSemana" ${RT.semAberta ? 'open' : ''}><summary style="cursor:pointer;font-weight:700">📅 Próximos dias · paradas e carga previstas</summary><div id="rSemanaC"><div class="loading">Calculando…</div></div></details>
  <details class="panel" style="margin-top:12px" id="rCusto" ${RT.custoAberto ? 'open' : ''}><summary style="cursor:pointer;font-weight:700">💸 Custo de atender por cliente</summary><div id="rCustoC"><div class="loading">Calculando…</div></div></details>
  <div class="panel" style="margin-top:12px"><h3 style="margin-top:0">Pôr um cliente na rota</h3><div class="mbusca" style="max-width:420px"><input id="rLivre" autocomplete="off" placeholder="🔍 Qualquer cliente ou prospect pelo nome…"><div id="rLivreSug" class="sugs"></div></div>
   <small style="color:var(--mute)">Entra na rota de hoje mesmo sem reposição prevista (inclui consumidor final). Para mudar a ordem, arraste a parada pela alça ⠿.</small></div>
  <div class="panel" style="margin-top:12px"><h3 style="margin-top:0">Fila de urgência <small style="font-weight:400;color:var(--mute)">· clientes que não estão na rota de hoje</small></h3>
   ${['ruptura', 'ideal', 'espera'].map(u => { const l = naFila.filter(x => x.urg === u); return l.length ? `<div class="lingrp">${URG[u].i} ${URG[u].n} · ${l.length}</div>${l.map(x => `<div class="rfila"><span><b>${esc(x.p.nome)}</b> <small>${x.dias <= 0 ? 'possível zerado' : `~${Math.round(x.dias)} dias`}${x.espera ? ' · espera ' + esc(x.espera) : ''} · ${esc(x.p.bairro || regNome(x.p.regiao))}${ehCanoas(x.p) ? ' · Canoas (Moisés)' : ''}${janelaTxt(x.p) ? ' · 🕘 ' + esc(janelaTxt(x.p)) : ''}</small></span><button class="mini" data-inc="${x.p.id}">+ pôr na rota</button>${outrosMot().map(m => `<button class="mini" data-passa="${x.p.id}" data-para="${m.id}">→ ${esc(m.nome)}</button>`).join('')}</div>`).join('')}` : ''; }).join('') || '<span style="color:var(--mute)">Todos os clientes já estão na rota.</span>'}
   ${R.tipo !== 'reposicao' ? `<div class="lingrp">🟣 Prospecção ${R.tipo === 'misto' ? '· até 500 m da rota entram sozinhos; busque outros' : ''}</div><div class="mbusca" style="max-width:420px"><input id="rProsp" autocomplete="off" placeholder="🔍 Pôr um prospect na rota…"><div id="rProspSug" class="sugs"></div></div>${k.foraP.length ? `<small style="color:var(--mute)">${k.foraP.length} prospect(s) perto da rota não couberam no horário.</small>` : ''}` : ''}
  </div></div></section>`;
  ligarRota(k, todas);
}
function pintarSemana() { const el = $('#rSemanaC'); if (!el) return; const W = semanaRota(), com = W.filter(w => w.regs.length), med = com.length ? com.reduce((a, w) => a + w.n, 0) / com.length : 0;
  const pesado = com.slice().sort((a, b) => b.n - a.n)[0], leve = W.filter(w => w.dow >= 1 && w.dow <= 5).sort((a, b) => a.n - b.n)[0];
  let sug = ''; if (pesado && leve && med && pesado.n > med * 1.5 && pesado.dt !== leve.dt) { const regMenor = pesado.regs.map(r => ({ r, n: S.pdvs.filter(p => p.regiao === r && repoe(p)).length })).sort((a, b) => a.n - b.n)[0];
    if (regMenor && pesado.regs.length > 1) sug = `💡 ${DIAS[pesado.dow]} está carregada (${pesado.n} paradas). Dá para passar a região <b>${esc(regNome(regMenor.r))}</b> (${regMenor.n} clientes) para ${DOW_MIN[leve.dow]}, o dia mais leve (${leve.n} paradas), em Regras e metas → Dia de rota por região.`;
    else sug = `💡 ${DIAS[pesado.dow]} está carregada (${pesado.n} paradas) e ${DOW_MIN[leve.dow]} tem só ${leve.n}: vale espaçar a frequência de alguns clientes de ${DOW_MIN[pesado.dow]} ou dividir a região.`; }
  el.innerHTML = `<table class="dped" style="margin-top:8px"><tr><th>Dia</th><th>Regiões do dia</th><th style="text-align:right">Paradas</th><th style="text-align:right">Unidades</th><th style="text-align:right">Zerando</th><th style="text-align:right">De outra região</th><th></th></tr>${W.map(w => `<tr${w.dt === RT.data ? ' style="font-weight:700"' : ''}><td>${DIAS[w.dow]} ${dstr(w.dt + 'T12:00')}</td><td>${w.regs.map(r => esc(regNome(r))).join(', ') || '<small style="color:var(--mute)">sem região fixa</small>'}</td><td style="text-align:right">${w.n}</td><td style="text-align:right">${w.un}</td><td style="text-align:right">${w.zer || '—'}</td><td style="text-align:right">${w.fora || '—'}</td><td><button class="mini" data-semdia="${w.dt}">abrir</button></td></tr>`).join('')}</table>
   ${sug ? `<p style="font-size:13px;margin:8px 0 0">${sug}</p>` : ''}<small style="color:var(--mute)">Previsão sem encaixes e sem os clientes postos à mão. Cliente que entra num dia não conta de novo nos dias seguintes. Frequência semanal, quinzenal ou mensal vem do "Repor a cada N dias" do perfil.</small>`;
  el.querySelectorAll('[data-semdia]').forEach(b => b.onclick = () => { RT.data = b.dataset.semdia; telaRota(); }); }
function pintarCusto() { const el = $('#rCustoC'); if (!el) return; const C = custoAtender(), top = C.ls.slice(0, 20);
  el.innerHTML = `<p style="font-size:13px;color:var(--soft);margin:8px 0">Custo de cada parada ~<b>${brl(C.parada)}</b> (tempo de reposição × custo da hora + km por parada × custo do km). Aparecem os clientes em que atender custa mais de <b>${Math.round(C.lim * 100)}%</b> do que eles compram por mês (últimos 90 dias).</p>
   ${top.length ? `<table class="dped"><tr><th>Cliente</th><th style="text-align:right">Visitas/mês</th><th style="text-align:right">Custo/mês</th><th style="text-align:right">Compra/mês</th><th style="text-align:right">Custo ÷ venda</th><th>Sugestão</th></tr>${top.map(x => `<tr><td class="lnkperfil" data-perfil="${x.p.id}" style="cursor:pointer"><b>${esc(x.p.nome)}</b><br><small style="color:var(--mute)">${esc(regNome(x.p.regiao) || '')} · a cada ${Math.round(x.cad)} dias</small></td><td style="text-align:right">${dec(x.vis)}</td><td style="text-align:right">${brl(x.custo)}</td><td style="text-align:right">${x.vm ? brl(x.vm) : '—'}</td><td style="text-align:right;font-weight:700;color:var(--t-bad)">${isFinite(x.r) ? Math.round(x.r * 100) + '%' : 'sem compra'}</td><td><small>${!x.vm ? 'Sem compra em 90 dias: rever o cliente ou recolher o expositor' : x.cad < 12 ? 'Espaçar para quinzenal' : x.cad < 24 ? 'Espaçar para mensal ou subir o pedido mínimo' : 'Subir o pedido mínimo ou rever o cliente'}</small></td></tr>`).join('')}</table>${C.ls.length > top.length ? `<small style="color:var(--mute)">e mais ${C.ls.length - top.length}</small>` : ''}` : '<p class="empty">Nenhum cliente acima do limite. 👍</p>'}
   <small style="color:var(--mute)">Custo da hora, km por parada e limite em Regras e metas → Rota.</small>`;
  el.querySelectorAll('[data-perfil]').forEach(t => t.onclick = () => abrirPerfil?.(t.dataset.perfil)); }
function ligarRota(k, todas) {
  if ($('#rSemana')) { $('#rSemana').ontoggle = () => { RT.semAberta = $('#rSemana').open; if (RT.semAberta) setTimeout(pintarSemana, 0); }; if (RT.semAberta) setTimeout(pintarSemana, 0); }
  if ($('#rCusto')) { $('#rCusto').ontoggle = () => { RT.custoAberto = $('#rCusto').open; if (RT.custoAberto) setTimeout(pintarCusto, 0); }; if (RT.custoAberto) setTimeout(pintarCusto, 0); }
  // início do trajeto no Google Maps = onde o celular está agora (atualiza enquanto a tela está aberta)
  const gm = pos => { RT.aqui = { lat: pos.coords.latitude, lng: pos.coords.longitude, em: Date.now() };
    const ls = linksMaps(k.base, k.ordem, null, k.fixos.length, RT.aqui); document.querySelectorAll('a.gmlink').forEach(a => { const l = ls[+a.dataset.gmi]; if (l) a.href = l.url; });
    if ($('#gmDe')) $('#gmDe').textContent = 'saindo da sua localização atual'; };
  if (navigator.geolocation && k.ordem.length) {
    if (RT.gmWatch != null) navigator.geolocation.clearWatch(RT.gmWatch);
    RT.gmWatch = navigator.geolocation.watchPosition(p => { if (!document.querySelector('a.gmlink')) { navigator.geolocation.clearWatch(RT.gmWatch); RT.gmWatch = null; return; } gm(p); },
      () => { if ($('#gmDe') && !RT.aqui) $('#gmDe').textContent = 'sem acesso à localização: permita no navegador para sair de onde você está'; }, { enableHighAccuracy: true, maximumAge: 30000, timeout: 15000 });
  }
  document.querySelectorAll('[data-passa]').forEach(b => b.onclick = () => passarCliente(b.dataset.passa, b.dataset.para));
  ligarCarga(carga(todas.filter(s => !k.feitos.has(s.id))));
  const R = RT.salvo, comStatus = () => (R.paradas || []).filter(x => x.status), troca = async patch => { await salvarRotaDia({ ...patch, paradas: comStatus() }); desenharRota(); };
  $('#rData').onchange = e => { RT.data = e.target.value; telaRota(); };
  $('#rMot').onchange = e => { RT.motorista = e.target.value; telaRota(); }; // troca de rota (cada um tem a sua no dia)
  document.querySelectorAll('[data-verrota]').forEach(a => a.onclick = e => { e.preventDefault(); RT.motorista = a.dataset.verrota; telaRota(); });
  $('#rTipo').onclick = e => { const t = e.target.dataset.t; if (t) troca({ tipo: t }); };
  $('#rIni').onchange = e => troca({ inicio: e.target.value }); $('#rFim').onchange = e => troca({ fim: e.target.value });
  const fixar = (manual = k.manual) => [...k.fixos, ...k.ordem].map(s => ({ id: s.id, tipo: s.tipo, status: (R.paradas || []).find(x => x.id === s.id)?.status || null, ...(manual ? { manual: true } : {}) }));
  $('#rSalvar').onclick = async () => { await salvarRotaDia({ paradas: fixar() }, 'Rota salva'); desenharRota(); };
  if ($('#rComecar')) $('#rComecar').onclick = async () => { const n = new Date(), hm = `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`;
    await salvarRotaDia({ inicio: hm, fim: minDe(R.fim) <= minDe(hm) ? '22:00' : R.fim, paradas: fixar() }, `Rota começou às ${hm}: horários recalculados`); desenharRota(); };
  document.querySelectorAll('[data-perfil]').forEach(b => b.onclick = () => abrirPerfil(b.dataset.perfil));
  $('#rRecalc').onclick = async () => { await salvarRotaDia({ paradas: fixar(false) }, k.manual ? 'Voltou para a ordem automática' : 'Rota recalculada a partir de agora'); desenharRota(); };
  // arrastar a parada pela alça ⠿: solta no lugar novo e a rota (horários e links do Google Maps) é refeita nessa ordem
  const salvarOrdem = async ids => { const l = [...k.fixos, ...ids.map(id => k.ordem.find(s => s.id === id))], y = window.scrollY;
    await salvarRotaDia({ paradas: l.map(s => ({ id: s.id, tipo: s.tipo, status: (R.paradas || []).find(x => x.id === s.id)?.status || null, manual: true })) }); await desenharRota(); window.scrollTo(0, y); }; // continua no mesmo ponto da lista
  document.querySelectorAll('[data-grip]').forEach(g => g.onpointerdown = e => {
    if (e.button > 0) return; e.preventDefault();
    const cards = [...document.querySelectorAll('.rstop[data-id]')].filter(c => c.querySelector('[data-grip]')), card = g.closest('.rstop'), i0 = cards.indexOf(card);
    const tops = cards.map(c => c.getBoundingClientRect().top + window.scrollY), passo = cards.length > 1 ? tops[1] - tops[0] : card.offsetHeight + 8;
    const y0 = e.clientY + window.scrollY; let alvo = i0;
    card.classList.add('arrastando'); try { g.setPointerCapture(e.pointerId); } catch { }
    const mexe = ev => { const y = ev.clientY + window.scrollY, dy = y - y0; card.style.transform = `translateY(${dy}px)`;
      const centro = tops[i0] + card.offsetHeight / 2 + dy; alvo = Math.max(0, Math.min(cards.length - 1, cards.filter((c, j) => j !== i0 && tops[j] + c.offsetHeight / 2 < centro).length));
      cards.forEach((c, j) => { if (j === i0) return; c.style.transform = i0 < alvo && j > i0 && j <= alvo ? `translateY(${-passo}px)` : alvo < i0 && j >= alvo && j < i0 ? `translateY(${passo}px)` : ''; });
      if (ev.clientY < 60) window.scrollBy(0, -12); else if (ev.clientY > innerHeight - 60) window.scrollBy(0, 12); };
    const solta = () => { g.removeEventListener('pointermove', mexe); g.removeEventListener('pointerup', solta); g.removeEventListener('pointercancel', solta);
      card.classList.remove('arrastando'); cards.forEach(c => c.style.transform = '');
      if (alvo === i0) return; const ids = cards.map(c => c.dataset.id); ids.splice(alvo, 0, ids.splice(i0, 1)[0]); salvarOrdem(ids); };
    g.addEventListener('pointermove', mexe); g.addEventListener('pointerup', solta); g.addEventListener('pointercancel', solta); });
  // cliente que está na rota do outro no mesmo dia: mostra de quem é e, se for posto aqui, sai de lá
  const outraCom = id => (RT.outras || []).find(r => (r.paradas || []).some(s => s.id === id && !s.status) || (r.incluir || []).includes(id));
  const noOutro = id => { const r = outraCom(id); return r ? (RT.perfis.find(p => p.id === r.motorista)?.nome || 'outro') : null; };
  const tirarDoOutro = async id => { const r = outraCom(id); if (!r) return;
    try { const nv = await db.salvarRota({ data: r.data, motorista: r.motorista, tipo: r.tipo, inicio: r.inicio, fim: r.fim, incluir: (r.incluir || []).filter(x => x !== id), tirar: [...new Set([...(r.tirar || []), id])], paradas: (r.paradas || []).filter(s => s.id !== id || s.status) }); Object.assign(r, nv); } catch (e) { erro(e); } };
  // busca para pôr qualquer cliente na rota (mesma busca do mapa: nome, razão social, bairro, cidade)
  const ligarBusca = (inp, box, filtro) => { if (!inp) return;
    const listar = () => { const t = norm(inp.value); if (t.length < 2) { box.style.display = 'none'; box.innerHTML = ''; return; }
      const l = S.pdvs.filter(p => p.etapa !== 'fechado' && filtro(p) && !todas.some(s => s.id === p.id) && norm([p.nome, p.razao_social, p.bairro, p.cidade].filter(Boolean).join(' ')).includes(t)).slice(0, 10);
      box.innerHTML = l.map(p => `<div data-livre="${p.id}" ${p.lat ? '' : 'style="opacity:.55"'}><b>${esc(p.nome)}</b> <small style="color:${etapa(p.etapa).c};font-weight:700">${etapa(p.etapa).n}</small>${p.consumidor_final ? ' <small>· consumidor final</small>' : ''}${noOutro(p.id) ? ` <small style="color:#3F6FA8">· na rota de ${esc(noOutro(p.id))} (passa para esta)</small>` : ''}<br><small style="color:var(--mute)">${esc([p.bairro, p.cidade].filter(Boolean).join(' · '))}${p.lat ? '' : ' · sem localização no mapa'}</small></div>`).join('') || '<div style="color:var(--mute)">Nenhum cliente encontrado</div>';
      box.style.display = 'block';
      box.querySelectorAll('[data-livre]').forEach(d => d.onmousedown = async e => { e.preventDefault(); const id = d.dataset.livre, p = S.pdvs.find(x => x.id === id);
        if (!p.lat) return toast('Esse cliente não tem localização: abra o perfil e use Ajustar localização ou Editar endereço');
        box.style.display = 'none'; inp.value = ''; await tirarDoOutro(id); await salvarRotaDia({ incluir: [...new Set([...R.incluir, id])], tirar: R.tirar.filter(x => x !== id) }, p.nome + ' entrou na rota'); desenharRota(); }); };
    inp.oninput = listar; inp.onfocus = listar; inp.onblur = () => setTimeout(() => { box.style.display = 'none'; }, 150);
    inp.onkeydown = e => { if (e.key === 'Enter') box.querySelector('[data-livre]')?.dispatchEvent(new MouseEvent('mousedown')); if (e.key === 'Escape') { inp.value = ''; listar(); } }; };
  ligarBusca($('#rLivre'), $('#rLivreSug'), () => true);
  document.querySelectorAll('[data-inc]').forEach(b => b.onclick = async () => { const id = b.dataset.inc; await salvarRotaDia({ incluir: [...new Set([...R.incluir, id])], tirar: R.tirar.filter(x => x !== id) }); desenharRota(); });
  // tirar da rota: pergunta o motivo (postergar ou cliente negou) e grava no histórico do negócio
  document.querySelectorAll('[data-tira]').forEach(b => b.onclick = () => { const id = b.dataset.tira, p = S.pdvs.find(x => x.id === id);
    modal(`<h3>Tirar ${esc(p.nome)} da rota</h3>
     <div class="tiraops"><label><input type="radio" name="tmot" value="adiar" checked><span><b>Postergar a entrega</b><small>Fica para outro dia</small></span></label>
      <div id="tAte" style="margin:-2px 0 6px 28px"><small>Voltar a entrar na rota a partir de</small>
       <div class="row" style="gap:6px;flex-wrap:wrap;margin:4px 0"><select id="tMes" style="width:auto"><option value="">Mês…</option>${mesesAdiar(R.data).map(m => `<option value="${m.v}">${m.n}</option>`).join('')}</select>
        <select id="tSem" style="width:auto">${['1ª', '2ª', '3ª', '4ª', 'última'].map((n, i) => `<option value="${i + 1}">${n} semana</option>`).join('')}</select>
        <input type="date" id="tData" min="${R.data}" style="width:150px"></div>
       <small id="tSug" style="color:var(--soft);display:block"></small><small style="color:var(--mute)">Em branco: sai só da rota deste dia.</small></div>
      <label><input type="radio" name="tmot" value="negou"><span><b>Cliente negou a reposição</b><small>Não quis repor agora</small></span></label></div>
     <label>Motivo</label><textarea id="tTxt" rows="3" style="width:100%" placeholder="Ex.: dono viajando, volta segunda; ainda tem bastante produto…"></textarea>
     <p style="color:var(--soft);font-size:12px;margin:6px 0 0">Fica registrado no histórico do negócio.</p>
     <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="tOk">Tirar da rota</button></div>`);
    document.querySelectorAll('input[name=tmot]').forEach(r => r.onchange = () => $('#tAte').style.display = document.querySelector('input[name=tmot]:checked').value === 'adiar' ? '' : 'none');
    const sugere = () => { const m = $('#tMes').value; if (!m) return; const r = diaDaRegiao(p, m, +$('#tSem').value, R.data); $('#tData').value = r.data; $('#tSug').innerHTML = `→ entra na rota <b>${DIAS[r.dow].toLowerCase()}, ${dstr(r.data + 'T12:00')}</b> · ${esc(r.por)}`; };
    $('#tMes').onchange = sugere; $('#tSem').onchange = sugere; $('#tData').onchange = () => { $('#tMes').value = ''; $('#tSug').textContent = ''; };
    $('#tOk').onclick = async () => { const tipo = document.querySelector('input[name=tmot]:checked').value, txt = $('#tTxt').value.trim(), ate = tipo === 'adiar' ? $('#tData').value : '';
      if (!txt) return toast('Escreva o motivo');
      if (ate && ate <= R.data) return toast('A data precisa ser depois de hoje');
      const nota = `${tipo === 'adiar' ? '🗓️ Entrega postergada' + (ate ? ' até ' + dstr(ate + 'T12:00') : '') : '🚫 Cliente negou a reposição'} (rota de ${dstr(R.data + 'T12:00')}): ${txt}`;
      $('#tOk').disabled = true;
      if (ate) { const ad = { ...(S.base.regras.adiados || {}), [id]: ate }; try { await db.salvarRegra('adiados', ad); S.base.regras.adiados = ad; } catch (e) { $('#tOk').disabled = false; return erro(e); } }
      try { await db.criarNota(id, nota, S.eu.id); } catch (e) { toast(/pdv_notas/.test(e.message) ? 'Saiu da rota, mas o motivo não foi guardado: rode o 022_observacoes.sql' : 'Saiu da rota, mas o motivo não foi guardado'); }
      fecharModal(); await salvarRotaDia({ tirar: [...new Set([...R.tirar, id])], incluir: R.incluir.filter(x => x !== id), paradas: (R.paradas || []).filter(x => x.id !== id) }, ate ? `Postergado até ${dstr(ate + 'T12:00')} · motivo no histórico` : 'Tirado da rota · motivo no histórico'); desenharRota(); }; });
  document.querySelectorAll('[data-verped]').forEach(b => b.onclick = e => { e.stopPropagation(); verPedido(b.dataset.verped, S.pdvs.find(x => x.id === b.dataset.pdv) || { id: b.dataset.pdv, nome: 'Cliente' }); });
  document.querySelectorAll('[data-rep]').forEach(b => b.onclick = async () => { if (!R.paradas?.length) await salvarRotaDia({ paradas: fixar() }); S.contando = b.dataset.rep; irPara('reposicao'); });
  document.querySelectorAll('[data-entv]').forEach(b => b.onclick = async () => { if (!R.paradas?.length) await salvarRotaDia({ paradas: fixar() }); S.abPdv = b.dataset.entv; S.vendaVolta = { aba: 'rota' }; irPara('abertura'); });
  document.querySelectorAll('[data-aus]').forEach(b => b.onclick = async () => { const id = b.dataset.aus, p = S.pdvs.find(x => x.id === id);
    const ps = (R.paradas?.length ? R.paradas : fixar()).map(x => x.id === id ? { ...x, status: 'ausente' } : x);
    await salvarRotaDia({ paradas: ps }); db.criarNota(id, `🗓️ Reposição postergada: cliente não estava (rota de ${dstr(R.data + 'T12:00')}) · próximo dia na janela: ${proximoDiaJanela(p, R.data)}`, S.eu.id).catch(() => { });
    toast(`${p.nome}: não estava. Próximo dia na janela: ${proximoDiaJanela(p, R.data)}`); desenharRota(); });
  // prospecção: o nome leva para finalizar o cadastro e, em seguida, abrir o ponto (lançar a venda)
  document.querySelectorAll('[data-fincad]').forEach(a => a.onclick = e => { e.preventDefault(); const p = S.pdvs.find(x => x.id === a.dataset.fincad); if (!p) return;
    if (e.ctrlKey || e.metaKey) return abrirPerfil(p.id);
    completarCadastro(p, () => { S.abPdv = p.id; S.vendaVolta = { aba: 'rota' }; irPara('abertura'); }); });
  document.querySelectorAll('[data-pv]').forEach(b => b.onclick = async () => { const p = S.pdvs.find(x => x.id === b.dataset.pv);
    try { await db.registrarVisita(p.id, 'prospeccao', null, S.eu.id); if (p.etapa === 'mapeado') await db.atualizarPdv(p.id, { etapa: 'visitado' }); } catch (e) { return erro(e); }
    await salvarRotaDia({ paradas: (R.paradas?.length ? R.paradas : fixar()).map(x => x.id === p.id ? { ...x, status: 'feito' } : x) }, 'Visita registrada'); completarCadastro(p, () => telaRota()); });
  document.querySelectorAll('[data-reab]').forEach(b => b.onclick = () => { const p = S.pdvs.find(x => x.id === b.dataset.reab), v = RT.visitas.filter(x => x.pdv_id === p.id && x.tipo === 'reposicao').sort((a, b) => new Date(b.em) - new Date(a.em))[0];
    modal(`<h3>Reabrir a reposição de ${esc(p.nome)}?</h3><p style="color:var(--soft)">Apaga a reposição lançada (pedido e contagem) e <b>exclui o pedido de venda no Bling</b>. Depois abre a contagem com os mesmos números para você corrigir e fechar de novo, o que cria um pedido novo no Bling.</p><div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="reOk">Reabrir</button></div>`);
    $('#reOk').onclick = async () => { $('#reOk').disabled = true; $('#reOk').textContent = 'Reabrindo…';
      try { const d = await db.dadosReabrir(v.id);
        if (d.pedido?.bling_id) await db.bling('excluir_pedido', { pedido_id: d.pedido.id });
        if (d.pedido) await db.excluirPedido(d.pedido.id, v.id); else await db.excluirPedido('00000000-0000-0000-0000-000000000000', v.id);
        S.reabrir = { pdvId: p.id, contagens: d.contagens, condicao: d.pedido?.condicao, vencimento: d.pedido?.vencimento, bonif: Object.fromEntries((d.itens || []).filter(i => i.bonificado).map(i => [i.produto_id, i.bonificado])) };
        fecharModal(); toast(d.pedido?.bling_id ? `Pedido nº ${d.pedido.bling_pedido_id || d.pedido.bling_id} excluído do Bling` : 'Reposição reaberta'); await recarregar(); S.contando = p.id; irPara('reposicao');
      } catch (e) { fecharModal(); modal(`<h3>Não deu para reabrir</h3><p style="font-size:13px;color:var(--t-bad)">${esc(e.message)}</p><p style="color:var(--soft)">Nada foi apagado no app. Se o Bling recusou (por exemplo, pedido já faturado), cancele por lá primeiro.</p><div class="row" style="justify-content:flex-end"><button class="btn pri" onclick="fecharModal()">Ok</button></div>`); } }; });
  $('#rBase').onclick = () => { const b = baseRota();
    modal(`<h3>Ponto de saída e volta</h3><p style="color:var(--soft);margin-top:0">Casa do Moisés, onde fica o estoque. A rota sai daqui e volta para cá.</p><label>Endereço</label><input id="rbEnd" value="${esc(b.end || '')}" placeholder="Rua, número, bairro, Canoas" style="width:100%">
     <div class="row" style="margin-top:8px"><div style="flex:1"><label>Tempo em cada reposição (min)</label><input id="rbTr" type="number" value="${cfgRota().tempo_rep}"></div><div style="flex:1"><label>Tempo em cada prospecção (min)</label><input id="rbTp" type="number" value="${cfgRota().tempo_prosp}"></div></div>
     <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="rbOk">Salvar</button></div>`);
    $('#rbOk').onclick = async () => { const end = $('#rbEnd').value.trim(), nv = { ...cfgRota(), tempo_rep: +$('#rbTr').value || 20, tempo_prosp: +$('#rbTp').value || 15 };
      if (end && end !== b.end) { $('#rbOk').disabled = true; $('#rbOk').textContent = 'Localizando…';
        // procura só na Grande Porto Alegre; sem cidade no texto, prefere Canoas (onde fica o estoque)
        try { const busca = async q => (await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=br&accept-language=pt-BR&viewbox=-51.7,-29.3,-49.9,-30.4&bounded=1&q=${encodeURIComponent(q)}`)).json();
          let r = await busca(end); const temCidade = /canoas|porto alegre|novo hamburgo|esteio|sapucaia|cachoeirinha|gravata|alvorada|viam|s[aã]o leopoldo|capão|capao/i.test(end);
          if (!temCidade) { const rc = await busca(end + ', Canoas'); if (rc.length) r = rc; }
          if (!r.length) { $('#rbOk').disabled = false; $('#rbOk').textContent = 'Salvar'; return toast('Não achei esse endereço. Confira rua, número e cidade.'); }
          Object.assign(nv, { endereco: end, lat: +r[0].lat, lng: +r[0].lon }); toast('Localizado: ' + r[0].display_name.split(', Rio Grande do Sul')[0]); } catch (e) { return erro(e); } }
      try { await db.salvarRegra('rota', nv); S.base.regras.rota = nv; fecharModal(); toast('Ponto de saída salvo'); desenharRota(); } catch (e) { erro(e); } }; };
  ligarBusca($('#rProsp'), $('#rProspSug'), p => PROSP_ETAPAS.includes(p.etapa));
  // mapa: mesma cor e símbolo da lista (urgência, prospecção, feito, não estava) e o caminho pelas ruas
  if (RT.mapa) { RT.mapa.remove(); RT.mapa = null; }
  const el = $('#rmap'); if (!el || !window.L) return;
  const m = RT.mapa = L.map(el, { zoomControl: true }); L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
  const b = k.base, pts = [[b.lat, b.lng]];
  L.marker([b.lat, b.lng], { icon: L.divIcon({ className: '', html: '<div class="rpin casa">🏠</div>', iconSize: [28, 28], iconAnchor: [14, 14] }), zIndexOffset: 1000 }).addTo(m).bindTooltip('Saída e volta');
  todas.forEach((s, i) => { pts.push([s.p.lat, s.p.lng]); const st = estParada(k, s.id), pv = RT.prev[s.id] || {};
    const sim = st === 'feito' ? '✓' : st === 'ausente' ? '🚪' : i + 1, extra = s.p.precisa_dono !== false && (s.p.janela_dias?.length || s.p.janela_periodo) ? '<i>🔒</i>' : '';
    L.marker([s.p.lat, s.p.lng], { icon: L.divIcon({ className: '', html: `<div class="rpin ${st ? 'ok' : ''}" style="background:${corPin(s, st)}">${sim}${extra}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(m)
      .bindTooltip(`<b>${i + 1}. ${esc(s.p.nome)}</b><br>${s.tipo === 'rep' ? `${URG[pv.urg]?.i || ''} ${pv.dias <= 0 ? 'possível zerado' : `~${Math.round(pv.dias)} dias`}` : '🟣 prospecção'}${st ? ` · ${st === 'feito' ? '✅ feito' : '🚪 não estava'}` : ''}`); });
  pts.push([b.lat, b.lng]);
  const reta = todas.length ? L.polyline(pts, { color: '#18181B', weight: 2, opacity: .5, dashArray: '6 6' }).addTo(m) : null;
  // as rotas das outras pessoas no mesmo dia (salvas ou calculadas como elas veriam), em outra cor, e quem ficou fora desta rota
  const CORES_OUT = ['#2563EB', '#0F9F8F', '#C2410C'], legOut = [], ptsTudo = pts.slice();
  (k.outrosR || []).forEach(({ x, ps: ps0 }, j) => { const ps = ps0.filter(s => s.p?.lat); if (!ps.length) return; const cor = CORES_OUT[j % CORES_OUT.length]; legOut.push([cor, x.nome, ps.length]);
    ps.forEach((s, i) => { ptsTudo.push([s.p.lat, s.p.lng]); L.marker([s.p.lat, s.p.lng], { icon: L.divIcon({ className: '', html: `<div class="rpin" style="background:${cor};opacity:.85;width:22px;height:22px;font-size:11px">${i + 1}</div>`, iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(m).bindTooltip(`<b>Rota de ${esc(x.nome)} · ${i + 1}. ${esc(s.p.nome)}</b>`); });
    const lin = [[b.lat, b.lng], ...ps.map(s => [s.p.lat, s.p.lng]), [b.lat, b.lng]]; const pl = L.polyline(lin, { color: cor, weight: 2, opacity: .6, dashArray: '4 6' }).addTo(m);
    caminhoRuas(lin).then(g => { if (!g || RT.mapa !== m) return; pl.remove(); L.polyline(g.coords, { color: cor, weight: 3, opacity: .55 }).addTo(m); }); });
  const naOut = id => (k.outrosR || []).some(o => o.ps.some(s => s.id === id));
  const foraM = [...k.foraRep.filter(s => !s.encaixe && !naOut(s.id)).map(s => [s.p, 'não coube no horário']), ...k.naoHoje.map(x => [x.p, 'não atende neste dia'])].filter(([p]) => p?.lat);
  foraM.forEach(([p, mtv]) => { ptsTudo.push([p.lat, p.lng]); L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', html: '<div class="rpin" style="background:#fff;color:#B8402A;border:2px dashed #B8402A;width:20px;height:20px;font-size:11px">!</div>', iconSize: [20, 20], iconAnchor: [10, 10] }) }).addTo(m).bindTooltip(`<b>${esc(p.nome)}</b><br>ficou fora: ${mtv}`); });
  const leg = L.control({ position: 'bottomleft' }); leg.onAdd = () => { const d = L.DomUtil.create('div', 'rleg'); d.innerHTML = `<span><i style="background:#18181B"></i>Rota de ${esc(RT.perfis.find(x => x.id === R.motorista)?.nome || 'você')}</span>${legOut.map(([c, n, q]) => `<span><i style="background:${c}"></i>Rota de ${esc(n)} (${q})</span>`).join('')}${foraM.length ? '<span><i style="background:#fff;border:1px dashed #B8402A"></i>Ficou fora</span>' : ''}` + '<span><i style="background:#d03b3b"></i>Possível zerado</span><span><i style="background:#fab219"></i>Janela ideal</span><span><i style="background:#9A8F86"></i>Pode esperar</span><span><i style="background:#7B4FC0"></i>Prospecção</span><span><i style="background:#0ca30c"></i>✓ Feito</span><span>🚪 Não estava</span><span>🔒 Precisa do dono</span>'; return d; }; leg.addTo(m);
  setTimeout(() => { m.invalidateSize(); m.fitBounds(L.latLngBounds(ptsTudo).pad(0.1)); }, 50);
  if (todas.length) caminhoRuas(pts).then(g => { if (!g || RT.mapa !== m) return; reta.remove(); L.polyline(g.coords, { color: '#18181B', weight: 4, opacity: .7 }).addTo(m); const e = $('#rKm'); if (e) e.textContent = `${Math.round(g.km)} km pelas ruas · ${Math.round(g.min / 60 * 10) / 10} h dirigindo`; });
}
// rota de outra pessoa no mesmo dia: a salva dela ou a que o app montaria para ela (sem repetir as paradas desta rota)
function rotaDeOutro(mot, desta) { const keep = { salvo: RT.salvo, outras: RT.outras };
  const r = (RT.outras || []).find(x => x.motorista === mot) || { data: RT.data, motorista: mot, tipo: 'reposicao', inicio: '08:00', fim: '18:00', incluir: [], tirar: [], paradas: [] };
  try { RT.salvo = { ...r, data: RT.data, incluir: r.incluir || [], tirar: r.tirar || [], paradas: r.paradas || [] };
    RT.outras = [{ motorista: keep.salvo.motorista, paradas: (desta || []).map(s => ({ id: s.id })), incluir: [] }, ...(keep.outras || []).filter(x => x.motorista !== mot)];
    const k = calcularRota(); return [...k.fixos, ...k.ordem]; }
  catch (e) { console.warn('rota de outro', e); return []; }
  finally { RT.salvo = keep.salvo; RT.outras = keep.outras; } }
const estParada = (k, id) => k.feitos.has(id) || k.st[id] === 'feito' ? 'feito' : k.st[id] === 'ausente' ? 'ausente' : null;
const corPin = (s, st) => st === 'feito' ? '#0ca30c' : st === 'ausente' ? '#9A8F86' : s.tipo === 'prosp' ? '#7B4FC0' : (URG[RT.prev[s.id]?.urg] || URG.espera).c;
const CAM = {};
async function caminhoRuas(pts) {
  const chave = pts.map(p => p.map(x => x.toFixed(5)).join(',')).join(';'); if (CAM[chave]) return CAM[chave];
  try { const r = await (await fetch(`https://router.project-osrm.org/route/v1/driving/${pts.map(([la, ln]) => `${ln.toFixed(5)},${la.toFixed(5)}`).join(';')}?overview=full&geometries=geojson`)).json();
    if (r.code !== 'Ok') return null; const rt = r.routes[0];
    return CAM[chave] = { coords: rt.geometry.coordinates.map(([ln, la]) => [la, ln]), km: rt.distance / 1000, min: rt.duration / 60 };
  } catch { return null; } }

/* =================== pagamento (mesmo jeito da Nova venda: forma, boletos, dividir, entrega) =================== */
function blocoPag(px, forma, venc) {
  return `<div id="${px}Pag"><div class="row" style="flex-wrap:wrap;gap:14px;align-items:flex-end"><div class="pay pgf" style="margin:0">${FORMAS.map(c => `<label><input type="radio" name="${px}c" value="${c}" ${c === forma ? 'checked' : ''}> ${c}</label>`).join('')}</div>
   <div class="pgvb"><label class="lb">Vencimento</label><div class="row" style="gap:6px;flex-wrap:nowrap"><input class="pgv" type="date" value="${venc || vencPadrao(forma)}">${atalhoPrazo('pgprz')}</div></div>
   <div class="pgnb"><label class="lb">Boletos</label><div class="nbol">${[1, 2, 3, 4].map(n => `<button type="button" data-nb="${n}" class="${n === 1 ? 'on' : ''}">${n}×</button>`).join('')}</div></div></div>
  <label class="chkcomp pgpagol"><input type="checkbox" class="pgpago"> <b>Pago</b>, já recebi (lança a conta e dá baixa no Bling)</label><select class="pgconta" hidden title="Conta onde o pagamento caiu" style="width:auto;max-width:190px"></select>
  <label class="chkcomp"><input type="checkbox" class="pgnf"> 🧾 <b>Pediu NF</b>: o cliente quer nota fiscal <small style="color:var(--mute)">(fica guardado para os próximos pedidos)</small></label>
  <label class="chkcomp"><input type="checkbox" class="pgdiv"> Dividir o pagamento (entrada, vários boletos, Pix + cartão…)</label>
  <label class="chkcomp"><input type="checkbox" class="pgfr"> 🚚 Entrega terceirizada</label>
  <div class="divpag pgfrbox" hidden><div class="row"><label class="lb" style="margin:0">Custo da entrega</label><input class="pgfrv" type="number" step="0.01" min="0" inputmode="decimal" placeholder="R$" style="width:120px"></div>
   <div class="row frq"><label><input type="radio" name="${px}fq" value="1" checked> Cobrar do cliente <small>(soma no pedido)</small></label><label><input type="radio" name="${px}fq" value="0"> Por nossa conta <small>(só registra o custo)</small></label></div></div>
  <div class="divpag pgdivbox" hidden><div class="pgparc"></div><div class="row" style="justify-content:space-between"><button type="button" class="mini pgadd">+ parcela</button><small class="pginfo" style="color:var(--mute)"></small></div></div></div>`;
}
// liga o bloco; base() devolve o total dos itens; muda() é chamado quando algo do pagamento muda. Devolve { total, ler, preencher }
function ligarPag(px, base, muda = () => { }) {
  const R = document.getElementById(px + 'Pag'), q = sel => R.querySelector(sel), qa = sel => [...R.querySelectorAll(sel)];
  const cond = () => R.querySelector(`input[name=${px}c]:checked`).value;
  const frete = () => { const on = q('.pgfr').checked, v = on ? Math.round((+q('.pgfrv').value || 0) * 100) / 100 : 0; return { v, cobrado: on && v > 0 && R.querySelector(`input[name=${px}fq]:checked`)?.value === '1' }; };
  const total = () => { const f = frete(); return Math.round((base() + (f.cobrado ? f.v : 0)) * 100) / 100; };
  const vencDe = (f, i) => vencPadrao(f, f === 'Boleto' ? 7 * (i + 1) : 0);
  const linha = (f, i, v = '', d) => `<div class="row parc"><select class="pf">${FORMAS.map(x => `<option ${x === f ? 'selected' : ''}>${x}</option>`).join('')}</select><input class="pv" type="number" step="0.01" min="0" inputmode="decimal" placeholder="Valor" value="${v}"><b class="pr" hidden></b><input class="pd" type="date" value="${d || vencDe(f, i)}"><button type="button" class="mini px" title="Tirar parcela">✕</button></div>`;
  const resto = () => { const ls = qa('.parc'); if (!ls.length) return; const tot = total(), pagos = ls.slice(0, -1).reduce((a, l) => a + (+l.querySelector('.pv').value || 0), 0), r = Math.round((tot - pagos) * 100) / 100;
    ls[ls.length - 1].querySelector('.pr').textContent = brl(Math.max(0, r)); q('.pginfo').textContent = r < 0 ? 'as parcelas passam do total' : `${ls.length} parcelas · total ${brl(tot)}`; };
  const ligarParc = () => { const ls = qa('.parc');
    ls.forEach((l, i) => { const ult = i === ls.length - 1; l.querySelector('.pv').hidden = ult; l.querySelector('.pr').hidden = !ult; l.querySelector('.px').hidden = ls.length <= 2;
      l.querySelector('.pv').oninput = () => { resto(); muda(); }; l.querySelector('.pf').onchange = e => { const nB = ls.slice(0, i).filter(x => x.querySelector('.pf').value === 'Boleto').length; l.querySelector('.pd').value = vencDe(e.target.value, nB); };
      l.querySelector('.px').onclick = () => { l.remove(); ligarParc(); resto(); muda(); }; }); };
  const montar = lista => { q('.pgparc').innerHTML = lista.map((x, i) => linha(x.f, i, x.v ?? '', x.d)).join(''); ligarParc(); resto(); };
  const abrirDiv = on => { q('.pgdiv').checked = on; q('.pgdivbox').hidden = !on; q('.pgf').classList.toggle('apagado', on); q('.pgvb').classList.toggle('apagado', on); };
  const mostraNB = () => { q('.pgnb').hidden = cond() !== 'Boleto'; q('.pgprz').hidden = cond() !== 'Boleto'; };
  q('.pgdiv').onchange = () => { abrirDiv(q('.pgdiv').checked); if (q('.pgdiv').checked && !qa('.parc').length) montar([{ f: 'Pix', v: '' }, { f: cond() === 'Boleto' ? 'Boleto' : 'Cartão' }]); muda(); };
  q('.pgfr').onchange = () => { q('.pgfrbox').hidden = !q('.pgfr').checked; resto(); muda(); }; q('.pgfrv').oninput = () => { resto(); muda(); };
  qa(`input[name=${px}fq]`).forEach(x => x.onchange = () => { resto(); muda(); });
  q('.pgadd').onclick = () => { const ls = qa('.parc'); if (ls.length >= 6) return toast('Até 6 parcelas'); q('.pgparc').insertAdjacentHTML('beforeend', linha(ls[ls.length - 1]?.querySelector('.pf').value || 'Boleto', ls.length)); ligarParc(); resto(); };
  qa('[data-nb]').forEach(b => b.onclick = () => { const n = +b.dataset.nb; qa('[data-nb]').forEach(x => x.classList.toggle('on', x === b));
    if (n === 1) { abrirDiv(false); q('.pgparc').innerHTML = ''; muda(); return; }
    const tot = total(), cada = tot ? Math.floor(tot / n * 100) / 100 : ''; abrirDiv(true); montar(Array.from({ length: n }, () => ({ f: 'Boleto', v: cada }))); muda(); });
  let pagoMexeu = false; q('.pgpago').onchange = () => { pagoMexeu = true; };
  const cpP = ligarContaPago(q('.pgpago'), q('.pgconta'), cond);
  qa(`input[name=${px}c]`).forEach(x => x.onchange = () => { cpP.forma(); mostraNB(); q('.pgv').value = vencPadrao(cond()); muda(); });
  qa('.pgprz [data-prz]').forEach(b => b.onclick = () => { q('.pgv').value = vencPadrao('Boleto', +b.dataset.prz); muda(); });
  mostraNB();
  // lê o que foi escolhido: condição (ex.: "2× Boleto", "Pix + Boleto"), vencimento final e os campos extras do pedido
  const ler = () => { const tot = total(), ls = qa('.parc'), div = q('.pgdiv').checked && ls.length > 1; let soma = 0;
    const parc = div ? ls.map((l, i) => { const ult = i === ls.length - 1, v = ult ? Math.round((tot - soma) * 100) / 100 : Math.round((+l.querySelector('.pv').value || 0) * 100) / 100; soma += v; return { forma: l.querySelector('.pf').value, valor: v, vencimento: l.querySelector('.pd').value || null }; }) : [];
    const fp = [...new Set(parc.map(x => x.forma))], f = frete();
    const condicao = div ? (fp.length === 1 ? `${parc.length}× ${fp[0]}` : fp.join(' + ')) : cond();
    return { ok: !div || parc.every(x => x.valor > 0), pago: q('.pgpago').checked, pagoConta: cpP.valor(), pediuNf: q('.pgnf').checked, condicao, forma: cond(), total: tot, vencimento: div ? parc.map(x => x.vencimento).filter(Boolean).sort().pop() || null : (q('.pgv').value || null), parcelas: parc, frete: f,
      extra: { ...(div ? { pagamentos: parc } : {}), ...(f.v ? { frete: f.v, frete_cobrado: f.cobrado } : {}) } }; };
  // repõe um pagamento guardado (encomenda)
  const preencher = g => { if (!g) return; const r = R.querySelector(`input[name=${px}c][value="${g.forma}"]`); if (r) r.checked = true; mostraNB(); if (g.vencimento) q('.pgv').value = g.vencimento; if (g.pago != null) { q('.pgpago').checked = !!g.pago; q('.pgpago').dispatchEvent(new Event('change')); pagoMexeu = true; } if (g.pediuNf) q('.pgnf').checked = true;
    if (g.frete?.v) { q('.pgfr').checked = true; q('.pgfrbox').hidden = false; q('.pgfrv').value = g.frete.v; const fq = R.querySelector(`input[name=${px}fq][value="${g.frete.cobrado ? 1 : 0}"]`); if (fq) fq.checked = true; }
    if (g.parcelas?.length > 1) { abrirDiv(true); montar(g.parcelas.map(x => ({ f: x.forma, v: x.valor, d: x.vencimento }))); } };
  return { total, ler, preencher, resto };
}

/* =================== reposição (contagem) =================== */
function stepper(cls, v, peq, attrs = '') { return `<div class="stp ${peq ? 'sm' : ''}"><button type="button" data-d="-1" aria-label="menos">−</button><input type="number" min="0" inputmode="numeric" class="${cls}" value="${v}" ${attrs}><button type="button" data-d="1" aria-label="mais">+</button></div>`; }
function ligarSteppers(raiz) {
  if (!raiz || raiz._stp) return; raiz._stp = true;
  raiz.addEventListener('click', e => { const b = e.target.closest('.stp button'); if (!b) return; const i = b.parentElement.querySelector('input');
    i.value = Math.max(0, (+i.value || 0) + +b.dataset.d); i.dispatchEvent(new Event('input', { bubbles: true })); });
  raiz.addEventListener('focusin', e => { if (e.target.matches('.stp input')) e.target.select(); });
}
// pedido para entrega: data, período e por onde veio; vira encomenda e entra na rota daquele dia como prioridade
const PERIODOS_ENT = { manha: 'Manhã', tarde: 'Tarde', dia_todo: 'Dia todo' }, ORIGENS = { whatsapp: 'WhatsApp', ligacao: 'Ligação', presencial: 'Presencial' };
const proxUtil = () => { let d = new Date(Date.now() + DIA); while (d.getDay() === 0) d = new Date(+d + DIA); return isoDe(d); };
function blocoEntrega(px, e = null) {
  return `<label class="chkcomp"><input type="checkbox" id="${px}Ent" ${e ? 'checked' : ''}> 📦 Pedido para entrega <small style="color:var(--mute)">(guarda o pedido; entra na rota do dia escolhido como prioridade)</small></label>
  <div class="divpag" id="${px}EntBox" ${e ? '' : 'hidden'}><div class="row" style="flex-wrap:wrap;gap:12px;align-items:flex-end">
   <div><label class="lb">Data da entrega</label><input type="date" id="${px}EntD" value="${e?.data || proxUtil()}" min="${hoje()}"></div>
   <div><label class="lb">Período</label><select id="${px}EntP">${Object.entries(PERIODOS_ENT).map(([k, n]) => `<option value="${k}" ${(e?.periodo || 'dia_todo') === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
   <div><label class="lb">Pedido feito por</label><div class="nbol">${Object.entries(ORIGENS).map(([k, n]) => `<button type="button" data-ori="${k}" class="${(e?.origem || 'whatsapp') === k ? 'on' : ''}">${n}</button>`).join('')}</div></div></div>
   <label class="lb">Observação da entrega</label><input id="${px}EntO" value="${esc(e?.obs || '')}" placeholder="Ex.: entregar com o gerente; levar maquininha" style="width:100%"></div>`;
}
function ligarEntrega(px, aoMudar = () => { }) {
  const chk = document.getElementById(px + 'Ent'), box = document.getElementById(px + 'EntBox');
  chk.onchange = () => { box.hidden = !chk.checked; aoMudar(chk.checked); };
  box.querySelectorAll('[data-ori]').forEach(b => b.onclick = () => box.querySelectorAll('[data-ori]').forEach(x => x.classList.toggle('on', x === b)));
  return { on: () => chk.checked, ler: () => ({ data: document.getElementById(px + 'EntD').value, periodo: document.getElementById(px + 'EntP').value, origem: box.querySelector('[data-ori].on')?.dataset.ori || 'whatsapp', obs: document.getElementById(px + 'EntO').value.trim() }) };
}
const entregaTxt = e => [e.origem ? ORIGENS[e.origem] : null, e.periodo && e.periodo !== 'dia_todo' ? PERIODOS_ENT[e.periodo].toLowerCase() : null].filter(Boolean).join(' · ');
// encomenda vale para o dia da rota quando não tem data ou a data já chegou
const encDoDia = (e, d) => !!e && (!e.data || e.data <= d);
async function salvarEncomenda(pdvId, obj) { const todas = { ...(S.base.regras.encomendas || {}), [pdvId]: { ...obj, em: new Date().toISOString(), por: S.eu.nome || '' } }; await db.salvarRegra('encomendas', todas); S.base.regras.encomendas = todas; }
async function apagarEncomenda(pdvId) { const todas = { ...(S.base.regras.encomendas || {}) }; if (!todas[pdvId]) return; delete todas[pdvId]; await db.salvarRegra('encomendas', todas).catch(() => { }); S.base.regras.encomendas = todas; }
// Pix: mostra a chave para passar ao cliente sempre que Pix estiver escolhido na tela
const chavePix = () => S.base?.regras?.pix_chave || '51999540937';
const caixaPix = () => `<div class="pixinfo" hidden>💠 Chave Pix: <b>${esc(chavePix())}</b> <button type="button" class="mini" data-copiapix>copiar</button><small style="color:var(--mute)"> · passe ao cliente</small></div>`;
function atualizaPix() { document.querySelectorAll('.pixinfo').forEach(el => { const sec = el.closest('section') || document; el.hidden = ![...sec.querySelectorAll('input[type=radio]:checked')].some(r => r.value === 'Pix') && ![...sec.querySelectorAll('select.pf')].some(x => x.value === 'Pix'); }); }
document.addEventListener('change', atualizaPix);
document.addEventListener('click', e => { const b = e.target.closest('[data-copiapix]'); if (!b) return; (navigator.clipboard?.writeText(chavePix()) || Promise.reject()).then(() => toast('Chave Pix copiada'), () => toast('Chave Pix: ' + chavePix())); });
// expositor de cada cliente: histórico (entregue na 1ª venda e trocas), para o custo de aquisição no financeiro
async function registrarExpositor(pdvId, expId, tipo) { const h = { ...(S.base.regras.expositores_hist || {}) }; h[pdvId] = [...(h[pdvId] || []), { expositor_id: expId, tipo, em: new Date().toISOString(), por: S.eu.nome || '' }];
  try { await db.salvarRegra('expositores_hist', h); S.base.regras.expositores_hist = h; } catch (e) { } }
function voltarDaRep() { const v = S.repVolta; S.repVolta = null; S.contando = null; if (v?.aba === 'pedidos') irPara('pedidos'); else if (v?.aba === 'abertura') irPara('abertura'); else if (v?.aba === 'perfil') abrirPerfil(v.id); else if (v?.aba === 'mapa') { S.sel = v.id; irPara('mapa'); } else irPara('rota'); }
async function telaReposicao() {
  const p = S.pdvs.find(x => x.id === S.contando);
  if (!p) { $('#main').innerHTML = '<section class="view on"><div class="empty">Escolha um cliente no <b>Dia de rota</b> para começar.</div></section>'; return; }
  $('#main').innerHTML = '<section class="view on"><div class="loading">Carregando a última contagem…</div></section>';
  let ant, dx, precos = {}; try { [dx, precos] = await Promise.all([db.ultimoDeixado(p.id), db.precosCliente(p.id).catch(() => ({}))]); ant = dx.por; } catch (e) { return erro(e); }
  // reabrindo uma reposição: volta com os números que foram lançados
  const re = S.reabrir && S.reabrir.pdvId === p.id ? S.reabrir : null, reC = re ? Object.fromEntries(re.contagens.map(c => [c.produto_id, c])) : {}, reB = re?.bonif || {};
  // encomenda feita antes (ex.: pelo WhatsApp): volta com o pedido e o pagamento guardados
  const enc = !re && (S.base.regras.encomendas || {})[p.id], rasc = !re && !enc && (S.base.regras.rascunhos_rep || {})[p.id], encL = enc?.linhas || rasc?.linhas || {};
  if (re) ant = Object.fromEntries(re.contagens.map(c => [c.produto_id, c.deixado_anterior]));
  const ex = expo(p.expositor_id), cons = p.condicao === 'Consignado';
  const preco = pr => Number(precos[pr.id] ?? pr.preco);
  const formaIni = re?.condicao && FORMAS.includes(re.condicao) ? re.condicao : FORMAS.includes(p.condicao) ? p.condicao : 'Boleto';
  let h = `<section class="view on"><div class="count"><div class="toolbar"><h2 style="font-family:var(--fh);margin:0">${esc(p.nome)}</h2><span class="badge">Expositor ${esc(ex.nome)} · ${ex.capacidade} un.</span>${re ? '<span class="badge" style="background:var(--bg-warn)">Reabrindo a reposição</span>' : ''}${enc ? `<span class="badge" style="background:var(--bg-ok)">📦 Encomenda de ${dstr(enc.em)}${enc.por ? ' · ' + esc(enc.por) : ''}</span>` : ''}</div>
  <div class="atalhos"><b>Atalhos do pedido</b>${KITS.map((k, i) => `<button class="mini" type="button" data-kit="${i}">+ ${k.n} <b class="kq" data-kq="${i}"></b></button>`).join('')}<span class="atsep"></span><button class="mini" type="button" id="kUlt">↻ Último pedido</button><button class="mini" type="button" id="kZerar">Zerar repor</button><button class="mini" type="button" id="kZerEnc">Zerar encontrados</button><button class="mini" type="button" id="kZerTudo">Zerar tudo</button></div>
  ${enc ? `<div class="esteira" style="margin-bottom:10px"><b>📦 Pedido para entrega${enc.data ? ' em ' + dstr(enc.data + 'T12:00') : ''}${entregaTxt(enc) ? ' · ' + esc(entregaTxt(enc)) : ''}${enc.obs ? ': ' + esc(enc.obs) : ''}.</b><p style="margin:4px 0 0">O pedido e o pagamento já estão preenchidos. Conte o expositor e toque em <b>Fechar reposição</b> para lançar e mandar ao Bling. <a href="#" id="encFora">já foi entregue por fora</a> · <a href="#" id="encDesc">descartar a encomenda</a></p></div>` : ''}
  <p style="color:var(--soft);margin-top:0">Conte o que tem de cada sabor no expositor, inclusive o que vai ser trocado. O sistema sugere quanto repor e calcula o sell-out.<br><small>Deixado: ${re ? 'o mesmo da reposição reaberta' : dx.fonte === 'contagem' ? `contagem de ${dstr(dx.em)}` : dx.fonte === 'pedido' ? `o que foi entregue no último pedido (${dstr(dx.em)}), pelo histórico` : 'sem histórico deste cliente'}${Object.keys(precos).length ? ' · preços combinados com o cliente aplicados' : ''}</small></p>
  ${rasc ? `<div class="esteira" style="margin-bottom:10px"><b>💾 Edição salva${rasc.em ? ' em ' + new Date(rasc.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}${rasc.por ? ' por ' + esc(rasc.por) : ''}.</b> A tela abriu como você deixou. <a href="#" id="rascDesc">Descartar e começar do zero</a></div>` : ''}
  <div id="ct" class="contagem">`;
  let l = '';
  S.base.produtos.forEach(pr => { if (pr.linha !== l) { l = pr.linha; h += `<div class="lingrp">${esc(l)}</div>`; }
    const a = ant[pr.id] ?? 0, rc = reC[pr.id];
    h += `<div class="lin" data-p="${pr.id}" data-ant="${a}" data-alvo="${alvo(ex.id, pr.id)}" data-pre="${preco(pr)}">
     <div class="sab"><b>${esc(pr.sabor)}</b><small>deixado: ${a}${precos[pr.id] != null ? ` · ${brl(preco(pr))}` : ''}</small></div>
     <div class="cel"><small>Encontrado</small>${stepper('enc', rc ? rc.encontrado : encL[pr.id]?.enc != null ? encL[pr.id].enc : a)}</div>
     <div class="cel"><small>Troca</small>${stepper('trc', rc ? rc.troca : encL[pr.id]?.trc || 0, true)}</div>
     <div class="cel"><small>Repor</small>${stepper('rep', rc ? Math.max(0, rc.reposto - rc.troca - (reB[pr.id] || 0)) : encL[pr.id] ? encL[pr.id].rep || 0 : 0, false, rc || enc || rasc ? 'data-mexeu="1"' : '')}</div>
     <div class="cel"><small>Bonificação</small>${stepper('bon', rc ? reB[pr.id] || 0 : encL[pr.id]?.bon || 0, true)}</div>
     <div class="res"><small>sell-out</small><b class="so">0</b><small class="val">—</small></div></div>`; });
  h += `</div><div class="panel totpanel"><div class="row" style="justify-content:space-between;flex-wrap:wrap;margin-top:12px"><div><b id="tUn">0 un.</b> a repor · sell-out <b id="tSo">0 un.</b> · trocas <b id="tTr">0</b> <small style="color:var(--mute)">(repostas sem cobrar)</small> · bonificação <b id="tBon">0</b> <small style="color:var(--mute)">(não cobra; sai do carro)</small></div><div style="font-family:var(--fh);font-size:24px" id="tVal">R$ 0,00</div></div>
  ${cons ? `<div class="esteira" style="margin-top:12px"><b>🤝 ${p.etapa === 'consignado' ? 'Acerto do consignado' : 'Cliente em consignado'}.</b><p>Cobra só o que foi vendido desde a última visita: <b id="tCons">R$ 0,00</b>.${p.etapa === 'consignado' ? ' Ao fechar, vira a primeira venda (vai para o Bling) e o cliente passa a comprar normalmente.' : ''}</p></div>` : ''}
  <h3 style="margin:14px 0 6px">Pagamento</h3>${blocoPag('rp', formaIni, re?.vencimento)}${caixaPix()}
  ${re ? '' : blocoEntrega('rp')}
  <label style="display:flex;gap:8px;align-items:center;margin-top:10px" id="rBlingL"><input type="checkbox" id="rBling" checked> Criar o pedido de venda no Bling</label>
  <div class="row" style="margin-top:12px;flex-wrap:wrap;gap:8px"><button class="btn" id="bVoltar">Voltar</button><button class="btn" id="bSalvarEd">💾 Salvar edição</button><button class="btn pri" id="fechar">Fechar reposição</button></div></div></div></section>`;
  $('#main').innerHTML = h;
  const linhas = () => [...document.querySelectorAll('#ct .lin[data-p]')];
  const kitsUsados = {};
  let pag = null, valItens = 0;
  const calc = () => { let un = 0, so = 0, tr = 0, val = 0, vc = 0, bo = 0;
    linhas().forEach(r => { const a = +r.dataset.ant, enc = r.querySelector('.enc').value, t = +r.querySelector('.trc').value || 0, pre = +r.dataset.pre;
      // repor = o que é vendido (cobrado); as trocas são repostas 1 a 1 sem cobrar e não entram aqui
      // Repor começa zerado (só a encomenda vem preenchida); a sugestão para completar o expositor aparece ao lado
      const sug = enc === '' ? 0 : Math.max(0, +r.dataset.alvo - +enc);
      const rep = +r.querySelector('.rep').value || 0, s = enc === '' ? null : Math.max(0, a - +enc);
      r.querySelector('.so').textContent = s === null ? '—' : s; r.querySelector('.val').innerHTML = rep ? 'repor ' + brl(rep * pre) : sug ? `<a href="#" data-sug="${sug}">sugestão ${sug}</a>` : '—';
      r.classList.toggle('vendeu', (s || 0) > 0);
      un += rep; so += s || 0; tr += t; val += rep * pre; vc += (s || 0) * pre; bo += +r.querySelector('.bon').value || 0; });
    if (cons) { val = vc; $('#tCons').textContent = brl(vc); }
    valItens = val; $('#tUn').textContent = un + ' un.'; $('#tSo').textContent = so + ' un.'; $('#tTr').textContent = tr; $('#tBon').textContent = bo + ' un.';
    const fr = pag ? pag.ler().frete : { v: 0 }; $('#tVal').textContent = brl(val + (fr.cobrado ? fr.v : 0)); pag?.resto(); return { un, so, tr, val, bo }; };
  $('#ct').addEventListener('input', e => { if (e.target.classList.contains('rep')) e.target.dataset.mexeu = 1; calc(); });
  $('#ct').addEventListener('click', e => { const a = e.target.closest('[data-sug]'); if (!a) return; e.preventDefault(); const i = a.closest('.lin').querySelector('.rep'); i.value = a.dataset.sug; i.dataset.mexeu = 1; calc(); });
  ligarSteppers($('#ct')); calc();
  document.querySelectorAll('[data-kit]').forEach(b => b.onclick = () => { const i = +b.dataset.kit, k = KITS[i];
    // primeiro toque num kit troca a sugestão daquela linha pelo kit; os próximos somam
    Object.entries(k.q).forEach(([cod, q]) => { const pr = S.base.produtos.find(x => x.bling_codigo === cod), r = pr && linhas().find(x => +x.dataset.p === pr.id); if (!r) return;
      const inp = r.querySelector('.rep'); inp.value = (kitsUsados[i] ? +inp.value || 0 : 0) + q; inp.dataset.mexeu = 1; });
    kitsUsados[i] = (kitsUsados[i] || 0) + 1; document.querySelector(`[data-kq="${i}"]`).textContent = '×' + kitsUsados[i]; calc(); });
  const zerar = cls => { linhas().forEach(r => cls.forEach(c => { const i = r.querySelector('.' + c); if (i) { i.value = 0; i.dataset.mexeu = 1; } })); if (cls.includes('rep')) Object.keys(kitsUsados).forEach(k => { delete kitsUsados[k]; document.querySelector(`[data-kq="${k}"]`).textContent = ''; }); calc(); };
  // atalho: copia para o "Repor" as quantidades do último pedido do cliente
  $('#kUlt').onclick = async () => { const b = $('#kUlt'); b.disabled = true; b.textContent = 'Buscando…';
    try { const u = await db.ultimoPedidoItens(p.id); b.disabled = false; b.textContent = '↻ Último pedido';
      if (!u) return toast('Este cliente ainda não tem pedidos'); if (!u.itens.length) return toast(`O último pedido (${dstr(u.criado_em)}) não tem itens detalhados`);
      linhas().forEach(r => { const i = r.querySelector('.rep'); i.value = 0; i.dataset.mexeu = 1; }); Object.keys(kitsUsados).forEach(k => { delete kitsUsados[k]; document.querySelector(`[data-kq="${k}"]`).textContent = ''; });
      let n = 0; u.itens.forEach(it => { const r = linhas().find(x => +x.dataset.p === it.produto_id); if (r) { const i = r.querySelector('.rep'); i.value = (+i.value || 0) + Math.round(+it.quantidade); n += Math.round(+it.quantidade); } });
      calc(); toast(`Copiado o pedido de ${dstr(u.criado_em)}: ${n} un. no Repor. Ajuste o que precisar.`);
    } catch (e) { b.disabled = false; b.textContent = '↻ Último pedido'; erro(e); } };
  $('#kZerar').onclick = () => zerar(['rep']); $('#kZerEnc').onclick = () => zerar(['enc']); $('#kZerTudo').onclick = () => zerar(['rep', 'enc', 'trc', 'bon']);
  pag = ligarPag('rp', () => valItens, () => calc()); pag.preencher(enc?.pag || rasc?.pag); if (nfCliente(p.id) && document.querySelector('.pgnf')) document.querySelector('.pgnf').checked = true; if ((enc || rasc) && (enc || rasc).bling === false && $('#rBling')) $('#rBling').checked = false; calc();
  // pedido para entrega: em vez de fechar, guarda como encomenda para o dia escolhido
  const ent = re ? null : ligarEntrega('rp', on => { $('#fechar').textContent = on ? '📦 Salvar para entrega' : 'Fechar reposição'; });
  atualizaPix();
  // entregue sem passar pela rota (outra pessoa levou, cliente buscou): tira da agenda, baixa o estoque e a próxima reposição conta a partir dessa venda
  if ($('#encFora')) $('#encFora').onclick = async e => { e.preventDefault(); const pid = enc?.pedido_id;
    if (!confirm('Marcar a entrega como feita por fora?\n\nO cliente sai da rota, o estoque do pedido sai do Bling e a próxima reposição passa a contar a partir desta venda.')) return;
    try { if (pid) await estoqueBling(pid, 'lancar'); await apagarEncomenda(p.id); await atualizarUm(p.id).catch(() => { }); toast(p.nome + ': entrega marcada como feita'); telaReposicao(); } catch (er) { erro(er); } };
  if ($('#encDesc')) $('#encDesc').onclick = async e => { e.preventDefault(); const todas = { ...(S.base.regras.encomendas || {}) }, pid = todas[p.id]?.pedido_id; delete todas[p.id];
    // pedido com nota autorizada ou já pago nunca é excluído junto: só a entrega sai da agenda
    const F = pid ? pedFin(pid) : {}, protegido = pid && (nfeOk(F.nfe) || F.pago);
    if (protegido) { if (!confirm('Este pedido já tem nota fiscal autorizada ou está pago: ele continua no app e no Bling. Tirar só a entrega da agenda?')) return; }
    else if (pid && !confirm('Descartar a entrega e excluir também o pedido já criado (no app e no Bling)?')) return;
    try { if (pid && !protegido) { try { await db.bling('excluir_pedido', { pedido_id: pid }); } catch (er) { if (!/não foi enviado|sem bling/i.test(er.message)) toast('Bling: ' + er.message); } await db.excluirPedido(pid, null); }
      await db.salvarRegra('encomendas', todas); S.base.regras.encomendas = todas; toast('Encomenda descartada'); telaReposicao(); } catch (er) { erro(er); } };
  // salvar edição: guarda o que está na tela sem fechar a reposição (na entrega agendada, atualiza a entrega e o pedido já criado)
  if ($('#rascDesc')) $('#rascDesc').onclick = async e => { e.preventDefault(); const t = { ...(S.base.regras.rascunhos_rep || {}) }; delete t[p.id]; await db.salvarRegra('rascunhos_rep', t).catch(() => { }); S.base.regras.rascunhos_rep = t; telaReposicao(); };
  $('#bSalvarEd').onclick = async () => {
    const g = pag.ler(), ln = {}, b = $('#bSalvarEd'); linhas().forEach(r => { const v = c => r.querySelector('.' + c).value, en = v('enc'); ln[r.dataset.p] = { rep: +v('rep') || 0, bon: +v('bon') || 0, trc: +v('trc') || 0, enc: en === '' ? null : +en }; });
    const pagE = { forma: g.forma, vencimento: g.vencimento, parcelas: g.parcelas, frete: g.frete, pago: g.pago, pediuNf: g.pediuNf }, mandar = $('#rBling')?.checked;
    b.disabled = true; b.textContent = 'Salvando…';
    try {
      if (re) { toast('Esta é uma reposição reaberta: use "Fechar reposição" para gravar'); }
      else if (enc) { const e = ent?.on() ? ent.ler() : {}; let txt = '';
        if (enc.pedido_id) { const itensE = linhas().map(r => ({ produto_id: +r.dataset.p, quantidade: +r.querySelector('.rep').value || 0, preco_unit: +r.dataset.pre, bonificado: +r.querySelector('.bon').value || 0 }));
          await db.editarPedido(enc.pedido_id, { itens: itensE, condicao: g.condicao, vencimento: g.vencimento }); await db.atualizarPedidoCampos(enc.pedido_id, { ...g.extra }).catch(() => { });
          if (enc.bling) { try { await db.bling('atualizar_pedido', { pedido_id: enc.pedido_id }); estoqueBling(enc.pedido_id, 'relancar'); txt = ' · pedido atualizado no Bling'; } catch (er) { txt = ' · Bling não atualizado: ' + er.message; } } }
        await salvarEncomenda(p.id, { ...enc, ...e, linhas: ln, pag: pagE, bling: mandar ?? enc.bling }); toast('Edição salva na entrega' + txt); }
      else { const t = { ...(S.base.regras.rascunhos_rep || {}), [p.id]: { linhas: ln, pag: pagE, bling: mandar, em: new Date().toISOString(), por: S.eu.nome || '' } };
        await db.salvarRegra('rascunhos_rep', t); S.base.regras.rascunhos_rep = t; toast('Edição salva: a reposição abre assim da próxima vez'); }
    } catch (er) { erro(er); }
    b.disabled = false; b.textContent = '💾 Salvar edição';
  };
  $('#bVoltar').onclick = () => { S.reabrir = null; voltarDaRep(); };
  $('#fechar').onclick = async () => {
    if (calc().val > 0 && !(await exigirFiscal(p.id))) return;
    const t = calc(), g = pag.ler(), pg = g.condicao, venc = g.vencimento, mandar = $('#rBling').checked;
    if (!g.ok) return toast('Cada parcela precisa ter valor, e a soma não pode passar do total');
    if (ent?.on()) { const e = ent.ler(), ln = {}; linhas().forEach(r => { const v = c => r.querySelector('.' + c).value, rp = +v('rep') || 0, bn = +v('bon') || 0, en = v('enc'), tr = +v('trc') || 0; ln[r.dataset.p] = { rep: rp, bon: bn, trc: tr, enc: en === '' ? null : +en }; });
      if (!Object.values(ln).some(x => x.rep || x.bon)) return toast('Coloque os itens do pedido em Repor'); if (!e.data) return toast('Escolha a data da entrega');
      $('#fechar').disabled = true;
      try { let pedId = enc?.pedido_id || null, blingTxt = '';
        // enviar ao Bling já agora (ex.: cliente quer a nota antes da entrega): cria o pedido sem visita; na entrega ele é aproveitado
        const itensE = linhas().map(r => ({ produto_id: +r.dataset.p, quantidade: +r.querySelector('.rep').value || 0, preco_unit: +r.dataset.pre, bonificado: +r.querySelector('.bon').value || 0 }));
        const t = calc();
        if (mandar) {
          if (pedId) { await db.editarPedido(pedId, { itens: itensE, condicao: g.condicao, vencimento: g.vencimento }); await db.atualizarPedidoCampos(pedId, { ...g.extra }).catch(() => { });
            try { await db.bling('atualizar_pedido', { pedido_id: pedId }); estoqueBling(pedId, 'relancar'); blingTxt = ' · pedido atualizado no Bling'; } catch (er) { blingTxt = ' · Bling não atualizado: ' + er.message; } }
          else { const ped = await db.criarPedidoEntrega({ pdvId: p.id, usuarioId: S.eu.id, itens: itensE, pedido: { tipo: cons ? 'reposicao_consignado' : 'reposicao', condicao: g.condicao, unidades: t.un, valor: g.total, pago_na_hora: false, vencimento: g.vencimento, ...g.extra } }); pedId = ped.id; }
        }
        await salvarEncomenda(p.id, { tipo: 'reposicao', linhas: ln, pag: { forma: g.forma, vencimento: g.vencimento, parcelas: g.parcelas, frete: g.frete, pago: g.pago, pediuNf: g.pediuNf }, bling: mandar, pedido_id: pedId, ...e });
        if (rasc) { const tr = { ...(S.base.regras.rascunhos_rep || {}) }; delete tr[p.id]; db.salvarRegra('rascunhos_rep', tr).catch(() => { }); S.base.regras.rascunhos_rep = tr; }
        toast(`📦 Entrega salva para ${dstr(e.data + 'T12:00')}: entra na rota desse dia${blingTxt}`); S.contando = null; voltarDaRep();
        setNfCliente(p.id, g.pediuNf);
        if (pedId && g.pediuNf) await salvarPedFin(pedId, { pediu_nf: true });
        if (mandar && pedId && !enc?.pedido_id) enviarAoBling(pedId, p.nome, false, false);
      } catch (er) { erro(er); $('#fechar').disabled = false; } return; }
    // reposto (físico) = vendido + trocas repostas; o pedido cobra só o vendido
    // bonificação: vai para o expositor (entra no reposto e sai do carro), mas não é cobrada
    const bonDe = r => +r.querySelector('.bon').value || 0;
    const contagens = linhas().map(r => ({ produto_id: +r.dataset.p, deixado_anterior: +r.dataset.ant, encontrado: +r.querySelector('.enc').value, troca: +r.querySelector('.trc').value || 0, reposto: (+r.querySelector('.rep').value || 0) + (+r.querySelector('.trc').value || 0) + bonDe(r) }));
    const itens = cons ? linhas().map(r => ({ produto_id: +r.dataset.p, quantidade: Math.max(0, +r.dataset.ant - +r.querySelector('.enc').value), preco_unit: +r.dataset.pre, bonificado: bonDe(r) }))
                       : linhas().map(r => ({ produto_id: +r.dataset.p, quantidade: +r.querySelector('.rep').value || 0, preco_unit: +r.dataset.pre, bonificado: bonDe(r) }));
    // entrega com nota fiscal já emitida: o pedido não deve mudar (só o encontrado é registrado)
    if (enc?.pedido_id && nfeOk(pedFin(enc.pedido_id).nfe)) {
      const a0 = JSON.stringify(Object.entries(enc.linhas || {}).map(([k, x]) => [+k, x.rep || 0, x.bon || 0]).filter(x => x[1] || x[2]).sort((a, b) => a[0] - b[0]));
      const a1 = JSON.stringify(itens.filter(i => i.quantidade || i.bonificado).map(i => [i.produto_id, i.quantidade, i.bonificado]).sort((a, b) => a[0] - b[0]));
      if (a0 !== a1 && !confirm('A nota fiscal deste pedido já foi emitida com outras quantidades.\n\nSe continuar, o pedido muda e fica diferente da nota. Para registrar só o encontrado, cancele e deixe o "Repor" como estava no pedido.\n\nContinuar mesmo assim?')) return;
    }
    $('#fechar').disabled = true;
    try {
      const pedidoNovo = { tipo: cons ? 'reposicao_consignado' : 'reposicao', condicao: pg, unidades: cons ? t.so : t.un, valor: g.total, pago_na_hora: pg === 'Dinheiro', vencimento: venc, ...g.extra };
      let reg, jaNoBling = false;
      if (enc?.pedido_id) { // pedido já criado (e talvez já no Bling) quando a entrega foi salva: aproveita, sem duplicar
        const v = await db.registrarReposicao({ pdvId: p.id, usuarioId: S.eu.id, contagens, itens, pedido: null });
        await db.atualizarPedidoCampos(enc.pedido_id, { visita_id: v.visita.id });
        const antes = JSON.stringify(Object.entries(enc.linhas || {}).map(([k, x]) => [+k, x.rep || 0, x.bon || 0]).filter(x => x[1] || x[2]).sort((a, b) => a[0] - b[0]));
        const agora = JSON.stringify(itens.filter(i => i.quantidade || i.bonificado).map(i => [i.produto_id, i.quantidade, i.bonificado]).sort((a, b) => a[0] - b[0]));
        await db.editarPedido(enc.pedido_id, { itens, condicao: pg, vencimento: venc }); await db.atualizarPedidoCampos(enc.pedido_id, { pago_na_hora: pg === 'Dinheiro', ...g.extra }).catch(() => { });
        reg = { visita: v.visita, pedido: { id: enc.pedido_id } }; jaNoBling = !!enc.bling;
        if (jaNoBling) (antes !== agora || enc.pag?.forma !== g.forma ? db.bling('atualizar_pedido', { pedido_id: enc.pedido_id }).then(() => toast('Pedido atualizado no Bling')).catch(er => toast('Pedido não atualizado no Bling: ' + er.message)) : Promise.resolve())
          .then(() => estoqueBling(enc.pedido_id, 'relancar')).then(() => estoqueBling(enc.pedido_id, 'lancar')); // entrega feita: agora sai do estoque
        if (jaNoBling && !g.pago) db.bling('contas_pedido', { pedido_id: enc.pedido_id }).then(c => salvarPedFin(enc.pedido_id, { contas: c.contas })).catch(er => toast('Conta a receber não lançada no Bling: ' + msgBling(er)));
        if (jaNoBling && g.pago) baixarNoBling(enc.pedido_id, g.pagoConta).then(({ falha }) => toast(falha.length ? 'Pagamento não baixado no Bling: veja o pedido' : 'Pagamento baixado no Bling ✓')).catch(er => toast('Baixa não feita: ' + msgBling(er)));
      } else reg = await db.registrarReposicao({ pdvId: p.id, usuarioId: S.eu.id, contagens, itens, pedido: pedidoNovo });
      if (enc) await apagarEncomenda(p.id);
      if (rasc) { const tr = { ...(S.base.regras.rascunhos_rep || {}) }; delete tr[p.id]; db.salvarRegra('rascunhos_rep', tr).catch(() => { }); S.base.regras.rascunhos_rep = tr; }
      let n = await db.carregarPdv(p.id), extra = '';
      const r = regraAval();
      if (n.etapa === 'avaliacao' && (n.aval_reposicoes || 0) >= r.reposicoes) {
        const novo = Number(n.aval_media) >= r.meta_minima_sellout ? 'ativo' : 'revisao';
        await db.atualizarPdv(p.id, { etapa: novo }); extra = novo === 'ativo' ? ' Avaliação concluída: virou cliente ativo.' : ' Avaliação abaixo da meta: foi para revisão comercial.';
      } else if (n.etapa === 'avaliacao') extra = ` Avaliação: ${n.aval_reposicoes} de ${r.reposicoes}.`;
      if (p.condicao !== g.forma && !cons && !g.parcelas.length) await db.atualizarPdv(p.id, { condicao: g.forma }).catch(() => { });
      if (p.etapa === 'consignado') await db.atualizarPdv(p.id, { condicao: g.forma, etapa: 'avaliacao', avaliacao_inicio: hojeISO(), etapa_motivo: 'Consignado efetivado: primeira venda' }).catch(() => { });
      S.reabrir = null; await recarregar(); await avaliarRisco(); toast('Reposição registrada.' + extra); voltarDaRep();
      setNfCliente(p.id, g.pediuNf);
      if (g.pediuNf && reg.pedido?.id) await salvarPedFin(reg.pedido.id, { pediu_nf: true });
      if (mandar && reg.pedido && !jaNoBling && (cons ? t.so : t.un) > 0) enviarAoBling(reg.pedido.id, p.nome, g.pago, true, g.pagoConta);
    } catch (e) { erro(e); $('#fechar').disabled = false; }
  };
}

/* =================== resumo do dia =================== */
async function telaResumo() {
  $('#main').innerHTML = '<section class="view on"><div class="loading">Carregando…</div></section>';
  const ini = new Date(); ini.setHours(0, 0, 0, 0);
  let peds, trocas; try { [peds, trocas] = await Promise.all([db.carregarPedidosDesde(ini.toISOString()), db.carregarTrocas(28)]); } catch (e) { return erro(e); }
  const rep = peds.filter(o => o.tipo !== 'abertura');
  const tot = rep.reduce((a, o) => a + Number(o.valor), 0), rec = rep.filter(o => o.pago_na_hora).reduce((a, o) => a + Number(o.valor), 0);
  const trHoje = trocas.filter(t => new Date(t.visitas.em) >= ini).reduce((a, t) => a + t.troca, 0);
  const unHoje = rep.reduce((a, o) => a + o.unidades, 0);
  const porProd = {}; trocas.forEach(t => porProd[t.produto_id] = (porProd[t.produto_id] || 0) + t.troca);
  const totTr = Object.values(porProd).reduce((a, b) => a + b, 0);
  const so4 = Object.values(S.sellouts).flat().filter(s => new Date(s.em) >= Date.now() - 28 * DIA).reduce((a, s) => a + s.sellout, 0);
  const taxa = so4 + totTr ? totTr / (so4 + totTr) * 100 : 0, meta = Number(S.base.regras.meta_troca_pct || 3);
  const ps = S.base.produtos.map(p => ({ n: p.sabor, l: p.linha, v: porProd[p.id] || 0 })).sort((a, b) => b.v - a.v), mx = Math.max(1, ps[0]?.v || 0);
  const porPdv = {}; trocas.forEach(t => porPdv[t.visitas.pdv_id] = (porPdv[t.visitas.pdv_id] || 0) + t.troca);
  const top = Object.entries(porPdv).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, v]) => ({ n: (S.pdvs.find(p => p.id === id) || {}).nome || '—', v }));
  $('#main').innerHTML = `<section class="view on"><div class="tablewrap"><div class="tiles" style="margin-bottom:14px">
  <div class="tile hi"><small>Reposições hoje</small><b>${rep.length}</b></div><div class="tile"><small>Total vendido</small><b>${brl(tot)}</b></div>
  <div class="tile"><small>Recebido na hora</small><b>${brl(rec)}</b></div><div class="tile"><small>A receber</small><b>${brl(tot - rec)}</b></div>
  <div class="tile"><small>Trocas hoje</small><b>${trHoje} un.</b><small>${unHoje ? dec(trHoje / unHoje * 100) + '% do reposto' : '—'}</small></div>
  <div class="tile" style="background:${taxa > meta ? 'var(--bg-bad)' : '#DCEBDF'}"><small>Taxa de troca · 4 semanas</small><b>${dec(taxa)}%</b><small>${taxa > meta ? 'acima' : 'dentro'} da meta de ${meta}%</small></div></div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;margin-bottom:14px">
  <div class="panel"><h3>Trocas por sabor · 4 semanas</h3><div class="bars">${ps.map(x => `<div class="bar"><span>${esc(x.n)} <small style="color:var(--mute)">· ${esc(x.l.split(' ')[0])}</small></span><div class="tr"><div class="fl" style="width:${x.v / mx * 100}%;background:${x.l.startsWith('Cookie') ? '#B8402A' : x.l.startsWith('Palha') ? '#D08A3C' : '#18181B'}"></div></div><b>${x.v}</b></div>`).join('')}</div></div>
  <div class="panel"><h3>PDVs com mais troca · 4 semanas</h3><div class="bars">${top.map(x => `<div class="bar" style="grid-template-columns:1fr 50px"><span>${esc(x.n)}</span><b>${x.v} un.</b></div>`).join('') || '<span style="color:var(--mute)">Sem trocas</span>'}</div></div></div>
  <table><tr><th>Pedido</th><th>Tipo</th><th>PDV</th><th>Unidades</th><th>Valor</th><th>Pagamento</th><th>Situação</th><th>Bling</th><th></th></tr>${peds.map(o => `<tr><td>#${o.numero}</td><td>${o.tipo === 'abertura' ? 'Abertura' : o.tipo === 'reposicao_consignado' ? 'Reposição (consignado)' : 'Reposição'}</td><td>${esc(o.pdvs?.nome)}</td><td>${o.unidades}</td><td>${brl(o.valor)}</td><td>${esc(o.condicao)}</td><td>${o.pago_na_hora ? 'Pago' : 'A receber' + (o.vencimento ? ' · ' + dstr(o.vencimento + 'T12:00') : '')}</td><td>${esc(o.bling_status)}${o.bling_pedido_id ? ' · nº ' + esc(o.bling_pedido_id) : ''}</td><td><button class="mini" data-exped="${o.id}" style="color:var(--t-bad)">excluir</button></td></tr>`).join('') || '<tr><td colspan="9" class="empty">Nenhum pedido hoje.</td></tr>'}</table></div></section>`;
  document.querySelectorAll('[data-exped]').forEach(b => b.onclick = () => { const o = peds.find(x => x.id === b.dataset.exped);
    modal(`<h3>Excluir o pedido #${o.numero}?</h3><p style="color:var(--soft)">${esc(o.pdvs?.nome || '')} · ${brl(o.valor)}. Apaga de vez o pedido, os itens${o.visita_id ? ', a visita e a contagem (sell-out e trocas) dessa reposição' : ''}. Não dá para desfazer.</p>${o.bling_id ? `<p style="color:var(--car-d);font-size:13px">Esse pedido também está no Bling (nº ${esc(o.bling_pedido_id || o.bling_id)}). Exclua ou cancele lá também, senão ele pode voltar na próxima sincronização.</p>` : ''}<div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="xpOk" style="background:#7A2414;border-color:var(--t-bad)">Excluir de vez</button></div>`);
    $('#xpOk').onclick = async () => { try { await db.excluirPedido(o.id, o.visita_id); fecharModal(); PV.dados = null; toast(`Pedido #${o.numero} excluído`); telaResumo(); } catch (e) { fecharModal(); erro(e); } }; });
}

/* =================== campos reutilizáveis =================== */
const perList = p => String(p.janela_periodo || '').split(',').filter(k => PERIODOS[k]); // um ou mais períodos (ex.: 'manha,noite')
const DIAS_SEM = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'], PERIODOS = { manha: 'Manhã', tarde: 'Tarde', noite: 'Noite', dia_todo: 'Dia todo' };
function campoJanela(id, p) { const ds = p.janela_dias || [];
  return `<div class="janela" id="${id}"><div class="jdias">${DIAS_SEM.map((d, i) => `<label class="${ds.includes(i) ? 'on' : ''}"><input type="checkbox" value="${i}" ${ds.includes(i) ? 'checked' : ''}>${d}</label>`).join('')}</div>
   <div class="jper">${Object.entries(PERIODOS).map(([k, n]) => { const on = perList(p).includes(k); return `<label class="${on ? 'on' : ''}"><input type="checkbox" value="${k}" ${on ? 'checked' : ''}>${n}</label>`; }).join('')}</div>
   <label class="jdono"><input type="checkbox" ${p.precisa_dono === false ? '' : 'checked'}> Precisa do dono presente</label></div>`; }
function ligarJanela(id) { const el = document.getElementById(id); if (!el) return; el.querySelectorAll('.jdias input, .jper input').forEach(i => i.onchange = () => {
    // "Dia todo" exclui os outros períodos (e vice-versa); manhã, tarde e noite combinam entre si
    if (i.closest('.jper') && i.checked) el.querySelectorAll('.jper input').forEach(o => { if (o !== i && (i.value === 'dia_todo' || o.value === 'dia_todo')) o.checked = false; });
    el.querySelectorAll('.jdias label, .jper label').forEach(l => l.classList.toggle('on', l.querySelector('input').checked)); }); }
function lerJanela(id) { const el = document.getElementById(id); if (!el) return {}; const dias = [...el.querySelectorAll('.jdias input:checked')].map(i => +i.value), per = [...el.querySelectorAll('.jper input:checked')].map(i => i.value).join(',') || null;
  return { janela_dias: dias.length ? dias : null, janela_periodo: per, precisa_dono: el.querySelector('.jdono input').checked }; }
const janelaTxt = p => { const ds = (p.janela_dias || []).slice().sort(), dt = ds.length === 6 && !ds.includes(0) ? 'Seg a Sáb' : ds.length === 7 ? 'Todos os dias' : ds.map(i => DIAS_SEM[i]).join(', '); return [dt, perList(p).map(k => PERIODOS[k]).join(' e '), p.precisa_dono === false ? 'qualquer responsável' : (ds.length || p.janela_periodo) ? 'com o dono' : ''].filter(Boolean).join(' · '); };
const CARGOS = ['Dono', 'Gerente', 'Funcionário'];
function campoCanal(id, valor) {
  const custom = valor && !CANAIS.includes(valor);
  return `<select id="${id}">${CANAIS.map(c => `<option ${(c === valor || (custom && c === 'Outro')) ? 'selected' : ''}>${c}</option>`).join('')}</select>
  <input id="${id}Outro" placeholder="Descreva o canal (ex.: Bar, Academia, Hotel)" value="${custom ? esc(valor) : ''}" style="margin-top:6px;width:100%;display:${custom || valor === 'Outro' ? 'block' : 'none'}">`;
}
function ligarCanal(id) { const s = $('#' + id); if (s) s.onchange = () => { $('#' + id + 'Outro').style.display = s.value === 'Outro' ? 'block' : 'none'; if (s.value === 'Outro') $('#' + id + 'Outro').focus(); }; }
const lerCanal = id => $('#' + id).value === 'Outro' ? ($('#' + id + 'Outro').value.trim() || 'Outro') : $('#' + id).value;
const campoPot = (id, v = 3) => `<select id="${id}">${[1, 2, 3, 4, 5].map(x => `<option ${x === (v || 3) ? 'selected' : ''}>${x}</option>`).join('')}</select>`;
function campoEmpresa(pre, p = {}) {
  return `<div class="row"><div style="flex:1"><label>CNPJ</label><div class="row" style="gap:6px"><input id="${pre}Cnpj" inputmode="numeric" value="${esc(p.cnpj || '')}" style="flex:1"><button class="btn" type="button" id="${pre}BuscaCnpj" title="Preencher pelo CNPJ">Buscar</button></div></div><div style="flex:1"><label>Razão social</label><input id="${pre}Razao" value="${esc(p.razao_social || '')}"></div></div>
   <div class="row"><div style="flex:1"><label>Inscrição estadual</label><input id="${pre}Ie" inputmode="numeric" value="${esc(p.ie || '')}" placeholder="vem do CNPJ"></div>
    <div style="flex:1"><label>Contribuinte do ICMS</label><select id="${pre}Contrib"><option value="">—</option><option value="1" ${+p.contribuinte_icms === 1 ? 'selected' : ''}>Sim (tem IE)</option><option value="2" ${+p.contribuinte_icms === 2 ? 'selected' : ''}>Isento</option><option value="9" ${+p.contribuinte_icms === 9 ? 'selected' : ''}>Não contribuinte</option></select></div></div>
   <small id="${pre}Fisc" style="display:block;color:var(--mute);margin-top:4px">${p.regime_tributario ? 'Regime: <b>' + esc(p.regime_tributario) + '</b>' : ''}</small><input type="hidden" id="${pre}Regime" value="${esc(p.regime_tributario || '')}">`;
}
function ligarEmpresa(pre, nomeId) {
  const b = $('#' + pre + 'BuscaCnpj'); if (!b) return;
  b.onclick = async () => { const c = soDig($('#' + pre + 'Cnpj').value); if (c.length !== 14) return toast('CNPJ precisa ter 14 números');
    b.disabled = true; b.textContent = '…';
    try {
      // Receita + inscrição estadual (pelo servidor); se o servidor ainda não tiver essa ação, só a Receita (BrasilAPI), sem IE
      let j = null; try { j = await db.bling('consultar_cnpj', { cnpj: c }); } catch (e) { if (!/desconhecida|unknown/i.test(e.message)) console.warn(e); }
      if (!j) { const r = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + c); if (!r.ok) throw new Error('CNPJ não encontrado'); j = await r.json(); j.regime_tributario = j.opcao_pelo_mei ? 'MEI' : j.opcao_pelo_simples ? 'Simples Nacional' : 'Regime normal'; }
      $('#' + pre + 'Razao').value = j.razao_social || ''; if (nomeId && !$('#' + nomeId).value) $('#' + nomeId).value = j.nome_fantasia || j.razao_social || '';
      if ($('#' + pre + 'Ie')) { $('#' + pre + 'Ie').value = j.ie || ''; if (j.contribuinte_icms) $('#' + pre + 'Contrib').value = String(j.contribuinte_icms); $('#' + pre + 'Regime').value = j.regime_tributario || '';
        $('#' + pre + 'Fisc').innerHTML = [j.regime_tributario && 'Regime: <b>' + esc(j.regime_tributario) + '</b>', j.ie ? `IE <b>${esc(j.ie)}</b> ativa → contribuinte do ICMS` : j.ie_situacao === 'inativa' ? '⚠️ IE inativa → não contribuinte' : j.ie_situacao === 'sem IE' ? 'Sem inscrição estadual → não contribuinte' : 'IE não consultada: confira no Sintegra', j.atividade && esc(j.atividade)].filter(Boolean).join(' · '); }
      document.dispatchEvent(new CustomEvent('cnpj-encontrado', { detail: { ...j, _pre: pre } }));
      toast('Dados do CNPJ preenchidos' + (j.descricao_situacao_cadastral && !/ATIVA/i.test(j.descricao_situacao_cadastral) ? ' · situação: ' + j.descricao_situacao_cadastral : '')); }
    catch (e) { toast(e.message); } b.disabled = false; b.textContent = 'Buscar'; };
}
const lerEmpresa = pre => { const o = { cnpj: soDig($('#' + pre + 'Cnpj').value) || null, razao_social: $('#' + pre + 'Razao').value.trim() || null };
  // dados fiscais só entram se preenchidos (sem o 037_dados_fiscais.sql as colunas não existem)
  const ie = $('#' + pre + 'Ie') ? soDig($('#' + pre + 'Ie').value) : '', ct = $('#' + pre + 'Contrib')?.value, rg = $('#' + pre + 'Regime')?.value;
  if (ie) o.ie = ie; if (ct) o.contribuinte_icms = +ct; if (rg) o.regime_tributario = rg; return o; };

/* ---------- venda só com cadastro fiscal completo (o Bling precisa para pedido e nota) ---------- */
const cnpjValido = v => { const c = soDig(v); if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const dv = n => { let s = 0, w = n - 7; for (let i = 0; i < n; i++) { s += +c[i] * w--; if (w < 2) w = 9; } const r = s % 11; return r < 2 ? 0 : 11 - r; }; return dv(12) === +c[12] && dv(13) === +c[13]; };
function faltasFiscais(p) {
  if (!p || p.consumidor_final) return [];
  const sp = separarRua(p), f = [];
  if (!cnpjValido(p.cnpj)) f.push('CNPJ'); if (!String(p.razao_social || '').trim()) f.push('razão social');
  if (!String(sp.rua || '').trim()) f.push('rua'); if (!p.bairro) f.push('bairro'); if (!p.cidade) f.push('cidade'); if (!p.uf) f.push('UF'); if (soDig(p.cep || '').length !== 8) f.push('CEP');
  return f;
}
// popup obrigatório: só segue para a venda com tudo preenchido; ao salvar, o cadastro do cliente no Bling é completado também
function cadastroFiscal(p) {
  return new Promise(resolve => {
    const sp = separarRua(p), falta = faltasFiscais(p);
    modal(`<h3>Complete o cadastro de ${esc(p.nome)} para lançar a venda</h3>
     <p style="color:var(--soft);margin-top:0">O Bling precisa do CNPJ e do endereço completo do negócio para aceitar o pedido e a nota. Falta: <b>${esc(falta.join(', '))}</b>.</p>
     ${campoEmpresa('fx', p)}
     <div class="row"><div style="flex:3"><label>Rua</label><input id="fxRua" value="${esc(sp.rua || '')}"></div><div style="flex:1"><label>Número</label><input id="fxNum" value="${esc(sp.num || '')}" placeholder="S/N"></div></div>
     <div class="row"><div style="flex:2"><label>Bairro</label><input id="fxBai" value="${esc(p.bairro || '')}"></div><div style="flex:2"><label>Cidade</label><input id="fxCid" value="${esc(p.cidade || '')}"></div><div style="flex:.8"><label>UF</label><input id="fxUf" maxlength="2" value="${esc(p.uf || 'RS')}"></div></div>
     <div class="row"><div style="flex:1"><label>CEP</label><input id="fxCep" inputmode="numeric" value="${esc(p.cep || '')}" placeholder="00000-000"></div><div style="flex:2"></div></div>
     <small style="color:var(--mute)">Dica: toque em <b>Buscar</b> no CNPJ que razão social, endereço e número vêm da Receita. Sem número, deixe em branco que vai como S/N.</small>
     <p class="msg" id="fxMsg"></p>
     <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" id="fxNao">Agora não</button><button class="btn pri" id="fxOk">Salvar e continuar</button></div>`);
    ligarEmpresa('fx');
    const pore = a => { const s = (id, v) => { if (v) $('#' + id).value = v; }; s('fxRua', a.rua); if (a.num != null && a.num !== '') $('#fxNum').value = a.num; s('fxBai', a.bairro); s('fxCid', a.cidade); s('fxUf', a.uf); s('fxCep', a.cep); };
    const ouvir = e => { if (!$('#fxRua')) return; const j = e.detail; pore({ rua: abreviarRua([j.descricao_tipo_de_logradouro, j.logradouro].filter(Boolean).join(' ')), num: j.numero && j.numero !== 'S/N' ? j.numero : '', bairro: j.bairro, cidade: j.municipio ? j.municipio.toLowerCase().replace(/(^|\s)\S/g, x => x.toUpperCase()) : '', uf: j.uf, cep: j.cep ? String(j.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2') : '' }); };
    document.addEventListener('cnpj-encontrado', ouvir);
    // sem CEP: procura pela rua/cidade ou pela localização do ponto
    if (soDig(p.cep || '').length !== 8) { $('#fxCep').placeholder = 'procurando o CEP…'; garantirCep(p.id).then(c => { if (c && $('#fxCep') && !soDig($('#fxCep').value)) $('#fxCep').value = c; if ($('#fxCep')) $('#fxCep').placeholder = '00000-000'; }); }
    $('#fxCep').addEventListener('input', async () => { const c = soDig($('#fxCep').value); if (c.length !== 8) return; $('#fxCep').value = c.slice(0, 5) + '-' + c.slice(5);
      try { const j = await (await fetch('https://brasilapi.com.br/api/cep/v2/' + c)).json(); if (j.street || j.city) pore({ rua: j.street ? abreviarRua(j.street) : null, bairro: j.neighborhood, cidade: j.city, uf: j.state }); } catch { } });
    const sair = ok => { document.removeEventListener('cnpj-encontrado', ouvir); fecharModal(); resolve(ok); };
    $('#fxNao').onclick = () => { sair(false); toast('Venda não lançada: o cadastro do cliente está incompleto'); };
    $('#fxOk').onclick = async () => {
      const v = id => $('#' + id).value.trim(), emp = lerEmpresa('fx'), rua = v('fxRua'), num = v('fxNum'), bai = v('fxBai'), cid = v('fxCid'), uf = v('fxUf').toUpperCase(), cep = soDig(v('fxCep'));
      const fal = [!cnpjValido(emp.cnpj) && 'CNPJ válido', !emp.razao_social && 'razão social', !rua && 'rua', !bai && 'bairro', !cid && 'cidade', uf.length !== 2 && 'UF', cep.length !== 8 && 'CEP'].filter(Boolean);
      if (fal.length) return $('#fxMsg').innerHTML = 'Preencha: ' + esc(fal.join(', ')) + '.';
      $('#fxOk').disabled = true; $('#fxOk').textContent = 'Salvando…';
      try {
        const nn = num || 'S/N'; await db.atualizarPdv(p.id, { ...emp, endereco: rua + ', ' + nn, numero: nn, bairro: bai, cidade: cid, uf, cep: cep.slice(0, 5) + '-' + cep.slice(5) }); await atualizarUm(p.id);
        try { await db.bling('sincronizar_cliente', { pdv_id: p.id }); } catch (e) { if (!/desconhecida/.test(e.message)) toast('Bling: ' + e.message); }
        toast('Cadastro completo ✓'); sair(true);
      } catch (e) { $('#fxOk').disabled = false; $('#fxOk').textContent = 'Salvar e continuar'; $('#fxMsg').innerHTML = 'Erro: ' + esc(e.message); }
    };
  });
}
async function exigirFiscal(id) { const p = S.pdvs.find(x => x.id === id); if (!p || !faltasFiscais(p).length) return true; return cadastroFiscal(p); }

/* ---------- depois de uma visita de prospecção: cadastrar o contato e completar os dados do negócio ---------- */
function completarCadastro(p, depois, semContato) {
  const fim = () => { try { depois && depois(); } catch (e) { erro(e); } };
  const c = S.contatos.find(x => x.id === p.contato_id);
  modal(`<h3>Completar cadastro · ${esc(p.nome)}</h3><p style="color:var(--soft);margin-top:0">Aproveite a visita para registrar quem atende e os dados do negócio. Dá para pular.</p>
   ${semContato ? '' : `<div class="sect" style="margin-top:6px"><h3>Contato</h3>
   ${c ? `<p style="margin:2px 0 6px">Principal hoje: <b>${esc(c.nome)}</b>${c.cargo ? ' (' + esc(c.cargo) + ')' : ''}${c.telefone ? ' · ' + esc(c.telefone) : ''}<br><small style="color:var(--mute)">Preencha abaixo só se quiser adicionar outra pessoa.</small></p>` : ''}
   <div class="row"><div style="flex:1"><label>Nome</label><input id="ccNome" placeholder="Com quem falou"></div><div style="flex:1"><label>Cargo</label><select id="ccCargo">${CARGOS.map(x => `<option>${x}</option>`).join('')}</select></div></div>
   <div class="row"><div style="flex:1"><label>Telefone / WhatsApp</label><input id="ccTel" inputmode="tel"></div><div style="flex:1"><label>E-mail</label><input id="ccEmail" inputmode="email"></div></div>
   <label class="chkbox" style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="ccComp" style="width:auto" ${c ? '' : 'checked'}> É quem decide a compra (vira o contato principal)</label></div>`}
   <div class="sect"><h3>Detalhes do negócio</h3>
   <label>Canal</label>${campoCanal('ccCanal', p.canal || 'Minimercado')}
   <div class="row"><div style="flex:2"><label>Endereço</label><input id="ccEnd" value="${esc(p.endereco || '')}"></div><div style="flex:1"><label>Bairro</label><input id="ccBairro" value="${esc(p.bairro || '')}"></div></div>
   <div class="row"><div style="flex:1"><label>Classe</label><select id="ccClasse"><option value="">—</option>${['A', 'B', 'C', 'D'].map(k => `<option ${p.classe === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div><div style="flex:1"><label>Fornecedor atual</label><input id="ccForn" value="${esc(p.fornecedor_atual || '')}"></div></div>
   <label>Horário de atendimento</label>${campoJanela('ccJ', p)}
   <label>Observação</label><textarea id="ccObs" rows="2">${esc(p.observacao || '')}</textarea></div>
   <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" id="ccPula">Pular</button><button class="btn pri" id="ccOk">Salvar</button></div>`);
  ligarCanal('ccCanal'); ligarJanela('ccJ');
  $('#ccPula').onclick = () => { fecharModal(); fim(); };
  $('#ccOk').onclick = async () => { $('#ccOk').disabled = true;
    try {
      const patch = { canal: lerCanal('ccCanal'), endereco: $('#ccEnd').value.trim() || null, bairro: $('#ccBairro').value.trim() || null, classe: $('#ccClasse').value || null, fornecedor_atual: $('#ccForn').value.trim() || null, observacao: $('#ccObs').value.trim() || null, ...lerJanela('ccJ') };
      if (!semContato) { const nome = $('#ccNome').value.trim(), tel = $('#ccTel').value.trim(), email = $('#ccEmail').value.trim(), comp = $('#ccComp').checked;
        if (nome || tel) { const id = await obterContato({ nome, telefone: tel, whatsapp: tel, email, cargo: $('#ccCargo').value, empresa: p.nome, comprador: comp });
          if (id && id !== p.contato_id) { if (!p.contato_id || comp) { patch.contato_id = id; if (p.contato_id) await db.vincularContato(p.id, p.contato_id).catch(() => {}); } else await db.vincularContato(p.id, id).catch(() => {}); } } }
      await db.atualizarPdv(p.id, patch); await atualizarUm(p.id); fecharModal(); toast('Cadastro atualizado'); fim();
    } catch (e) { $('#ccOk').disabled = false; erro(/janela_|precisa_dono/.test(e.message) ? new Error('Rode o SQL 018 no Supabase para salvar a janela de atendimento') : e); } };
}
// mapeado que não faz sentido: some do mapa e do cadastro
function excluirDoMapa(p, depois) {
  modal(`<h3>Excluir ${esc(p.nome)} do mapa?</h3><p style="color:var(--soft)">O ponto sai do mapa e do cadastro. Use para mapeados que não são ponto de venda para vocês.</p><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="exmOk">Excluir</button></div>`);
  $('#exmOk').onclick = async () => { $('#exmOk').disabled = true;
    // com histórico (visita, contato, tarefa), não apaga, para não perder o registro: marca como estabelecimento fechado, que também some do mapa
    const temHist = p.ultima_prospeccao || p.ultima_visita || p.contato_id || p.acao_data;
    try { if (temHist) throw new Error('historico'); await db.excluirPdv(p.id); S.pdvs = S.pdvs.filter(x => x.id !== p.id); toast('Excluído do mapa'); }
    catch (e) {
      try { await db.atualizarPdv(p.id, { etapa: 'fechado' }); await atualizarUm(p.id); toast('Tinha histórico: marquei como estabelecimento fechado (some do mapa)'); } catch (e2) { fecharModal(); return erro(e2); } }
    fecharModal(); depois && depois(); };
}

/* ---------- visita rápida + comentário depois ---------- */
async function visitaRapida(p, depois) {
  try { const v = await db.registrarVisita(p.id, 'prospeccao', null, S.eu.id);
    if (p.etapa === 'mapeado') await db.atualizarPdv(p.id, { etapa: 'visitado' });
    S.ultimaVisita = { pdvId: p.id, id: v.id, em: new Date() }; await atualizarUm(p.id); toast('Visita registrada'); completarCadastro(S.pdvs.find(x => x.id === p.id) || p, depois); } catch (e) { erro(e); }
}
function caixaComentario(p) {
  const u = S.ultimaVisita; if (!u || u.pdvId !== p.id) return '';
  return `<div class="esteira" style="background:var(--bg-info);border-color:#C9D7EA"><b>Visita registrada às ${u.em.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</b>
  <textarea id="vCom" rows="2" placeholder="Comentário da visita (opcional): com quem falou, objeções, próximo passo…" style="width:100%;margin-top:6px">${esc(u.obs || '')}</textarea>
  <div class="row" style="justify-content:flex-end;margin-top:6px"><button class="btn" id="vComOk">${u.obs ? 'Atualizar comentário' : 'Salvar comentário'}</button></div></div>`;
}
function ligarComentario(depois) {
  const b = $('#vComOk'); if (!b) return;
  b.onclick = async () => { const u = S.ultimaVisita, t = $('#vCom').value.trim(); try { await db.atualizarVisita(u.id, { observacao: t || null }); u.obs = t; toast('Comentário salvo'); depois && depois(); } catch (e) { erro(e); } };
}

/* =================== contatos, duplicidade e perfil =================== */
const norm = s => semAcento(String(s || '')).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const soDig = s => String(s || '').replace(/\D/g, '');
function duplicado(nome, lat, lng, ignorar) {
  const n = norm(nome);
  return S.pdvs.find(p => p.id !== ignorar && ((n && norm(p.nome) === n) || (lat && p.lat && Math.abs(p.lat - lat) < 0.0003 && Math.abs(p.lng - lng) < 0.0003)));
}
function acharContato({ nome, telefone, whatsapp, email }, ignorar) {
  const tels = [telefone, whatsapp].map(soDig).filter(t => t.length >= 8).map(t => t.slice(-8));
  const e = (email || '').toLowerCase().trim(), n = norm(nome);
  return S.contatos.find(c => c.id !== ignorar && (tels.some(t => soDig(c.telefone).endsWith(t) || soDig(c.whatsapp).endsWith(t)) || (e && (c.email || '').toLowerCase().trim() === e) || (n && norm(c.nome) === n)));
}
async function obterContato(dados) {
  if (!dados.nome && !dados.telefone) return null;
  const achado = acharContato(dados); if (achado) { toast(`Contato ${achado.nome} já existia e foi vinculado`); return achado.id; }
  const c = await db.criarContato({ ...(dados.comprador ? { comprador: true } : {}), nome: dados.nome || dados.telefone, empresa: dados.empresa || null, cargo: dados.cargo || null, telefone: dados.telefone || null, whatsapp: dados.whatsapp || null, email: dados.email || null, cnpj: dados.cnpj || null, observacao: dados.observacao || null, criado_por: S.eu.id });
  S.contatos.push(c); return c.id;
}
function campoContato() {
  return `<details style="margin-top:10px;background:var(--sand);border-radius:10px;padding:8px 10px"><summary style="cursor:pointer;font-weight:700;font-size:13px">Contato (responsável)</summary>
  <label>Contato já cadastrado <small style="color:var(--mute)">(pesquise pelo nome ou telefone; em branco = novo contato)</small></label><div class="mbusca"><input id="kBusca" placeholder="Digite o nome ou o telefone…" autocomplete="off"><div class="sugs" id="kSugs"></div></div><input type="hidden" id="kSel">
  <div class="row"><div style="flex:1"><label>Nome</label><input id="kNome"></div><div style="flex:1"><label>Cargo</label><select id="kCargo"><option value="">—</option>${CARGOS.map(c => `<option>${c}</option>`).join('')}</select></div></div>
  <div class="row"><div style="flex:1"><label>Telefone / WhatsApp</label><input id="kTel" inputmode="tel"></div><div style="flex:1"><label>E-mail</label><input id="kEmail" type="email"></div></div>
  <label class="chkcomp"><input type="checkbox" id="kComp"> 🛒 É o comprador</label></details>`;
}
// busca de contato já cadastrado (no cadastro de negócio): por nome, telefone ou empresa; relê a lista se não achar (contato recém-criado)
let kRelido = 0;
document.addEventListener('input', async e => { if (e.target.id !== 'kBusca') return; const inp = e.target, box = $('#kSugs'), q = norm(inp.value).trim(), dig = soDig(inp.value); $('#kSel').value = '';
  if (q.length < 2) { box.style.display = 'none'; return; }
  const acha = () => S.contatos.filter(c => norm([c.nome, c.empresa].filter(Boolean).join(' ')).includes(q) || (dig.length >= 4 && (soDig(c.telefone).includes(dig) || soDig(c.whatsapp).includes(dig)))).slice(0, 8);
  let ls = acha(); if (!ls.length && Date.now() - kRelido > 15000) { kRelido = Date.now(); try { S.contatos = await db.listarContatos(); } catch (er) { } ls = acha(); }
  if (inp.value.trim() !== e.target.value.trim()) return;
  box.innerHTML = ls.length ? ls.map(c => `<div data-kid="${c.id}"><b>${esc(c.nome)}</b>${c.telefone || c.whatsapp ? ' <small>' + esc(c.telefone || c.whatsapp) + '</small>' : ''}${c.empresa ? '<br><small style="color:var(--mute)">' + esc(c.empresa) + '</small>' : ''}</div>`).join('') : '<div><small>Nenhum contato com esse nome: preencha abaixo para criar um novo</small></div>';
  box.style.display = 'block';
  box.querySelectorAll('[data-kid]').forEach(d => d.onmousedown = () => { const c = S.contatos.find(x => x.id === d.dataset.kid); $('#kSel').value = c.id; inp.value = c.nome + (c.telefone || c.whatsapp ? ' · ' + (c.telefone || c.whatsapp) : ''); box.style.display = 'none';
    ['kNome', 'kTel', 'kEmail'].forEach(k => { if ($('#' + k)) $('#' + k).value = ''; }); toast(c.nome + ' será o contato deste negócio'); });
});
document.addEventListener('focusout', e => { if (e.target.id === 'kBusca') setTimeout(() => { if ($('#kSugs')) $('#kSugs').style.display = 'none'; }, 200); });
async function contatoDoForm(empresa) {
  if ($('#kSel') && $('#kSel').value) return $('#kSel').value;
  const nome = $('#kNome')?.value.trim(), tel = $('#kTel')?.value.trim();
  if (!nome && !tel) return null;
  return obterContato({ nome, telefone: tel, whatsapp: tel, email: $('#kEmail')?.value.trim(), cargo: $('#kCargo')?.value || null, empresa, comprador: !!$('#kComp')?.checked });
}
// leva o nome (pessoa de contato) e o cargo (informações do contato) para o cadastro do cliente no Bling
async function contatoParaBling(contatoId) {
  if (!S.pdvs.some(p => p.contato_id === contatoId && p.bling_contato_id)) return;
  try { const r = await db.bling('atualizar_contato', { contato_id: contatoId });
    if (r?.atualizados) toast(`Bling atualizado: ${r.feitos.join(', ')}`); if (r?.erros?.length) toast('Bling não aceitou: ' + r.erros[0]);
  } catch (e) { toast(/atualizar_contato|Ação|acao/i.test(e.message) ? 'Para levar ao Bling, atualize a função bling-oauth' : 'Bling: ' + e.message); } }
// comprador vira o contato principal dos negócios em que aparece como secundário
async function virarPrincipal(contatoId) {
  let ids = []; try { ids = await db.vinculosDoContato(contatoId); } catch (e) { return; }
  for (const pid of ids) { const p = S.pdvs.find(x => x.id === pid); if (!p || p.contato_id === contatoId) continue;
    await db.atualizarPdv(pid, { contato_id: contatoId }); await db.desvincularContato(pid, contatoId); if (p.contato_id) await db.vincularContato(pid, p.contato_id); await atualizarUm(pid); }
  if (ids.length) contatoParaBling(contatoId);
  if (ids.length) toast('Comprador agora é o contato principal');
}
function abrirPerfil(id) { if (!['perfil', 'contato'].includes(S.aba)) S.voltar = S.aba; S.perfilId = id; S.sel = id; irPara('perfil'); }
function abrirContato(id) { S.contatoId = id; irPara('contato'); }
window.abrirPerfil = abrirPerfil; window.abrirContato = abrirContato;
const linkWpp = t => { const d = soDig(t); return d.length >= 10 ? `https://wa.me/${d.length <= 11 ? '55' + d : d}` : null; };
const quando = d => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

// "Repor a cada N dias" no perfil do negócio
function campoFrequencia(p) { if (!CART.includes(p.etapa) && !p.cadencia_dias && !S.compraTs?.[p.id]) return '';
  const pad = cadPadrao()[p.etapa], rit = ritmoCompra(p.id), ops = [7, 10, 14, 15, 21, 28, 30, 45, 60], cd = +p.cadencia_dias || null;
  return `<div class="row" style="gap:8px;margin:8px 0 0;align-items:center;flex-wrap:wrap"><span>🔁 Repor a cada</span><select id="pCad"><option value="">automático (${rit ? `ritmo de compra: ${rit} dias` : `padrão da etapa: ${pad || 14} dias`})</option>${[...new Set([...ops, ...(cd ? [cd] : [])])].sort((a, b) => a - b).map(d => `<option value="${d}" ${cd === d ? 'selected' : ''}>${d} dias</option>`).join('')}<option value="outro">Outro…</option></select>${cd && rit && Math.abs(rit - cd) >= 5 ? `<small style="color:var(--mute)">ele costuma comprar a cada ${rit} dias</small>` : ''}${(sg => sg ? `<small style="background:var(--bg-warn);padding:3px 8px;border-radius:6px">💡 ${sg.txt}: repor a cada ${sg.d} dias? <a href="#" id="pCadSug" data-d="${sg.d}">aplicar</a></small>` : '')(sugestaoFreq(p))}</div>`; }
function ligarFrequencia(p) { const sel = $('#pCad'); if (!sel) return;
  if ($('#pCadSug')) $('#pCadSug').onclick = e => { e.preventDefault(); const d = +e.target.dataset.d, rs = { ...(S.base.regras.resp_estoque || {}) }; rs[p.id] = []; db.salvarRegra('resp_estoque', rs).then(() => S.base.regras.resp_estoque = rs).catch(() => { }); salvarPdv(p.id, { cadencia_dias: d }, `Reposição a cada ${d} dias`); }; sel.onchange = () => { let v = sel.value;
  if (v === 'outro') { const n = parseInt(prompt('Repor a cada quantos dias?', p.cadencia_dias || 14), 10); if (!(n > 0 && n <= 365)) { sel.value = p.cadencia_dias || ''; return; } v = n; }
  salvarPdv(p.id, { cadencia_dias: v ? +v : null }, v ? `Reposição a cada ${v} dias` : 'Frequência automática'); }; }
async function telaPerfil() {
  const p = S.pdvs.find(x => x.id === S.perfilId);
  if (!p) { $('#main').innerHTML = '<section class="view on"><div class="empty">Negócio não encontrado.</div></section>'; return; }
  $('#main').innerHTML = '<section class="view on"><div class="loading">Carregando o histórico…</div></section>';
  let h, tars, secIds = [], semTabelaSec = false, notas = [], semNotas = false; try { [h, tars, secIds] = await Promise.all([db.historico(p.id), db.tarefasDoPdv(p.id), db.vinculosDoPdv(p.id).catch(() => { semTabelaSec = true; return []; })]); notas = await db.notasDoPdv(p.id).catch(() => { semNotas = true; return []; }); } catch (e) { return erro(e); }
  const secs = secIds.map(id => S.contatos.find(x => x.id === id)).filter(x => x && x.id !== p.contato_id);
  const c = S.contatos.find(x => x.id === p.contato_id);
  const ev = [];
  h.etapas.forEach(e => ev.push({ em: e.em, cor: etapa(e.para).c, t: e.de ? `Passou de <b>${etapa(e.de).n}</b> para <b>${etapa(e.para).n}</b>` : `Negócio criado como <b>${etapa(e.para).n}</b>`, quem: e.perfis?.nome, obs: e.motivo }));
  const soV = Object.fromEntries(h.sellouts.map(s => [s.visita_id, s]));
  const pedV = Object.fromEntries(h.pedidos.filter(o => o.visita_id).map(o => [o.visita_id, o]));
  h.visitas.forEach(v => { const o = pedV[v.id], s = soV[v.id];
    const t = v.tipo === 'prospeccao' ? 'Visita de prospecção' : v.tipo === 'abertura' ? `Abertura: pedido #${o?.numero ?? '—'} · ${o?.unidades ?? 0} un. · ${brl(o?.valor)} · ${esc(o?.condicao || '')}`
      : `Reposição: sell-out <b>${s?.sellout ?? 0} un.</b> (${brl(s?.valor_sellout)})${s?.trocas ? ` · ${s.trocas} trocas` : ''} · pedido #${o?.numero ?? '—'} ${brl(o?.valor)} · ${esc(o?.condicao || '')}`;
    ev.push({ em: v.em, cor: v.tipo === 'prospeccao' ? '#3F6FA8' : '#D08A3C', t, quem: v.perfis?.nome, obs: v.observacao }); });
  const ehPost = n => /postergad|negou a reposi|n[aã]o estava|Ainda tem bastante/i.test(n.texto || ''), posts = notas.filter(ehPost);
  notas.forEach(n => ev.push({ em: n.em, cor: ehPost(n) ? '#D08A3C' : '#7B4FC0', t: ehPost(n) ? `🗓️ <b>Reposição postergada</b>` : `📝 <b>Observação</b>`, quem: n.perfis?.nome, obs: n.texto, nota: n.id }));
  ev.sort((a, b) => new Date(b.em) - new Date(a.em));
  const podeComprar = p.etapa !== 'perdido' && !repoe(p);
  $('#main').innerHTML = `<section class="view on"><div class="dash" style="">
  <div class="row" style="gap:8px"><button class="btn" id="pVoltar">← ${esc(rotuloVoltar('Negócios'))}</button><span style="color:var(--mute)">Perfil do negócio</span></div>
  <div class="pfgrid" style="display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:16px;align-items:start">
   <div class="pfcol" style="display:flex;flex-direction:column;gap:16px">
    <div class="panel pf-topo"><small style="color:var(--mute)">${esc(p.canal || '')} · ${esc([p.bairro, p.cidade].filter(Boolean).join(', '))}</small>
     <div class="row" style="justify-content:space-between;align-items:flex-start;gap:10px"><h2 class="pf-nome" style="font-family:var(--fh);margin:4px 0 8px;font-size:28px">${esc(p.nome)}</h2><button class="btn car" id="pTarTopo" style="white-space:nowrap">+ Tarefa</button></div>
     <div class="badges"><span class="badge st" style="background:${etapa(p.etapa).c}">${etapa(p.etapa).n}</span>${p.classe ? `<span class="badge">Classe ${p.classe}</span>` : ''}<span class="badge">${p.regiao || '—'} · ${esc(regNome(p.regiao))}</span>${p.expositor_id ? `<span class="badge">Expositor ${esc(expo(p.expositor_id).nome)}</span>` : ''}<span class="badge">${'★'.repeat(p.potencial || 0) || 'sem potencial'}</span>${p.geo_precisao && p.geo_precisao !== 'exata' ? `<span class="badge" style="background:var(--bg-warn)">localização ${esc(p.geo_precisao)}</span>` : ''}</div>
     ${p.razao_social || p.cnpj ? `<p style="color:var(--soft);margin:6px 0">${esc(p.razao_social || '')}${p.cnpj ? ' · CNPJ ' + esc(p.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')) : ''}</p>` : ''}
     <p style="color:var(--soft);margin:6px 0">${esc(p.endereco || 'Sem endereço')}${p.condicao ? ` · Condição: <b>${esc(p.condicao)}</b>` : ''}${agendadoRota(p) ? ` · Próxima reposição: <b>${dstr(agendadoRota(p) + 'T12:00')}</b> (na sua rota)` : p.proxima_reposicao ? ` · Próxima reposição: <b>${dstr(p.proxima_reposicao)}</b> (${prazoTxt(p)})` : ''}</p>
     ${campoFrequencia(p)}
     ${adiadoAte(p) ? `<p style="background:var(--bg-warn);padding:8px 10px;border-radius:8px;margin:8px 0 0">🗓️ Reposição postergada até <b>${dstr(adiadoAte(p) + 'T12:00')}</b>: até lá não entra sozinho na rota. <a href="#" id="pRetomar">retomar agora</a></p>` : ''}
     ${p.observacao ? `<p style="background:var(--sand);padding:8px 10px;border-radius:8px;margin:8px 0 0">${esc(p.observacao)}</p>` : ''}
     <div class="row pf-acoes" style="flex-wrap:wrap;margin-top:12px">
      ${botoesRota(p, 'p')}${repoe(p) ? '<button class="btn pri" id="pRepor">Repor (contar o expositor) →</button>' : ''}${podeComprar ? '<button class="btn car" id="pComprar">Registrar venda →</button>' : ''}
      <button class="btn pri" id="pVisita">Registrar visita</button>
      <select id="pEtapa">${ETAPAS.map(e => `<option value="${e.k}" ${e.k === p.etapa ? 'selected' : ''}>${e.n}</option>`).join('')}</select>
      <button class="btn" id="pEditar">Editar dados</button><button class="btn" id="pMapa">Ver no mapa</button><button class="btn" id="pAjustar">Ajustar localização</button><button class="btn" id="pExcluirTopo" style="color:var(--t-bad)">Excluir negócio</button>
     </div></div>
    ${caixaComentario(p) ? `<div class="panel" style="padding:4px 14px 14px">${caixaComentario(p)}</div>` : ''}
    <div class="panel" style="padding:12px 14px"><label style="margin:0 0 8px;display:block;font-weight:700">🕘 Melhor horário para visita</label>${campoJanela('pj', p)}<div class="row" style="gap:8px;margin-top:8px"><input id="pHor" value="${esc(p.melhor_horario || '')}" placeholder="Observação (opcional): ex. depois das 10h, falar com a Carla" style="flex:1"><button class="btn" id="pHorOk">Salvar</button></div></div>
    ${caixaEsteira(p) ? `<div class="panel" style="padding:4px 14px 14px">${caixaEsteira(p)}</div>` : ''}
    ${ultimos6(p) ? `<div class="panel">${ultimos6(p)}</div>` : ''}
    ${posts.length ? `<div class="panel"><h3>🗓️ Reposições postergadas (${posts.length})</h3><p class="psub">Toda vez que a reposição foi adiada, tirada da rota ou o cliente não estava</p>${posts.slice().sort((a, b) => new Date(b.em) - new Date(a.em)).map(n => `<div style="padding:8px 0;border-bottom:1px solid var(--sand)"><small style="color:var(--mute)">${new Date(n.em).toLocaleDateString('pt-BR')} ${new Date(n.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}${n.perfis?.nome ? ' · ' + esc(n.perfis.nome) : ''}</small><div style="font-size:14px">${esc(n.texto)}</div></div>`).join('')}</div>` : ''}
    <div class="panel pf-hist"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Histórico</h3><button class="btn pri" id="pNota" style="padding:5px 10px">+ Observação</button></div>
     <div id="pNotaBox" hidden style="margin-top:10px"><textarea id="pNotaTxt" rows="3" style="width:100%" placeholder="Ex.: dono pediu para voltar depois do dia 10; reclamou da validade do palha…"></textarea><div class="row" style="justify-content:flex-end;margin-top:6px"><button class="btn" id="pNotaX">Cancelar</button><button class="btn pri" id="pNotaOk">Salvar no histórico</button></div></div>
     ${semNotas ? '<small style="display:block;color:var(--mute);margin-top:6px">Rode o 022_observacoes.sql para guardar observações no histórico.</small>' : ''}<div style="margin-top:6px"></div>${ev.map(e => `<div style="display:flex;gap:12px;padding:10px 0;border-bottom:1px solid var(--sand)"><i style="width:12px;height:12px;border-radius:50%;background:${e.cor};flex:none;margin-top:4px"></i><div style="flex:1"><div>${e.t}</div>${e.obs ? `<div style="color:var(--soft);margin-top:2px">“${esc(e.obs)}”</div>` : ''}<small style="color:var(--mute)">${quando(e.em)}${e.quem ? ' · ' + esc(e.quem) : ''}${e.nota ? ` · <a href="#" data-delnota="${e.nota}" style="color:var(--mute)">excluir</a>` : ''}</small></div></div>`).join('') || '<p class="empty">Sem histórico ainda.</p>'}</div>
   </div>
   <div class="pfcol" style="display:flex;flex-direction:column;gap:16px">
    ${campoPrior(p) ? `<div class="panel pf-prior">${campoPrior(p)}</div>` : ''}
    <div class="panel pf-cont"><h3>Contatos</h3>${faltaContato(p).length ? `<div style="margin:-4px 0 10px">${avisoContato(p)}</div>` : ''}${c ? `<small class="ctpapel">Principal</small><div style="font-size:18px;font-weight:700">${esc(c.nome)} ${c.comprador ? '<span class="badge comp">🛒 Comprador</span>' : ''}</div><div style="color:var(--soft)">${esc([c.cargo, c.empresa].filter(Boolean).join(' · '))}</div>
     <p style="margin:8px 0;line-height:1.7">${c.telefone ? `📞 ${esc(c.telefone)}<br>` : ''}${c.email ? `✉️ ${esc(c.email)}<br>` : ''}</p>
     <div class="row" style="flex-wrap:wrap">${linkWpp(c.whatsapp || c.telefone) ? `<a class="btn car" style="text-decoration:none" target="_blank" rel="noopener" href="${linkWpp(c.whatsapp || c.telefone)}">WhatsApp ↗</a>` : ''}<button class="btn" id="pVerContato">Abrir contato</button><button class="btn" id="pTrocarContato">Trocar</button></div>`
      : `<p class="empty" style="padding:6px 0">Nenhum contato vinculado.</p><button class="btn pri" id="pTrocarContato">Vincular contato</button>`}
     ${secs.map(s => `<div class="ctsec"><small class="ctpapel">Secundário</small><div><b>${esc(s.nome)}</b> <span style="color:var(--soft)">${esc(s.cargo || '')}</span>${s.comprador ? ' <span class="badge comp">🛒 Comprador</span>' : ''}</div>
       <div style="font-size:13px;color:var(--soft);line-height:1.6">${s.telefone ? `📞 ${esc(s.telefone)}<br>` : ''}${s.email ? `✉️ ${esc(s.email)}` : ''}</div>
       <div class="row" style="flex-wrap:wrap;gap:6px;margin-top:4px">${linkWpp(s.whatsapp || s.telefone) ? `<a class="mini" style="text-decoration:none" target="_blank" rel="noopener" href="${linkWpp(s.whatsapp || s.telefone)}">WhatsApp ↗</a>` : ''}<button class="mini" data-ctabre="${s.id}">abrir</button><button class="mini" data-ctprin="${s.id}">tornar principal</button><button class="mini" data-ctrem="${s.id}">remover</button></div></div>`).join('')}
     ${c ? `<button class="btn" id="pAddSec" style="margin-top:10px">+ Contato secundário</button>` : ''}${semTabelaSec ? '<small style="display:block;color:var(--mute);margin-top:6px">Rode o 020_contatos_secundarios.sql para usar contatos secundários.</small>' : ''}</div>
    <div class="panel pf-tar"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Próximas ações</h3><button class="btn pri" id="pNovaTar" style="padding:5px 10px">+ Nova</button></div><div style="margin-top:8px">${listaTarefas(tars.filter(t => !t.concluida), 'Nenhuma ação marcada.')}</div>${tars.some(t => t.concluida) ? `<details style="margin-top:6px"><summary style="cursor:pointer;color:var(--mute);font-size:12px">Concluídas (${tars.filter(t => t.concluida).length})</summary>${listaTarefas(tars.filter(t => t.concluida), '')}</details>` : ''}</div>
    <div class="panel pf-res"><h3>Resumo</h3><div class="kv" style="margin:0"><div><small>${h.pedidos.length ? 'Cliente desde' : 'Criado em'}</small><b>${dataLonga(h.pedidos.length ? h.pedidos[0].criado_em : p.criado_em)}</b>${h.pedidos.length ? '<small>1º pedido no Bling</small>' : ''}</div><div><small>Visitas</small><b>${h.visitas.length}</b></div><div><small>Pedidos</small><b>${h.pedidos.length}</b></div><div><small>Total pedido</small><b>${brl(h.pedidos.reduce((a, o) => a + Number(o.valor), 0))}</b></div></div></div>
    ${fluxoPedidos(h.pedidos)}
    <div id="pProd"></div>
    ${(() => { const pend = h.pedidos.filter(o => o.bling_status === 'pendente' || o.bling_status === 'erro'); return pend.length ? `<div class="panel alertas"><h3>Pedidos do app ainda não criados no Bling (${pend.length})</h3>${pend.map(o => `<div class="trow" style="cursor:default"><div style="flex:1"><b>${dataLonga(o.criado_em)} · ${brl(o.valor)}</b> <small style="color:var(--mute)">${esc(o.condicao)}</small>${o.bling_erro ? `<br><small style="color:var(--t-bad)">${esc(o.bling_erro.slice(0, 220))}</small>` : ''}</div><button class="mini" data-envbling="${o.id}">enviar ao Bling</button></div>`).join('')}</div>` : ''; })()}
    <div class="panel pf-excl"><button class="btn" id="pExcluir" style="width:100%;color:var(--t-bad)">Excluir negócio</button><small style="color:var(--mute);display:block;margin-top:6px">Use para apagar cadastro duplicado, errado ou de teste. Apaga também os pedidos dele.</small></div>
   </div></div></div></section>`;
  $('#pVoltar').onclick = () => voltar(S.voltar || 'carteira');
  if (h.pedidos.length) db.itensDoCliente(p.id).then(it => { const el = $('#pProd'); if (el) el.outerHTML = maisSaem(it, h.pedidos); }).catch(() => { });
  $('#pNovaTar').onclick = $('#pTarTopo').onclick = () => modalTarefa({ data: hojeISO(), pdv_id: p.id, contato_id: p.contato_id });
  document.querySelectorAll('[data-tid]').forEach(el => el.onclick = () => modalTarefa(tars.find(t => t.id === el.dataset.tid)));
  if ($('#pRetomar')) $('#pRetomar').onclick = async e => { e.preventDefault(); const ad = { ...(S.base.regras.adiados || {}) }; delete ad[p.id]; try { await db.salvarRegra('adiados', ad); S.base.regras.adiados = ad; toast('Reposição retomada'); abrirPerfil(p.id); } catch (er) { erro(er); } };
  if ($('#pRota')) $('#pRota').onclick = () => porNaRotaHoje(p.id, false); if ($('#pRotaDia')) $('#pRotaDia').onclick = () => escolherDiaRota(p.id);
  if ($('#pReat')) $('#pReat').onclick = async () => { await porNaRotaHoje(p.id, true); telaPerfil(); };
  if ($('#pRepor')) $('#pRepor').onclick = () => { S.contando = p.id; S.repVolta = { aba: 'perfil', id: p.id }; irPara('reposicao'); };
  if ($('#pComprar')) $('#pComprar').onclick = () => { S.abPdv = p.id; S.vendaVolta = { aba: 'perfil', id: p.id }; irPara('abertura'); };
  $('#pVisita').onclick = () => visitaRapida(p, telaPerfil);
  ligarComentario(telaPerfil);
  $('#pEtapa').onchange = e => mudarEtapa(p.id, e.target.value, telaPerfil);
  $('#pMapa').onclick = () => { if (p.etapa === 'fechado') return toast('Estabelecimento fechado não aparece no mapa'); if (!p.lat) return toast('Este negócio ainda não tem localização: use Ajustar localização');
    S.etapasMapa = new Set([p.etapa]); S.modoPend = false; S.sel = p.id; irPara('mapa'); mapa.setView([p.lat, p.lng], 16); }; // abre o mapa filtrado na etapa deste negócio
  $('#pAjustar').onclick = () => { irPara('mapa'); if (p.lat) mapa.setView([p.lat, p.lng], 17); marcando = true; $('#hint').textContent = 'Toque no lugar exato de ' + p.nome; $('#hint').style.display = 'block';
    aoMarcar = async ([lng, lat]) => { try { const g = await geoReverso(lat, lng); await db.atualizarPdv(p.id, { lat, lng, geo_precisao: 'manual', regiao: await garantirRegiao(lng, lat, g.cidade || p.cidade), endereco: g.rua || p.endereco, bairro: g.bairro || p.bairro, cidade: g.cidade || p.cidade, ...(g.cep ? { cep: g.cep } : {}), ...(g.uf ? { uf: g.uf } : {}) }); $('#hint').textContent = 'Toque no mapa onde fica o ponto'; await atualizarUm(p.id); toast('Localização ajustada'); } catch (e) { erro(e); } }; };
  ligarFrequencia(p);
  $('#pEditar').onclick = () => { modal(`<h3>Editar ${esc(p.nome)}</h3><label>Nome fantasia</label><input id="eNome" value="${esc(p.nome)}">${campoEmpresa('e', p)}<label>Canal</label>${campoCanal('eCanal', p.canal)}
    ${(() => { const sp = separarRua(p); return `<div class="row"><div style="flex:3"><label>Rua</label><input id="eEnd" value="${esc(sp.rua)}" placeholder="Av. Benjamin Constant"></div><div style="flex:1"><label>Número</label><input id="eNum" value="${esc(sp.num)}" inputmode="numeric"></div></div>
    <div class="row"><div style="flex:2"><label>Bairro</label><input id="eBai" value="${esc(p.bairro || '')}"></div><div style="flex:2"><label>Cidade</label><input id="eCid" value="${esc(p.cidade || '')}"></div><div style="flex:.8"><label>UF</label><input id="eUf" value="${esc(p.uf || (p.cidade ? 'RS' : ''))}" maxlength="2" style="text-transform:uppercase"></div><div style="flex:1.4"><label>CEP</label><input id="eCep" value="${esc(p.cep || '')}" inputmode="numeric" placeholder="00000-000"></div></div>
    <small id="eEndTxt" style="color:var(--mute)"></small>`; })()}
    <label>Link do Google Maps <small style="color:var(--mute);font-weight:400">(opcional: cole o link do lugar e o pino vai para lá)</small></label><input id="eLink" value="${esc(/^https?:/.test(p.link_maps || '') ? p.link_maps : '')}" placeholder="https://www.google.com/maps/place/…"><div class="linkmsg" id="eLinkMsg"></div>
    <div class="row"><div style="flex:1"><label>Classe</label><select id="eCla"><option value="">—</option>${['A', 'B', 'C', 'D'].map(x => `<option ${x === p.classe ? 'selected' : ''}>${x}</option>`).join('')}</select></div><div style="flex:1"><label>Potencial</label>${campoPot('ePot', p.potencial)}</div></div>
    <label>Expositor</label><select id="eExp"><option value="">— sem expositor —</option>${S.base.expositores.map(x => `<option value="${x.id}" ${x.id === p.expositor_id ? 'selected' : ''}>${esc(x.nome)} · ${x.capacidade} un.</option>`).join('')}</select>
    <label class="chkbox" style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="eCF" style="width:auto" ${p.consumidor_final ? 'checked' : ''}> Consumidor final <small style="color:var(--mute)">(não gera reposição automática; dá para pôr na rota à mão)</small></label>
    <label>Observação</label><textarea id="eObs" rows="3">${esc(p.observacao || '')}</textarea><div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="eOk">Salvar</button></div>`);
    ligarCanal('eCanal'); ligarEmpresa('e', 'eNome');
    // mostra o endereço montado no padrão do Google ("Av. Benjamin Constant, 76 - São João, Porto Alegre - RS, 90550-003")
    const mostraEnd = () => { const t = linhaEndereco({ rua: $('#eEnd').value.trim(), num: $('#eNum').value.trim(), bairro: $('#eBai').value.trim(), cidade: $('#eCid').value.trim(), uf: $('#eUf').value.trim().toUpperCase(), cep: $('#eCep').value.trim() }); $('#eEndTxt').textContent = t ? '📍 ' + t : ''; };
    ['eEnd', 'eNum', 'eBai', 'eCid', 'eUf', 'eCep'].forEach(id => $('#' + id).addEventListener('input', mostraEnd)); mostraEnd();
    const pore = a => { if (a.rua != null) $('#eEnd').value = a.rua; if (a.num != null) $('#eNum').value = a.num; if (a.bairro) $('#eBai').value = a.bairro; if (a.cidade) $('#eCid').value = a.cidade; if (a.uf) $('#eUf').value = a.uf; if (a.cep) $('#eCep').value = a.cep; mostraEnd(); };
    // CEP completo: preenche rua, bairro, cidade e UF
    $('#eCep').addEventListener('input', async () => { const c = soDig($('#eCep').value); if (c.length !== 8) return; $('#eCep').value = c.slice(0, 5) + '-' + c.slice(5);
      try { const j = await (await fetch('https://brasilapi.com.br/api/cep/v2/' + c)).json(); if (j.street || j.city) pore({ rua: j.street ? abreviarRua(j.street) : null, bairro: j.neighborhood, cidade: j.city, uf: j.state }); } catch { } });
    // CNPJ buscado: usa o endereço da Receita
    document.addEventListener('cnpj-encontrado', e => { const j = e.detail; if (!$('#eEnd')) return; pore({ rua: abreviarRua([j.descricao_tipo_de_logradouro, j.logradouro].filter(Boolean).join(' ')), num: j.numero && j.numero !== 'S/N' ? j.numero : '', bairro: j.bairro, cidade: j.municipio ? j.municipio.toLowerCase().replace(/(^|\s)\S/g, x => x.toUpperCase()) : '', uf: j.uf, cep: j.cep ? String(j.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2') : '' }); }, { once: true });
    // link do Google colado: lê a localização (e o nome) para mostrar antes de salvar
    const lerLink = u => { const m = u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || u.match(/[?&](?:q|query|ll)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/); return m ? { lat: +m[1], lng: +m[2] } : null; };
    const msgLink = (t, okk) => { const m = $('#eLinkMsg'); m.style.display = t ? 'block' : 'none'; m.style.background = okk ? 'var(--bg-ok)' : 'var(--bg-warn)'; m.style.color = okk ? '#1F5A37' : '#7A4A16'; m.innerHTML = t; };
    $('#eLink').oninput = async () => { const u = $('#eLink').value.trim(); if (!u || u === p.link_maps) return msgLink('');
      let g = lerLink(u);
      if (!g && /maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs/.test(u)) { msgLink('Link do celular: abrindo no Google Maps…', true); try { const r = await db.bling('resolver_link', { url: u.match(/https?:\/\/\S+/)?.[0] || u }); if (r?.lat != null) g = { lat: +r.lat, lng: +r.lng }; } catch (e) { } } if (!g) return msgLink('Não achei a localização nesse link. Copie o link da página do lugar no Google Maps.', false);
      msgLink(`Localização do link: ${g.lat.toFixed(5)}, ${g.lng.toFixed(5)} · buscando o endereço…`, true);
      // o mapa aberto (OpenStreetMap) às vezes pega o vizinho: bairro, cidade e UF entram sozinhos; rua, número e CEP ficam como sugestão para você confirmar
      const r = await enderecoDoPonto(g.lat, g.lng); if (r) pore({ bairro: r.bairro, cidade: r.cidade, uf: r.uf });
      const sug = r && (r.rua || r.cep) ? linhaEndereco(r) : '';
      msgLink(`📍 O pino vai para o lugar do link.${sug ? `<br><small>Endereço que o mapa achou nesse ponto: <b>${esc(sug)}</b> · <a href="#" id="eUsaSug">usar</a></small>` : ''}<br><small>Para o endereço exato: digite o <b>CEP</b> (preenche a rua) e o número, ou use <b>Buscar</b> no CNPJ.</small>`, true);
      if ($('#eUsaSug')) $('#eUsaSug').onclick = e => { e.preventDefault(); pore(r); }; };
    $('#eOk').onclick = async () => { try { const rua = $('#eEnd').value.trim(), num = $('#eNum').value.trim(), bai = $('#eBai').value.trim(), cid = $('#eCid').value.trim(), uf = $('#eUf').value.trim().toUpperCase(), cep = $('#eCep').value.trim();
      const end = [rua, num].filter(Boolean).join(', ');
      const patch = { nome: $('#eNome').value.trim() || p.nome, ...lerEmpresa('e'), canal: lerCanal('eCanal'), endereco: end || null, bairro: bai || null, cidade: cid || null, classe: $('#eCla').value || null, potencial: +$('#ePot').value, observacao: $('#eObs').value.trim() || null };
      if (!!$('#eCF').checked !== !!p.consumidor_final) patch.consumidor_final = $('#eCF').checked;
      const nExp = $('#eExp').value ? +$('#eExp').value : null; if (nExp !== (p.expositor_id || null)) { patch.expositor_id = nExp; if (nExp) registrarExpositor(p.id, nExp, p.expositor_id ? 'troca' : 'entregue'); }
      if ((num || null) !== (p.numero || null)) patch.numero = num || null; if ((uf || null) !== (p.uf || null)) patch.uf = uf || null; if ((cep || null) !== (p.cep || null)) patch.cep = cep || null;
      // link do Google novo: o pino vai para o lugar do link (mais preciso que o endereço) e o link fica guardado
      const link = $('#eLink').value.trim(), gl = link && link !== p.link_maps ? lerLink(link) : null;
      if (link !== (/^https?:/.test(p.link_maps || '') ? p.link_maps : '') && (gl || !link)) patch.link_maps = link ? link.split('?')[0] : null;
      if (gl) Object.assign(patch, { lat: gl.lat, lng: gl.lng, geo_precisao: 'exata', regiao: await garantirRegiao(gl.lng, gl.lat, cid || p.cidade) });
      // endereço digitado mudou (e não veio link): move o pino para o endereço novo
      else if (end && (end !== (p.endereco || '') || cid !== (p.cidade || '') || bai !== (p.bairro || ''))) { $('#eOk').disabled = true; $('#eOk').textContent = 'Localizando endereço…';
        const g = await geocodificar(`${end}${bai ? ' - ' + bai : ''} - ${cid || 'Porto Alegre'}/${uf || 'RS'}${cep ? ' - ' + cep : ''}`).catch(() => null);
        if (g) Object.assign(patch, { lat: g.lat, lng: g.lng, geo_precisao: g.precisao, regiao: await garantirRegiao(g.lng, g.lat, g.cidade || cid), cidade: cid || g.cidade || null, bairro: bai || g.bairro || null });
        else toast('Não achei esse endereço no mapa: o pino ficou onde estava (use Ajustar localização)'); }
      await db.atualizarPdv(p.id, patch); fecharModal(); await atualizarUm(p.id); toast('Dados salvos'); telaPerfil(); sincronizarNoBling(p.id); } catch (e) { erro(e); } }; };
  if ($('#pVerContato')) $('#pVerContato').onclick = () => abrirContato(c.id);
  $('#pTrocarContato').onclick = () => { modal(`<h3>Contato de ${esc(p.nome)}</h3>${campoContato()}<div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="kOk">Vincular</button></div>`); document.querySelector('#modalBox details').open = true;
    $('#kOk').onclick = async () => { try { const id = await contatoDoForm(p.nome); if (!id) return toast('Escolha um contato ou preencha o nome'); await db.atualizarPdv(p.id, { contato_id: id }); fecharModal(); await atualizarUm(p.id); toast('Contato vinculado'); telaPerfil(); } catch (e) { erro(e); } }; };
  $('#pExcluirTopo').onclick = () => $('#pExcluir').click();
  if ($('#pDetPed')) $('#pDetPed').onclick = () => irPara('pedcli');
  $('#pNota').onclick = () => { $('#pNotaBox').hidden = false; $('#pNotaTxt').focus(); };
  $('#pNotaX').onclick = () => { $('#pNotaBox').hidden = true; $('#pNotaTxt').value = ''; };
  $('#pNotaOk').onclick = async () => { const t = $('#pNotaTxt').value.trim(); if (!t) return toast('Escreva a observação');
    $('#pNotaOk').disabled = true; try { await db.criarNota(p.id, t, S.eu.id); toast('Observação salva no histórico'); telaPerfil(); } catch (e) { $('#pNotaOk').disabled = false; erro(/pdv_notas/.test(e.message) ? new Error('Rode o 022_observacoes.sql no Supabase') : e); } };
  document.querySelectorAll('[data-delnota]').forEach(a => a.onclick = async e => { e.preventDefault(); modal(`<h3>Excluir esta observação?</h3><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="nxOk">Excluir</button></div>`);
    $('#nxOk').onclick = async () => { try { await db.excluirNota(a.dataset.delnota); fecharModal(); toast('Observação excluída'); telaPerfil(); } catch (er) { fecharModal(); erro(er); } }; });
  ligarPrior(p, () => telaPerfil());
  if ($('#pAddSec')) $('#pAddSec').onclick = () => { modal(`<h3>Contato secundário de ${esc(p.nome)}</h3><p style="color:var(--soft);margin-top:0">Ex.: o gerente, quando o principal é o dono.</p>${campoContato()}<div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="kOk">Adicionar</button></div>`); document.querySelector('#modalBox details').open = true;
    $('#kOk').onclick = async () => { try { const id = await contatoDoForm(p.nome); if (!id) return toast('Escolha um contato ou preencha o nome'); if (id === p.contato_id) return toast('Esse já é o contato principal');
      const comp = $('#kComp')?.checked;
      if (comp) { if ($('#kSel').value) await db.atualizarContato(id, { comprador: true }).then(n => Object.assign(S.contatos.find(x => x.id === id) || {}, n)).catch(() => { });
        await db.atualizarPdv(p.id, { contato_id: id }); if (p.contato_id) await db.vincularContato(p.id, p.contato_id); await atualizarUm(p.id); fecharModal(); toast('Comprador adicionado como contato principal'); return telaPerfil(); }
      await db.vincularContato(p.id, id); fecharModal(); toast('Contato secundário adicionado'); telaPerfil(); } catch (e) { erro(/pdv_contatos/.test(e.message) ? new Error('Rode o 020_contatos_secundarios.sql no Supabase') : e); } }; };
  document.querySelectorAll('[data-ctabre]').forEach(b => b.onclick = () => abrirContato(b.dataset.ctabre));
  document.querySelectorAll('[data-ctrem]').forEach(b => b.onclick = async () => { try { await db.desvincularContato(p.id, b.dataset.ctrem); toast('Contato removido deste negócio'); telaPerfil(); } catch (e) { erro(e); } });
  document.querySelectorAll('[data-ctprin]').forEach(b => b.onclick = async () => { const novo = b.dataset.ctprin;
    try { await db.atualizarPdv(p.id, { contato_id: novo }); await db.desvincularContato(p.id, novo); if (p.contato_id) await db.vincularContato(p.id, p.contato_id); await atualizarUm(p.id); toast('Contato principal trocado'); contatoParaBling(novo); telaPerfil(); } catch (e) { erro(e); } });
  ligarJanela('pj');
  $('#pHorOk').onclick = async () => { const v = $('#pHor').value.trim() || null; try { await db.atualizarPdv(p.id, { melhor_horario: v, ...lerJanela('pj') }); p.melhor_horario = v; await atualizarUm(p.id); toast('Janela de atendimento salva'); } catch (e) { erro(/janela_|precisa_dono/.test(e.message) ? new Error('Rode o SQL 018 no Supabase para salvar a janela de atendimento') : e); } };
  document.querySelectorAll('[data-envbling]').forEach(b => b.onclick = async () => { b.disabled = true; await enviarAoBling(b.dataset.envbling, p.nome); telaPerfil(); });
  $('#pExcluir').onclick = () => { const np = h.pedidos.length; modal(`<h3>Excluir ${esc(p.nome)}?</h3><p style="color:var(--soft)">Apaga o negócio com as visitas, contagens e tarefas dele${np ? `, <b>e também os ${np} pedido${np > 1 ? 's' : ''} (${brl(h.pedidos.reduce((a, o) => a + Number(o.valor), 0))})</b>` : ''}. O contato vinculado continua cadastrado. Não dá para desfazer.</p>${np ? '<p style="color:var(--soft);font-size:13px">Se é um cliente real que parou de comprar, prefira mudar a etapa para Inativo e manter o histórico.</p>' : ''}<div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="xOk" style="background:#7A2414;border-color:var(--t-bad)">Excluir</button></div>`);
    $('#xOk').onclick = async () => { try { await db.excluirPdv(p.id); fecharModal(); S.pdvs = S.pdvs.filter(x => x.id !== p.id); S.sel = null; toast('Negócio excluído'); irPara('carteira'); } catch (e) { fecharModal(); toast('Erro: ' + e.message); } }; };
}

/* =================== detalhes de pedidos do cliente =================== */
const LINHAS_COR = { Brownie: COR.s1, Cookie: COR.s2, Palha: COR.s3 };
async function telaPedidosCliente() {
  const p = S.pdvs.find(x => x.id === S.perfilId); if (!p) return irPara('carteira');
  $('#main').innerHTML = '<section class="view on"><div class="loading">Lendo os pedidos…</div></section>';
  let peds, it, precosC = {}; try { [peds, it, precosC] = await Promise.all([db.pedidosDoCliente(p.id), db.itensDoCliente(p.id), db.precosCliente(p.id).catch(() => ({}))]); } catch (e) { return erro(e); }
  peds = peds.filter(o => !/cancel/i.test(o.bling_situacao || ''));
  const ENCc = await db.encontradosDosPedidos(peds.filter(o => o.tipo !== 'abertura')).catch(() => ({}));
  const voltarHtml = `<div class="row" style="gap:8px"><button class="btn" id="dVoltar">← ${esc(p.nome)}</button><span style="color:var(--mute)">Detalhes dos pedidos</span></div>`;
  if (!PV.dados) { try { PV.dados = prepararPainel(await db.painelDados()); PV.t = Date.now(); } catch (e) { } }
  if (!peds.length) { $('#main').innerHTML = `<section class="view on"><div class="dash pnl">${voltarHtml}${blocoMetCliente(p.id)}<p class="empty">Este cliente ainda não tem pedidos.</p></div></section>`; $('#dVoltar').onclick = () => voltar('perfil'); ligarGraficos($('#main section')); return; }
  // itens por pedido (app primeiro; se o pedido não tem itens no app, usa os do Bling)
  const prodId = Object.fromEntries(S.base.produtos.map(x => [x.id, x])), porCod = {}; S.base.produtos.forEach(x => { if (x.bling_codigo) porCod[x.bling_codigo] = x; });
  const itens = {}; it.pitens.forEach(i => (itens[i.pedido_id] = itens[i.pedido_id] || []).push({ pr: prodId[i.produto_id], q: +i.quantidade, v: +i.quantidade * +i.preco_unit }));
  it.bitens.forEach(i => { if (it.pitens.some(x => x.pedido_id === i.pedido_id)) return; (itens[i.pedido_id] = itens[i.pedido_id] || []).push({ pr: porCod[i.codigo], cod: i.codigo, q: +i.quantidade, v: +i.quantidade * +i.valor - (+i.desconto || 0) }); });
  const linha = x => (x.pr?.linha || '').split(' ')[0] || 'Outros', un = o => (itens[o.id] || []).reduce((a, x) => a + x.q, 0) || Number(o.unidades) || 0;
  // números
  const ds = peds.map(o => new Date(o.criado_em)), total = peds.reduce((a, o) => a + Number(o.valor || 0), 0), unT = peds.reduce((a, o) => a + un(o), 0);
  const gaps = ds.slice(1).map((d, i) => (d - ds[i]) / DIA).filter(g => g > 0.5), inter = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
  const dp = gaps.length > 1 ? Math.sqrt(gaps.reduce((a, g) => a + (g - inter) ** 2, 0) / gaps.length) : null, cv = dp != null ? dp / inter : null;
  const regular = cv == null ? '—' : cv < .35 ? 'Regular' : cv < .7 ? 'Oscila' : 'Irregular';
  const semPed = Math.floor((Date.now() - ds[ds.length - 1]) / DIA), spanD = Math.max(7, (ds[ds.length - 1] - ds[0]) / DIA + (inter || 14));
  const unSem = unT / spanD * 7, porMes = total / spanD * 30.4;
  // meses (últimos 12)
  const hojeD = new Date(), meses = []; for (let i = 11; i >= 0; i--) { const m = new Date(hojeD.getFullYear(), hojeD.getMonth() - i, 1); meses.push({ k: m.getFullYear() + '-' + m.getMonth(), n: m.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''), v: 0, q: 0, l: {} }); }
  peds.forEach(o => { const d = new Date(o.criado_em), m = meses.find(x => x.k === d.getFullYear() + '-' + d.getMonth()); if (!m) return; m.v += Number(o.valor || 0); m.q++;
    (itens[o.id] || []).forEach(x => { const l = linha(x); m.l[l] = (m.l[l] || 0) + x.q; }); });
  const linhasUs = [...new Set(Object.values(itens).flat().map(linha))].sort((a, b) => Object.keys(LINHAS_COR).indexOf(a) - Object.keys(LINHAS_COR).indexOf(b));
  // sabores, dia da semana, pagamento
  const sab = {}; Object.values(itens).flat().forEach(x => { const k = x.pr ? x.pr.id : x.cod; sab[k] = sab[k] || { n: x.pr ? x.pr.sabor : x.cod, l: linha(x), q: 0 }; sab[k].q += x.q; });
  const sabL = Object.values(sab).sort((a, b) => b.q - a.q), sabT = sabL.reduce((a, x) => a + x.q, 0);
  const dow = [0, 0, 0, 0, 0, 0, 0]; ds.forEach(d => dow[d.getDay()]++);
  const formaDe = o => !o.condicao || /importad/i.test(o.condicao) ? null : o.condicao; // pedidos do Bling vieram sem a forma
  const pag = {}; peds.forEach(o => { const k = formaDe(o); if (k) pag[k] = (pag[k] || 0) + 1; });
  const nPag = Object.values(pag).reduce((a, b) => a + b, 0);
  // tendência: média dos 3 últimos pedidos contra a média dos anteriores
  const tick = peds.map(o => Number(o.valor || 0)), ult3 = tick.slice(-3), ant = tick.slice(0, -3);
  const tend = ant.length >= 2 ? (ult3.reduce((a, b) => a + b, 0) / ult3.length) / (ant.reduce((a, b) => a + b, 0) / ant.length) - 1 : null;
  const kpi = (n, v, sub) => `<div class="kpi"><small>${n}</small><b>${v}</b>${sub ? `<small class="sub">${sub}</small>` : ''}</div>`;
  const leit = [];
  if (inter) leit.push(`Compra a cada <b>${Math.round(inter)} dias</b> em média (${regular.toLowerCase()}${cv != null ? `, varia ±${Math.round(dp)} dias` : ''}).`);
  leit.push(semPed > (inter || 30) * 1.5 ? `Está há <b>${semPed} dias</b> sem pedido, ${inter ? `${(semPed / inter).toFixed(1).replace('.', ',')}× o intervalo normal` : 'acima do esperado'}.` : `Último pedido há <b>${semPed} dias</b>, dentro do ritmo.`);
  if (sabL.length) leit.push(`O sabor que mais sai é <b>${esc(sabL[0].n)}</b> (${Math.round(sabL[0].q / sabT * 100)}% das unidades).`);
  if (tend != null && Math.abs(tend) >= .1) leit.push(`Os 3 últimos pedidos foram <b>${Math.round(Math.abs(tend) * 100)}% ${tend > 0 ? 'maiores' : 'menores'}</b> que a média anterior.`);
  const dowMax = Math.max(...dow); if (peds.length >= 4 && dowMax / peds.length >= .4) leit.push(`Costuma comprar na <b>${DIAS[dow.indexOf(dowMax)].toLowerCase()}</b> (${Math.round(dowMax / peds.length * 100)}% dos pedidos).`);
  // preço aplicado: combinado no cadastro, último pago e média paga (valor ÷ quantidade, já com desconto)
  const pp = {}; peds.forEach(o => (itens[o.id] || []).forEach(x => { if (!x.pr || !x.q) return; const e = pp[x.pr.id] = pp[x.pr.id] || { q: 0, v: 0, ult: null, em: null };
    e.q += x.q; e.v += x.v; if (!e.em || o.criado_em >= e.em) { e.em = o.criado_em; e.ult = x.v / x.q; } }));
  const linhasPreco = S.base.produtos.filter(pr => pp[pr.id] || precosC[pr.id] != null).map(pr => ({ pr, tab: Number(pr.preco), comb: precosC[pr.id] != null ? Number(precosC[pr.id]) : null, ...(pp[pr.id] || {}), med: pp[pr.id] ? pp[pr.id].v / pp[pr.id].q : null }));
  const difTab = (v, tab) => v == null || !tab ? '' : Math.abs(v - tab) < 0.005 ? '<small class="ptab">= tabela</small>' : `<small class="${v < tab ? 'pdn' : 'pup'}">${v < tab ? '▼' : '▲'} ${Math.abs(Math.round((v / tab - 1) * 100))}%</small>`;
  const xsP = ds.map(d => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }));
  const foraBling = peds.filter(o => !o.bling_id && o.bling_status !== 'importado');
  const seloBling = o => o.bling_status === 'importado' ? '<span class="sbl imp">Veio do Bling</span>' : o.bling_id ? `<span class="sbl ok">✓ No Bling</span>` : o.bling_status === 'erro' ? `<span class="sbl err" title="${esc(o.bling_erro || '')}">Erro ao enviar</span>` : '<span class="sbl pend">Não enviado</span>';
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl">${voltarHtml}
  <div class="pfiltros"><div><h2>${esc(p.nome)}</h2><small>${peds.length} pedidos desde ${dataLonga(ds[0])} · ${etapa(p.etapa).n}</small></div></div>
  <div class="kpis">${kpi('Total comprado', brl(total), `${brl(porMes)} por mês em média`)}${kpi('Ticket médio', brl(total / peds.length), tend != null ? `${tend >= 0 ? '▲' : '▼'} ${Math.round(Math.abs(tend) * 100)}% nos 3 últimos` : '')}${kpi('Compra a cada', inter ? Math.round(inter) + ' dias' : '—', regular !== '—' ? regular : '')}${kpi('Consumo', `${dec(unSem)} un./semana`, `${fmt(unT)} unidades no total · ${dec(unT / peds.length)} por pedido`)}</div>
  ${blocoMetCliente(p.id)}
  <div class="panel pleit"><h3>Leitura do padrão</h3><ul>${leit.map(l => `<li>${l}</li>`).join('')}</ul></div>
  <div class="pgrid">
   <div class="panel"><h3>Compras por mês</h3><p class="psub">Valor comprado nos últimos 12 meses</p>${grafBarras('dMes', meses.map(m => m.n), [{ nome: 'Valor', cor: COR.s1, vals: meses.map(m => m.v) }], 'R$')}</div>
   <div class="panel"><h3>Unidades por linha</h3><p class="psub">Unidades por mês, separadas por linha de produto</p>${linhasUs.length ? grafBarras('dLin', meses.map(m => m.n), linhasUs.map(l => ({ nome: l, cor: LINHAS_COR[l] || COR.neutro, vals: meses.map(m => m.l[l] || 0) })), 'un') + legenda(linhasUs.map(l => ({ nome: l, cor: LINHAS_COR[l] || COR.neutro }))) : '<p class="empty">Os pedidos deste cliente não têm itens detalhados.</p>'}</div>
   <div class="panel"><h3>Valor de cada pedido</h3><p class="psub">Linha: valor do pedido · traço: ticket médio</p>${grafLinhas('dTick', xsP, [{ nome: 'Pedido', cor: COR.s1, vals: tick }, { nome: 'Média', cor: COR.neutro, vals: tick.map(() => total / peds.length), tracejado: true }], 'R$')}</div>
   <div class="panel"><h3>Intervalo entre pedidos</h3><p class="psub">Dias desde o pedido anterior · traço: intervalo médio</p>${gaps.length ? grafLinhas('dGap', xsP.slice(1), [{ nome: 'Dias', cor: COR.s2, vals: ds.slice(1).map((d, i) => Math.round((d - ds[i]) / DIA)) }, { nome: 'Média', cor: COR.neutro, vals: gaps.map(() => inter), tracejado: true }], 'un') : '<p class="empty">Precisa de 2 pedidos ou mais.</p>'}</div>
   <div class="panel"><h3>Sabores</h3><p class="psub">Unidades de cada sabor em todos os pedidos</p>${sabL.length ? ranking(sabL.map(x => ({ n: x.n + ' · ' + x.l, v: x.q, c: LINHAS_COR[x.l] || COR.neutro, tip: `${Math.round(x.q / sabT * 100)}% das unidades` })), 'un') : '<p class="empty">Sem itens detalhados.</p>'}</div>
   <div class="panel"><h3>Quando e como compra</h3><p class="psub">Pedidos por dia da semana</p>${ranking([1, 2, 3, 4, 5, 6, 0].map(i => ({ n: DIAS[i], v: dow[i], c: COR.s1 })), 'un')}
    ${nPag ? `<p class="psub" style="margin-top:14px">Forma de pagamento <small>(${nPag} de ${peds.length} pedidos têm a forma registrada)</small></p>${ranking(Object.entries(pag).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ n: k, v, c: COR.s3, tip: `${Math.round(v / nPag * 100)}% dos pedidos com forma registrada` })), 'un')}` : ''}</div>
  </div>
  ${linhasPreco.length ? `<div class="panel"><h3>Preço aplicado por produto</h3><p class="psub">Combinado: preço guardado para este cliente na venda · Pago: valor do item ÷ quantidade, já com desconto · % comparado à tabela do Bling</p>
   <table class="dped dprec"><tr><th>Produto</th><th>Tabela</th><th>Combinado</th><th>Último pago</th><th>Média paga</th><th>Unidades</th></tr>
   ${linhasPreco.map(x => `<tr><td><span class="dchip" style="--c:${LINHAS_COR[(x.pr.linha || '').split(' ')[0]] || COR.neutro}">${esc((x.pr.linha || '').split(' ')[0])}</span> ${esc(x.pr.sabor)}</td><td>${brl(x.tab)}</td>
    <td>${x.comb != null ? `<b>${brl(x.comb)}</b> ${difTab(x.comb, x.tab)}` : '<small style="color:var(--mute)">tabela</small>'}</td>
    <td>${x.ult != null ? `${brl(x.ult)} ${difTab(x.ult, x.tab)}<br><small>${dstr(x.em)}</small>` : '—'}</td><td>${x.med != null ? `${brl(x.med)} ${difTab(x.med, x.tab)}` : '—'}</td><td>${x.q ? fmt(Math.round(x.q)) : '—'}</td></tr>`).join('')}</table></div>` : ''}
  <div class="panel"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><h3 style="margin:0">Todos os pedidos</h3>
    <div class="row" style="gap:8px;align-items:center"><small id="dSelN" style="color:var(--mute)">${foraBling.length ? `${foraBling.length} pedido${foraBling.length > 1 ? 's' : ''} fora do Bling · marque para enviar` : 'Todos os pedidos estão no Bling'}</small><button class="btn pri" id="dEnviar" hidden>Mandar ao Bling</button></div></div>
   <table class="dped"><tr><th></th><th>Data</th><th>Nº</th><th>Bling</th><th>Itens</th><th>Un.</th><th title="Unidades encontradas no expositor">Encontrado</th><th>Pagamento</th><th style="text-align:right">Valor</th></tr>
   ${peds.slice().reverse().map(o => { const its = itens[o.id] || [], fora = foraBling.includes(o); return `<tr class="lnk ${fora ? 'fora' : ''}" data-ped="${o.id}" title="Ver o pedido e a contagem"><td>${fora ? `<input type="checkbox" class="dsel" value="${o.id}">` : ''}</td><td>${new Date(o.criado_em).toLocaleDateString('pt-BR')}<br><small>${DIAS[new Date(o.criado_em).getDay()].slice(0, 3)}</small></td><td>${esc(o.bling_pedido_id || o.numero || '—')}${o.tipo === 'abertura' ? '<br><small>abertura</small>' : ''}</td><td>${seloBling(o)}</td>
    <td>${its.length ? its.sort((a, b) => b.q - a.q).map(x => `<span class="dchip" style="--c:${LINHAS_COR[linha(x)] || COR.neutro}">${esc(x.pr ? x.pr.sabor : x.cod)} <b>${x.q}</b></span>`).join('') : '<small style="color:var(--mute)">sem itens</small>'}</td>
    <td>${fmt(un(o))}</td><td>${ENCc[o.id] ? `<b>${fmt(ENCc[o.id].enc)}</b>` : '<small style="color:var(--mute)">—</small>'}</td><td>${esc(formaDe(o) || '—')}${Array.isArray(o.pagamentos) && o.pagamentos.length > 1 ? `<br><small>${o.pagamentos.map(x => `${esc(x.forma)} ${brl(x.valor)}`).join(' · ')}</small>` : ''}</td><td style="text-align:right"><b>${brl(o.valor)}</b></td></tr>`; }).join('')}</table></div>
  </div></section>`;
  $('#dVoltar').onclick = () => voltar('perfil');
  ligarGraficos($('#main section'));
  document.querySelectorAll('tr[data-ped]').forEach(tr => tr.onclick = e => { if (e.target.closest('.dsel')) return; verPedido(tr.dataset.ped, p); });
  const marcados = () => [...document.querySelectorAll('.dsel:checked')].map(i => i.value);
  document.querySelectorAll('.dsel').forEach(i => i.onchange = () => { const n = marcados().length, b = $('#dEnviar'); b.hidden = !n;
    b.textContent = n > 1 ? `Juntar ${n} pedidos e mandar como um só` : 'Mandar ao Bling'; $('#dSelN').textContent = n ? `${n} selecionado${n > 1 ? 's' : ''} · ${brl(peds.filter(o => marcados().includes(o.id)).reduce((a, o) => a + Number(o.valor || 0), 0))}` : `${foraBling.length} pedido${foraBling.length > 1 ? 's' : ''} fora do Bling · marque para enviar`; });
  $('#dEnviar').onclick = async () => { const ids = marcados(); if (!ids.length) return;
    if (ids.length === 1) { await enviarAoBling(ids[0], p.nome); return telaPedidosCliente(); }
    const sel = peds.filter(o => ids.includes(o.id)), tot = sel.reduce((a, o) => a + Number(o.valor || 0), 0);
    modal(`<h3>Juntar ${ids.length} pedidos em um só?</h3><p style="color:var(--soft)">Os pedidos de ${sel.map(o => dstr(o.criado_em)).join(', ')} viram <b>um pedido só</b> de ${brl(tot)}, com os itens somados por sabor, e esse pedido vai para o Bling. No app eles também passam a ser um pedido só, na data do mais antigo. Não dá para desfazer.</p>
     <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="agOk">Juntar e mandar</button></div>`);
    $('#agOk').onclick = async () => { $('#agOk').disabled = true; $('#agOk').textContent = 'Juntando…';
      try { const id = await db.agruparPedidos(ids); fecharModal(); toast('Pedidos juntados'); await enviarAoBling(id, p.nome); telaPedidosCliente(); }
      catch (e) { fecharModal(); erro(/agrupar_pedidos|function/.test(e.message) ? new Error('Rode o 025_pagamento_dividido_agrupar.sql no Supabase') : e); } }; };
}

// editar sem excluir: quantidades, preços, bonificação e pagamento; se já está no Bling, atualiza o mesmo pedido lá
function editarPedidoModal(o, d, p) {
  const its = Object.fromEntries(d.itens.map(i => [i.produto_id, i])), linhaPr = {};
  const prods = S.base.produtos;
  modal(`<h3 style="margin-top:0">Editar pedido ${esc(o.bling_pedido_id || o.numero || '')} · ${esc(p.nome)}</h3>
   <p class="psub" style="margin:0 0 8px">${o.bling_id ? `Ao salvar, o pedido nº ${esc(o.bling_pedido_id || '')} é atualizado no Bling (o mesmo número, sem excluir).` : 'Este pedido ainda não está no Bling.'}${o.visita_id ? ' A contagem da visita e a baixa do estoque acompanham.' : ''}</p>
   <div style="max-height:44vh;overflow:auto"><table class="dped"><tr><th>Produto</th><th>Qtd.</th><th>Bonif.</th><th>Preço un.</th><th style="text-align:right">Total</th></tr>
   ${prods.map(pr => { const i = its[pr.id]; return `<tr><td>${esc(nomeProd(pr))}</td><td><input type="number" min="0" class="epQ" data-p="${pr.id}" value="${i ? +i.quantidade : 0}" style="width:64px"></td><td><input type="number" min="0" class="epB" data-p="${pr.id}" value="${i ? +i.bonificado || 0 : 0}" style="width:56px"></td><td><input type="number" step="0.05" min="0" class="epP" data-p="${pr.id}" value="${(i ? +i.preco_unit : (S.precosCli?.[pr.id] ?? +pr.preco)).toFixed(2)}" style="width:76px"></td><td class="epT" data-p="${pr.id}" style="text-align:right"></td></tr>`; }).join('')}</table></div>
   <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end;margin-top:10px"><div><label>Pagamento</label><select id="epF">${[...new Set([...FORMAS, o.condicao].filter(Boolean))].map(f => `<option ${f === o.condicao ? 'selected' : ''}>${esc(f)}</option>`).join('')}<option value="Consignado">🤝 Consignado</option></select></div>
    <div><label>Vencimento</label><input type="date" id="epV" value="${o.vencimento || ''}"></div><label class="chkcomp" style="margin:0 0 6px"><input type="checkbox" id="epNf" ${pedFin(o.id).pediu_nf ? 'checked' : ''}> 🧾 <b>Pediu NF</b></label><div style="margin-left:auto;text-align:right"><small style="color:var(--mute)">Total</small><br><b id="epTot" style="font-size:20px"></b></div></div>
   ${caixaPix()}
   <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="epOk">Salvar${o.bling_id ? ' e atualizar no Bling' : ''}</button></div>`);
  const tot = () => { let t = 0; prods.forEach(pr => { const q = +document.querySelector(`.epQ[data-p="${pr.id}"]`).value || 0, v = +document.querySelector(`.epP[data-p="${pr.id}"]`).value || 0; t += q * v; document.querySelector(`.epT[data-p="${pr.id}"]`).textContent = q ? brl(q * v) : ''; }); $('#epTot').textContent = brl(t); };
  document.querySelectorAll('.epQ,.epP,.epB').forEach(i => i.oninput = tot); tot(); atualizaPix();
  $('#epNf').onchange = async () => { await salvarPedFin(o.id, { pediu_nf: $('#epNf').checked }); await setNfCliente(o.pdv_id || p.id, $('#epNf').checked); toast($('#epNf').checked ? 'Marcado: pediu NF' : 'Desmarcado: pediu NF'); if (S.aba === 'pedidos') telaPedidos(); };
  $('#epF').onchange = () => { const c = $('#epF').value === 'Consignado'; $('#epV').closest('div').style.display = c ? 'none' : ''; $('#epOk').textContent = c ? '🤝 Virar consignado' : 'Salvar' + (o.bling_id ? ' e atualizar no Bling' : ''); };
  $('#epOk').onclick = async () => {
    // virar consignado: o pedido deixa de ser venda (sai do app e do Bling); o que ficou no expositor continua registrado e a próxima reposição cobra só o vendido
    if ($('#epF').value === 'Consignado') {
      const F = pedFin(o.id); if (nfeOk(F.nfe) || F.pago) return toast('Este pedido já tem nota autorizada ou está pago: não dá para virar consignado');
      if (!confirm(`Virar consignado?\n\nO pedido nº ${o.bling_pedido_id || o.numero || ''} (${brl(o.valor)}) deixa de ser venda: é excluído no app${o.bling_id ? ' e no Bling' : ''}. O que ficou no expositor continua registrado, e na próxima reposição o ${p.nome} paga só o que vendeu. ${o.tipo === 'abertura' ? 'O cliente vai para a etapa Consignado.' : ''}`)) return;
      $('#epOk').disabled = true; $('#epOk').textContent = 'Convertendo…';
      try {
        if (o.bling_id) { try { await db.bling('excluir_pedido', { pedido_id: o.id }); } catch (e) { if (!confirm('O Bling não excluiu o pedido (' + e.message + '). Continuar só no app? Depois exclua no Bling.')) { $('#epOk').disabled = false; $('#epOk').textContent = '🤝 Virar consignado'; return; } } }
        await db.excluirPedido(o.id, null);
        await db.atualizarPdv(o.pdv_id || p.id, { condicao: 'Consignado', ...(o.tipo === 'abertura' ? { etapa: 'consignado', etapa_motivo: 'Venda virou consignado' } : {}) });
        fecharModal(); toast(`🤝 ${p.nome} agora está em consignado: cobra só o vendido na próxima reposição`); await recarregar(); if (S.aba === 'pedidos') telaPedidos(); else if (S.aba === 'pedcli') telaPedidosCliente();
      } catch (e) { $('#epOk').disabled = false; $('#epOk').textContent = '🤝 Virar consignado'; erro(e); }
      return;
    }
    const itens = prods.map(pr => ({ produto_id: pr.id, quantidade: +document.querySelector(`.epQ[data-p="${pr.id}"]`).value || 0, bonificado: +document.querySelector(`.epB[data-p="${pr.id}"]`).value || 0, preco_unit: +document.querySelector(`.epP[data-p="${pr.id}"]`).value || 0 }));
    if (!itens.some(i => i.quantidade > 0)) return toast('O pedido precisa ter pelo menos um item cobrado (para zerar, use Excluir)');
    $('#epOk').disabled = true; $('#epOk').textContent = 'Salvando…';
    try { const r = await db.editarPedido(o.id, { itens, condicao: $('#epF').value, vencimento: $('#epV').value || null });
      let msg = `Pedido editado: ${brl(r.valor)} · ${r.unidades} un.`;
      if (o.bling_id) { try { const ra = await db.bling('atualizar_pedido', { pedido_id: o.id }); estoqueBling(o.id, 'relancar'); msg += ` · atualizado no Bling (nº ${o.bling_pedido_id || o.bling_id})`;
          if (ra?.contas?.atualizadas) msg += ` · conta${ra.contas.atualizadas > 1 ? 's' : ''} a receber atualizada${ra.contas.atualizadas > 1 ? 's' : ''}`; if (ra?.frete?.criada) msg += ' · conta a pagar do frete criada'; else if (ra?.frete?.atualizada) msg += ' · conta do frete atualizada';
          const av = [ra?.contas?.aviso, ra?.frete?.aviso].filter(Boolean); if (av.length) setTimeout(() => alert(av.join('\n\n')), 400); }
        catch (e) { fecharModal(); await recarregar(); return modal(`<h3>Salvo no app, mas o Bling não aceitou a edição</h3><p style="font-size:13px;color:var(--t-bad)">${esc(e.message)}</p><p style="color:var(--soft)">Se o pedido já foi atendido/faturado no Bling, ele pode não aceitar mudanças. Ajuste por lá ou use "Excluir e refazer".</p><div class="row" style="justify-content:flex-end"><button class="btn pri" onclick="fecharModal()">Ok</button></div>`); } }
      fecharModal(); toast(msg); await recarregar(); if (S.aba === 'pedidos') telaPedidos(); else if (S.aba === 'pedcli') telaPedidosCliente(); }
    catch (e) { $('#epOk').disabled = false; $('#epOk').textContent = 'Salvar'; erro(e); } };
}
// um pedido em detalhe: itens, pagamento e a contagem do expositor (tinha, vendeu, trocas, repôs, bonificação, ficou); dá para excluir e refazer
// o Bling recusou por falta de dado do cliente (CEP, endereço, CNPJ): abre o cadastro para completar, atualiza o cliente no Bling e tenta de novo
const erroDeCliente = m => /cep|endere[cç]o|munic[ií]pio|bairro|cnpj|cpf|documento do (cliente|destinat)|destinat[aá]rio/i.test(String(m || ''));
async function corrigirClienteETentar(pdvId, msg, tentar) {
  const p = S.pdvs.find(x => x.id === pdvId); if (!p) return false;
  toast('O Bling pediu dados do cliente: ' + msg); const ok = await cadastroFiscal(p); if (!ok) return false;
  try { await db.bling('sincronizar_cliente', { pdv_id: p.id }); } catch (e) { toast('Cliente não atualizado no Bling: ' + msgBling(e)); return false; }
  await tentar(); return true;
}
async function verPedido(id, p) {
  modal('<div class="loading">Abrindo o pedido…</div>');
  let d; try { d = await db.detalhePedido(id); } catch (e) { fecharModal(); return erro(e); }
  const o = d.pedido, pr = Object.fromEntries(S.base.produtos.map(x => [x.id, x])), porCod = {}; S.base.produtos.forEach(x => { if (x.bling_codigo) porCod[x.bling_codigo] = x; });
  const nomeP = x => x ? `${(x.linha || '').split(' ')[0]} ${x.sabor}` : '—';
  const bon = Object.fromEntries(d.itens.filter(i => +i.bonificado).map(i => [i.produto_id, +i.bonificado])), cob = Object.fromEntries(d.itens.map(i => [i.produto_id, +i.quantidade]));
  const its = d.itens.length ? d.itens.filter(i => +i.quantidade > 0).map(i => ({ pid: i.produto_id, n: nomeP(pr[i.produto_id]), q: +i.quantidade, u: +i.preco_unit, v: +i.quantidade * +i.preco_unit }))
    : d.bitens.map(i => ({ pid: porCod[i.codigo]?.id, n: porCod[i.codigo] ? nomeP(porCod[i.codigo]) : i.descricao || i.codigo, q: +i.quantidade, u: +i.valor, v: +i.quantidade * +i.valor - (+i.desconto || 0) }));
  const encP = Object.fromEntries(d.contagens.map(c => [c.produto_id, +c.encontrado || 0])), temEnc = d.contagens.length > 0, encT = null;
  const encTot = its.reduce((a, i) => a + (encP[i.pid] || 0), 0);
  const cs = d.contagens.slice().sort((a, b) => a.produto_id - b.produto_id), soma = k => cs.reduce((a, c) => a + (+c[k] || 0), 0);
  const repCob = c => cob[c.produto_id] ?? Math.max(0, (+c.reposto || 0) - (+c.troca || 0) - (bon[c.produto_id] || 0));
  const tabC = cs.length ? `<h4 style="margin:14px 0 6px">Contagem do expositor</h4><div style="overflow-x:auto"><table class="dped"><tr><th>Produto</th><th>Tinha</th><th>Encontrou</th><th>Vendeu</th><th>Trocas</th><th>Repôs</th><th>Bonif.</th><th>Ficou</th></tr>
     ${cs.map(c => `<tr><td>${esc(nomeP(pr[c.produto_id]))}</td><td>${c.deixado_anterior}</td><td>${c.encontrado}</td><td><b>${c.sellout ?? Math.max(0, c.deixado_anterior - c.encontrado)}</b></td><td>${c.troca || '—'}</td><td>${repCob(c) || '—'}</td><td>${bon[c.produto_id] || '—'}</td><td>${c.deixado_agora ?? ''}</td></tr>`).join('')}
     <tr style="font-weight:700"><td>Total</td><td>${soma('deixado_anterior')}</td><td>${soma('encontrado')}</td><td>${soma('sellout')}</td><td>${soma('troca')}</td><td>${cs.reduce((a, c) => a + repCob(c), 0)}</td><td>${Object.values(bon).reduce((a, b) => a + b, 0)}</td><td>${soma('deixado_agora')}</td></tr></table></div>
     <small style="color:var(--mute)">Tinha = deixado na reposição anterior · Vendeu = tinha − encontrou · Repôs = cobrado no pedido · Ficou = encontrou − trocas + tudo que foi colocado</small>`
    : `<p style="color:var(--mute);margin:12px 0 0">${o.visita_id ? 'Esta visita não tem contagem do expositor (venda registrada sem contar).' : 'Pedido sem contagem do expositor.'}</p>`;
  const doBling = o.bling_status === 'importado' && !o.criado_por;
  modal(`<h3 style="margin-top:0">Pedido ${esc(o.bling_pedido_id || o.numero || '')} · ${new Date(o.criado_em).toLocaleDateString('pt-BR')}</h3>
   <p style="color:var(--soft);margin:0"><a href="#" id="vpPerfil" style="color:var(--choc);font-weight:700;text-decoration:underline" title="Abrir o perfil do negócio">${esc(p.nome)}</a>${seloNF(o.id)} · ${o.tipo === 'abertura' ? 'abertura' : 'reposição'}${d.visita?.perfis?.nome ? ' · por ' + esc(d.visita.perfis.nome) : ''} · ${o.bling_id ? 'no Bling' : doBling ? 'veio do Bling' : 'não enviado ao Bling'}</p>
   <p style="margin:6px 0 0">Pagamento: <b>${esc(o.condicao || '—')}</b>${o.vencimento ? ' · vence ' + dstr(o.vencimento + 'T12:00') : ''}${Array.isArray(o.pagamentos) && o.pagamentos.length > 1 ? '<br><small>' + o.pagamentos.map(x => `${esc(x.forma)} ${brl(x.valor)}${x.vencimento ? ' (' + dstr(x.vencimento + 'T12:00') + ')' : ''}`).join(' · ') + '</small>' : ''}${+o.frete ? ` · frete ${brl(o.frete)}` : ''}</p>
   ${blocoFinPedido(o)}
   <h4 style="margin:14px 0 6px">Itens cobrados</h4>${its.length ? `<table class="dped"><tr><th>Produto</th>${temEnc ? '<th title="Quantas unidades havia no expositor quando chegou">Encontrado</th>' : ''}<th>Qtd.</th><th>Preço</th><th style="text-align:right">Valor</th></tr>${its.map(i => `<tr><td>${esc(i.n)}</td>${temEnc ? `<td>${encP[i.pid] ?? '—'}</td>` : ''}<td>${i.q}</td><td>${brl(i.u)}</td><td style="text-align:right">${brl(i.v)}</td></tr>`).join('')}<tr style="font-weight:700"><td>Total</td>${temEnc ? `<td>${encTot}</td>` : ''}<td>${its.reduce((a, i) => a + i.q, 0)}</td><td></td><td style="text-align:right">${brl(o.valor)}</td></tr></table>` : '<small style="color:var(--mute)">sem itens detalhados</small>'}
   ${tabC}${d.visita?.observacao ? `<p style="background:var(--sand);padding:8px 10px;border-radius:8px;margin:10px 0 0">${esc(d.visita.observacao)}</p>` : ''}
   <div class="row" style="margin-top:16px;justify-content:space-between;flex-wrap:wrap;gap:8px">
    ${doBling ? '<small style="color:var(--mute)">Pedido importado do Bling: edite ou exclua por lá.</small>' : '<div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn car" id="vpEdit">✏️ Editar pedido</button><button class="btn" id="vpExc" style="color:var(--t-bad)">Excluir pedido</button><button class="btn" id="vpRef">Excluir e refazer</button></div>'}
    <button class="btn pri" onclick="fecharModal()">Fechar</button></div>`);
  ligarFinPedido(o, p);
  // nota emitida direto no Bling: ao abrir o pedido, busca a nota ligada a ele e passa a mostrar DANFE e WhatsApp
  if (o.bling_id && !nfeOk(pedFin(o.id).nfe) && !verPedido._sinc?.[o.id]) { (verPedido._sinc = verPedido._sinc || {})[o.id] = 1;
    db.bling('ler', { caminho: '/pedidos/vendas/' + o.bling_id }).then(r => (r?.data ?? r)?.notaFiscal?.id).then(nid => nid && db.bling('ler', { caminho: '/nfe/' + nid }))
      .then(async r => { const n = r?.data ?? r; if (!n?.id || ![5, 6, 7].includes(+n.situacao)) return;
        await salvarPedFin(o.id, { nfe: { id: n.id, numero: n.numero, serie: n.serie, situacao: n.situacao, chave: n.chaveAcesso || null, linkDanfe: n.linkDanfe || null, linkPDF: n.linkPDF || null, valor: n.valorNota, enviada: true } });
        if ($('#vpPdf')) verPedido(id, p); }).catch(() => { }); }
  if ($('#vpPerfil')) $('#vpPerfil').onclick = e => { e.preventDefault(); fecharModal(); abrirPerfil(o.pdv_id || p.id); };
  if (doBling) return;
  const excluir = async refazer => {
    modal(`<h3>Excluir o pedido de ${new Date(o.criado_em).toLocaleDateString('pt-BR')} (${brl(o.valor)})?</h3><p style="color:var(--soft)">Apaga o pedido${o.visita_id ? ' e a visita/contagem ligada a ele' : ''} no app${o.bling_id ? ` e <b>exclui o pedido nº ${esc(o.bling_pedido_id || o.bling_id)} no Bling</b>` : ''}. Não dá para desfazer.${refazer ? ' Em seguida abre a tela para lançar de novo, já preenchida.' : ''}</p>
     <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="vpOk" style="background:#7A2414;border-color:var(--t-bad)">${refazer ? 'Excluir e refazer' : 'Excluir'}</button></div>`);
    $('#vpOk').onclick = async () => { $('#vpOk').disabled = true; $('#vpOk').textContent = 'Excluindo…';
      try { if (o.bling_id) await db.bling('excluir_pedido', { pedido_id: o.id }); await db.excluirPedido(o.id, o.visita_id || null); }
      catch (e) { fecharModal(); return modal(`<h3>Não deu para excluir</h3><p style="font-size:13px;color:var(--t-bad)">${esc(e.message)}</p><p style="color:var(--soft)">Se o Bling recusou (por exemplo, pedido já faturado), cancele por lá primeiro.</p><div class="row" style="justify-content:flex-end"><button class="btn pri" onclick="fecharModal()">Ok</button></div>`); }
      fecharModal(); toast(o.bling_id ? `Pedido excluído, também no Bling (nº ${o.bling_pedido_id || o.bling_id})` : 'Pedido excluído'); await recarregar();
      if (!refazer) return telaPedidosCliente();
      if (cs.length && d.visita?.tipo === 'reposicao') { S.reabrir = { pdvId: p.id, contagens: cs, condicao: o.condicao, vencimento: o.vencimento, bonif: bon }; S.contando = p.id; S.repVolta = { aba: 'perfil', id: p.id }; irPara('reposicao'); }
      else { S.prefillVenda = { pdv: p.id, q: Object.fromEntries(d.itens.filter(i => +i.quantidade > 0).map(i => [i.produto_id, +i.quantidade])) }; S.abPdv = p.id; S.vendaVolta = { aba: 'perfil', id: p.id }; irPara('abertura'); } }; };
  $('#vpExc').onclick = () => excluir(false); $('#vpRef').onclick = () => excluir(true);
  $('#vpEdit').onclick = () => editarPedidoModal(o, d, p);
}

/* =================== pedidos =================== */
// histórico de todos os pedidos: em aberto, finalizados, cancelados, com erro no Bling e as entregas agendadas; tocar abre os detalhes
const situacaoPed = o => { const s = (o.bling_situacao || '').toLowerCase();
  if (/cancel/.test(s)) return { k: 'cancelado', n: 'Cancelado', c: 'var(--bg-bad)' };
  if (o.bling_status === 'erro' || (o.bling_status === 'pendente' && !o.bling_id)) return { k: 'erro', n: o.bling_status === 'erro' ? 'Erro no Bling' : 'Não enviado', c: 'var(--bg-bad)' };
  if (/atendid|finaliz|faturad|conclu|entregue/.test(s)) return { k: 'finalizado', n: o.bling_situacao, c: 'var(--bg-ok)' };
  if (!o.bling_id && o.bling_status !== 'importado') return { k: 'app', n: 'Só no app', c: 'var(--sand)' };
  return { k: 'aberto', n: o.bling_situacao || 'Em aberto', c: 'var(--bg-warn)' }; };
async function telaPedidos() {
  const F = S.pdF = S.pdF || { per: 'hoje', sit: '', vend: '', tipo: '', q: '' };
  const h0 = new Date(); h0.setHours(0, 0, 0, 0);
  if (!['hoje', 'mes', 'mesant', '3m', 'custom'].includes(F.per)) F.per = 'hoje';
  const de = F.per === 'hoje' ? h0 : F.per === 'mes' ? new Date(h0.getFullYear(), h0.getMonth(), 1) : F.per === 'mesant' ? new Date(h0.getFullYear(), h0.getMonth() - 1, 1) : F.per === '3m' ? new Date(h0.getFullYear(), h0.getMonth() - 3, h0.getDate() + 1) : new Date((F.de || hojeISO()) + 'T00:00');
  const ate = F.per === 'mesant' ? new Date(h0.getFullYear(), h0.getMonth(), 1) : F.per === 'custom' ? new Date(new Date((F.ate || hojeISO()) + 'T00:00').getTime() + DIA) : new Date(+h0 + DIA);
  $('#main').innerHTML = '<section class="view on"><div class="dash pnl"><div class="loading">Carregando os pedidos…</div></div></section>';
  let ls, perfis; try { [ls, perfis] = await Promise.all([db.listarPedidos(de.toISOString(), ate.toISOString()), S.perfisCache || db.perfisLista()]); S.perfisCache = perfis; } catch (e) { return erro(e); }
  const nomeP = id => (perfis.find(p => p.id === id)?.nome || '').split(' ')[0];
  // consignados em aberto (não são pedido ainda: o que ficou no cliente até o acerto)
  const prodC = Object.fromEntries(S.base.produtos.map(x => [x.id, x])), cliC = S.pdvs.filter(p => p.etapa === 'consignado');
  let cons = []; try { cons = (await db.consignadosAbertos(cliC.map(p => p.id))).map(v => { const p = S.pdvs.find(x => x.id === v.pdv_id), its = v.contagens.filter(c => +c.reposto > 0).map(c => { const pr = prodC[c.produto_id], pu = +(p.precos?.[c.produto_id] ?? pr?.preco ?? 0); return { nome: pr?.nome || 'Produto', q: +c.reposto, pu, v: +c.reposto * pu }; });
    return { v, p, its, un: its.reduce((a, x) => a + x.q, 0), val: its.reduce((a, x) => a + x.v, 0), dias: Math.floor((Date.now() - new Date(v.em)) / DIA) }; }).sort((a, b) => new Date(b.v.em) - new Date(a.v.em)); } catch (e) { }
  const verCons = c => { modal(`<h3>🤝 Consignado · <a href="#" id="vcPerf">${esc(c.p.nome)}</a></h3><p style="color:var(--soft);margin-top:0">Deixado em ${dstr(c.v.em)} · há ${c.dias} dia${c.dias === 1 ? '' : 's'}${c.v.usuario_id ? ' · por ' + esc(nomeP(c.v.usuario_id)) : ''}. Ainda não é venda: nada no Bling.</p>
    <table class="dped"><tr><th>Produto</th><th style="text-align:right">Qtd.</th><th style="text-align:right">Preço</th><th style="text-align:right">Total</th></tr>${c.its.map(x => `<tr><td>${esc(x.nome)}</td><td style="text-align:right">${fmt(x.q)}</td><td style="text-align:right">${brl(x.pu)}</td><td style="text-align:right">${brl(x.v)}</td></tr>`).join('')}<tr><td><b>Total deixado</b></td><td style="text-align:right"><b>${fmt(c.un)}</b></td><td></td><td style="text-align:right"><b>${brl(c.val)}</b></td></tr></table>
    ${c.v.observacao ? `<p style="color:var(--soft);font-size:13px">${esc(c.v.observacao)}</p>` : ''}<p style="color:var(--mute);font-size:12px">No acerto, abra em Repor: conte o que sobrou e cobre só o vendido. O pedido vai para o Bling (Em aberto, ou Atendido se marcar Pago) e o cliente vira cliente normal.</p>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:10px"><button class="btn" onclick="fecharModal()">Fechar</button><button class="btn pri" id="vcRep">Abrir em Repor para efetivar</button></div>`);
    $('#vcPerf').onclick = e => { e.preventDefault(); fecharModal(); abrirPerfil(c.p.id); };
    $('#vcRep').onclick = () => { fecharModal(); S.contando = c.p.id; S.repVolta = { aba: 'pedidos' }; irPara('reposicao'); }; };
  let ENC = {}; db.encontradosDosPedidos(ls.filter(o => o.tipo !== 'abertura')).then(r => { ENC = r; if (S.aba === 'pedidos' && Object.keys(r).length) desenha(); }).catch(() => { });
  const encs = Object.entries(S.base.regras.encomendas || {}).map(([id, e]) => ({ id, e, p: S.pdvs.find(x => x.id === id) })).filter(x => x.p).sort((a, b) => String(a.e.data || '').localeCompare(String(b.e.data || '')));
  const desenha = () => {
    const q = F.q.toLowerCase(), f = ls.map(o => ({ ...o, st: situacaoPed(o) })).filter(o => (!F.sit || o.st.k === F.sit) && (!F.tipo || o.tipo === F.tipo) && (!F.vend || (F.vend === 'bling' ? !o.criado_por : o.criado_por === F.vend)) && (!q || (o.pdvs?.nome || '').toLowerCase().includes(q) || String(o.numero).includes(q) || String(o.bling_pedido_id || '').includes(q)));
    // ordenar tocando no título da coluna (toque de novo inverte)
    const ORD = { data: o => o.criado_em, num: o => +(o.bling_pedido_id || 0) || +o.numero || 0, cli: o => (o.pdvs?.nome || '').toLowerCase(), tipo: o => o.tipo || '', pag: o => (o.condicao || '').toLowerCase(), vend: o => o.criado_por ? nomeP(o.criado_por).toLowerCase() : 'zz', sit: o => o.st.n.toLowerCase(), val: o => +o.valor || 0 };
    F.ord = F.ord || 'data'; if (F.desc === undefined) F.desc = true;
    f.sort((a, b) => { const x = ORD[F.ord](a), y = ORD[F.ord](b); return (x < y ? -1 : x > y ? 1 : 0) * (F.desc ? -1 : 1); });
    const th = (k, n, st = '') => `<th data-ord="${k}" style="cursor:pointer;user-select:none;${st}" title="Ordenar">${n}${F.ord === k ? (F.desc ? ' ▼' : ' ▲') : ''}</th>`;
    const cont = k => ls.filter(o => situacaoPed(o).k === k).length, tot = f.filter(o => o.st.k !== 'cancelado').reduce((a, o) => a + (+o.valor || 0), 0);
    $('#pdCorpo').innerHTML = `<div class="row" style="gap:6px;flex-wrap:wrap">${[['', 'Todos', ls.length + cons.length], ['aberto', 'Em aberto', cont('aberto')], ['finalizado', 'Finalizados', cont('finalizado')], ['consignado', '🤝 Consignados', cons.length], ['app', 'Só no app', cont('app')], ['erro', 'Erro / não enviado', cont('erro')], ['cancelado', 'Cancelados', cont('cancelado')]].map(([k, n, c]) => `<button class="mini ${F.sit === k ? 'on' : ''}" data-st="${k}">${n} (${c})</button>`).join('')}</div>
     ${F.sit === 'consignado' ? `<div class="kpis"><div class="kpi"><small>Clientes em consignado</small><b>${cons.length}</b></div><div class="kpi"><small>Mercadoria na rua</small><b>${brl(cons.reduce((a, c) => a + c.val, 0))}</b></div><div class="kpi"><small>Unidades</small><b>${fmt(cons.reduce((a, c) => a + c.un, 0))}</b></div></div>
     <div class="panel" style="overflow-x:auto">${cons.length ? `<p class="psub">Mercadoria deixada sem cobrança, independente do período. Toque para ver os itens ou abrir em Repor e efetivar.</p><table class="dped"><tr><th>Deixado em</th><th>Cliente</th><th>Itens</th><th>Há</th><th style="text-align:right">Valor</th><th></th></tr>${cons.map((c, i) => !q || c.p.nome.toLowerCase().includes(q) ? `<tr class="lnk" data-cons="${i}"><td>${dstr(c.v.em)}</td><td><b>${esc(c.p.nome)}</b>${c.p.bairro ? `<br><small style="color:var(--mute)">${esc(c.p.bairro)}</small>` : ''}</td><td><small>${esc(c.its.map(x => x.q + '× ' + x.nome).join(', '))}</small></td><td><span class="fst" style="--c:#C9A46A">${c.dias} dia${c.dias === 1 ? '' : 's'}</span></td><td style="text-align:right"><b>${brl(c.val)}</b><br><small style="color:var(--mute)">${fmt(c.un)} un.</small></td><td><button class="mini" data-crep="${i}">Repor</button></td></tr>` : '').join('')}</table>` : '<p class="empty">Nenhum cliente em consignado agora.</p>'}</div>` : `
     <div class="kpis"><div class="kpi"><small>Pedidos</small><b>${f.length}</b></div><div class="kpi"><small>Valor (sem cancelados)</small><b>${brl(tot)}</b></div><div class="kpi"><small>Ticket médio</small><b>${f.length ? brl(tot / Math.max(1, f.filter(o => o.st.k !== 'cancelado').length)) : '—'}</b></div><div class="kpi"><small>Unidades</small><b>${fmt(f.filter(o => o.st.k !== 'cancelado').reduce((a, o) => a + (+o.unidades || 0), 0))}</b></div></div>
     ${cons.length && !F.sit ? `<div class="panel pd-cons" style="overflow-x:auto"><h3>🤝 Consignados em aberto (${cons.length}) · ${brl(cons.reduce((a, c) => a + c.val, 0))}</h3><p class="psub">Mercadoria deixada sem cobrança. Toque para ver os itens ou em Repor para efetivar.</p><table class="dped"><tr><th>Deixado em</th><th>Cliente</th><th>Itens</th><th>Há</th><th style="text-align:right">Valor</th><th></th></tr>${cons.map((c, i) => !q || c.p.nome.toLowerCase().includes(q) ? `<tr class="lnk" data-cons="${i}"><td>${dstr(c.v.em)}</td><td><b>${esc(c.p.nome)}</b>${c.p.bairro ? `<br><small style="color:var(--mute)">${esc(c.p.bairro)}</small>` : ''}</td><td><small>${esc(c.its.map(x => x.q + '× ' + x.nome).join(', '))}</small></td><td><span class="fst" style="--c:#C9A46A">${c.dias} dia${c.dias === 1 ? '' : 's'}</span></td><td style="text-align:right"><b>${brl(c.val)}</b><br><small style="color:var(--mute)">${fmt(c.un)} un.</small></td><td><button class="mini" data-crep="${i}">Repor</button></td></tr>` : '').join('')}</table></div>` : ''}
     ${encs.length && !F.sit ? `<div class="panel"><h3>📦 Entregas agendadas (${encs.length})</h3><p class="psub">Pedidos salvos para entrega: viram pedido quando você fechar no cliente</p><table class="dped"><tr><th>Entrega</th><th>Cliente</th><th>Tipo</th><th>Por</th><th></th></tr>${encs.map(x => `<tr><td>${x.e.data ? dstr(x.e.data + 'T12:00') : 'sem data'}${x.e.periodo && x.e.periodo !== 'dia_todo' ? ' · ' + PERIODOS_ENT[x.e.periodo].toLowerCase() : ''}</td><td><a href="#" data-cli="${x.id}"><b>${esc(x.p.nome)}</b></a></td><td>${x.e.tipo === 'venda' ? 'Venda' : 'Reposição'}${x.e.origem ? ' · ' + ORIGENS[x.e.origem] : ''}</td><td>${esc(x.e.por || '')}</td><td><button class="mini" data-abre="${x.id}" data-tp="${x.e.tipo}">abrir</button></td></tr>`).join('')}</table></div>` : ''}
     <div class="panel pd-peds" style="overflow-x:auto">${(cons.length || encs.length) && !F.sit && f.length ? `<h3>🧾 Pedidos (${f.length})</h3>` : ''}${f.length ? `<table class="dped"><tr>${th('data', 'Data')}${th('num', 'Nº')}${th('cli', 'Cliente')}${th('tipo', 'Tipo')}${th('pag', 'Pagamento')}${th('vend', 'Vendedor')}${th('sit', 'Situação')}<th title="Unidades encontradas no expositor na reposição">Encontrado</th>${th('val', 'Valor', 'text-align:right')}<th></th></tr>${f.map(o => `<tr class="lnk" data-ped="${o.id}" data-pdv="${o.pdv_id}"><td>${new Date(o.criado_em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })}<br><small style="color:var(--mute)">${new Date(o.criado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</small></td>
       <td>${o.bling_pedido_id ? 'Bling ' + esc(o.bling_pedido_id) : ''}${o.criado_por ? `<br><small style="color:var(--mute)">app ${o.numero}</small>` : ''}</td><td><b>${esc(o.pdvs?.nome || '—')}</b>${seloNF(o.id)}${o.pdvs?.bairro ? `<br><small style="color:var(--mute)">${esc(o.pdvs.bairro)}</small>` : ''}</td>
       <td>${o.tipo === 'abertura' ? 'Abertura' : 'Reposição'}</td><td>${esc(o.condicao || '—')}${o.vencimento ? `<br><small style="color:var(--mute)">vence ${dstr(o.vencimento + 'T12:00')}</small>` : ''}</td><td>${o.criado_por ? esc(nomeP(o.criado_por)) : '<small style="color:var(--mute)">Bling</small>'}</td>
       <td><span class="badge" style="background:${o.st.c}" title="${esc(o.bling_erro || '')}">${esc(o.st.n)}</span></td><td>${ENC[o.id] ? `<b>${fmt(ENC[o.id].enc)}</b> <small style="color:var(--mute)">un.</small>` : '<small style="color:var(--mute)">—</small>'}</td><td style="text-align:right"><b>${brl(+o.valor || 0)}</b><br><small style="color:var(--mute)">${fmt(+o.unidades || 0)} un.</small></td><td><button class="mini" data-pdf="${o.id}" title="Baixar o pedido em PDF">📄</button></td></tr>`).join('')}</table>` : '<p class="empty">Nenhum pedido com esses filtros.</p>'}</div>`}`;
    document.querySelectorAll('tr[data-cons]').forEach(tr => tr.onclick = () => verCons(cons[+tr.dataset.cons]));
    document.querySelectorAll('[data-crep]').forEach(b => b.onclick = e => { e.stopPropagation(); const c = cons[+b.dataset.crep]; S.contando = c.p.id; S.repVolta = { aba: 'pedidos' }; irPara('reposicao'); });
    document.querySelectorAll('[data-st]').forEach(b => b.onclick = () => { F.sit = b.dataset.st; desenha(); });
    document.querySelectorAll('th[data-ord]').forEach(t => t.onclick = () => { if (F.ord === t.dataset.ord) F.desc = !F.desc; else { F.ord = t.dataset.ord; F.desc = ['data', 'num', 'val'].includes(F.ord); } desenha(); });
    document.querySelectorAll('[data-pdf]').forEach(b => b.onclick = e => { e.stopPropagation(); const tr = b.closest('tr'); baixarPedidoPDF(b.dataset.pdf, S.pdvs.find(x => x.id === tr.dataset.pdv) || { id: tr.dataset.pdv, nome: ls.find(o => o.id === tr.dataset.ped)?.pdvs?.nome || 'Cliente' }, b); });
    document.querySelectorAll('tr[data-ped]').forEach(tr => tr.onclick = () => { const p = S.pdvs.find(x => x.id === tr.dataset.pdv) || { id: tr.dataset.pdv, nome: ls.find(o => o.id === tr.dataset.ped)?.pdvs?.nome || 'Cliente' }; verPedido(tr.dataset.ped, p); });
    document.querySelectorAll('[data-cli]').forEach(a => a.onclick = e => { e.preventDefault(); abrirPerfil(a.dataset.cli); });
    document.querySelectorAll('[data-abre]').forEach(b => b.onclick = () => { const id = b.dataset.abre; if (b.dataset.tp === 'venda') { S.abPdv = id; S.vendaVolta = { aba: 'pedidos' }; irPara('abertura'); } else { S.contando = id; S.repVolta = { aba: 'pedidos' }; irPara('reposicao'); } });
  };
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl">
   <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
    <div><label class="lb">Período</label><select id="pdPer">${[['hoje', 'Dia'], ['mes', 'Mês'], ['mesant', 'Mês passado'], ['3m', 'Últimos 3 meses'], ['custom', 'Personalizado']].map(([k, n]) => `<option value="${k}" ${F.per === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    ${F.per === 'custom' ? `<div><label class="lb">&nbsp;</label><button class="btn" id="pdCal">📅 ${dstr((F.de || hojeISO()) + 'T12:00')} – ${dstr((F.ate || hojeISO()) + 'T12:00')}</button></div>` : ''}
    <div><label class="lb">Tipo</label><select id="pdTipo"><option value="">Todos</option><option value="abertura" ${F.tipo === 'abertura' ? 'selected' : ''}>Abertura</option><option value="reposicao" ${F.tipo === 'reposicao' ? 'selected' : ''}>Reposição</option></select></div>
    <div><label class="lb">Vendedor</label><select id="pdVend"><option value="">Todos</option>${perfis.map(p => `<option value="${p.id}" ${F.vend === p.id ? 'selected' : ''}>${esc(p.nome)}</option>`).join('')}<option value="bling" ${F.vend === 'bling' ? 'selected' : ''}>Lançados no Bling</option></select></div>
    <div style="flex:1;min-width:180px"><label class="lb">Buscar</label><input id="pdQ" placeholder="Cliente ou número do pedido" value="${esc(F.q)}" style="width:100%"></div>
    <button class="btn pri" id="pdNova">+ Cadastrar venda</button></div><div id="pdCorpo"></div></div></section>`;
  $('#pdPer').onchange = e => { F.per = e.target.value; if (F.per === 'custom' && !F.de) { F.de = isoDe(new Date(Date.now() - 6 * DIA)); F.ate = hojeISO(); } telaPedidos(); if (F.per === 'custom') setTimeout(() => $('#pdCal')?.click(), 60); };
  if ($('#pdCal')) $('#pdCal').onclick = e => { e.stopPropagation(); calendarioFaixa($('#pdCal'), F.de, F.ate, (a, b) => { F.de = a; F.ate = b; telaPedidos(); }); };
  $('#pdTipo').onchange = e => { F.tipo = e.target.value; desenha(); }; $('#pdVend').onchange = e => { F.vend = e.target.value; desenha(); }; $('#pdQ').oninput = e => { F.q = e.target.value; desenha(); };
  $('#pdNova').onclick = () => irPara('abertura');
  desenha();
  // pedido já recebido (todas as contas baixadas no Bling ou marcado pago no app) vira "Atendido" sozinho; confere no máximo a cada 5 min
  if (!S.atRecTs || Date.now() - S.atRecTs > 5 * 60e3) { S.atRecTs = Date.now();
    db.bling('atender_recebidos').then(r => { const ids = new Set((r?.data ?? r)?.atendidos || []); if (!ids.size || S.aba !== 'pedidos') return;
      ls.forEach(o => { if (ids.has(o.id)) o.bling_situacao = 'Atendido'; }); desenha(); toast(`${ids.size} pedido${ids.size > 1 ? 's' : ''} recebido${ids.size > 1 ? 's' : ''} marcado${ids.size > 1 ? 's' : ''} como Atendido`); }).catch(() => { }); }
}

/* =================== financeiro (integrado ao Bling) =================== */
/* =================== painel financeiro =================== */
// 10 métricas: margem bruta, margem por cliente, perdas, CAC, payback/LTV, prazo de recebimento e mix, inadimplência, fluxo de caixa 30/60/90, ponto de equilíbrio e custo logístico
// Simples Nacional (LC 123/2006, tabelas da LC 155/2016): alíquota efetiva = (RBT12 × nominal − parcela a deduzir) ÷ RBT12
const SIMPLES = { I: { n: 'Anexo I · comércio (revenda)', f: [[180000, .04, 0], [360000, .073, 5940], [720000, .095, 13860], [1800000, .107, 22500], [3600000, .143, 87300], [4800000, .19, 378000]] },
  II: { n: 'Anexo II · indústria (produção própria)', f: [[180000, .045, 0], [360000, .078, 5940], [720000, .10, 13860], [1800000, .112, 22500], [3600000, .147, 85500], [4800000, .30, 720000]] } };
const tribCfg = () => ({ ativo: true, anexo_prod: 'II', anexo_rev: 'I', efetiva_prod: null, efetiva_rev: null, rbt12_manual: null, ...(S.base.regras.tributos || {}) });
function aliqSimples(anexo, rbt12) { const t = SIMPLES[anexo] || SIMPLES.II, k = t.f.findIndex(f => rbt12 <= f[0]), i = k < 0 ? 5 : k, [, nom, pd] = t.f[i]; return { faixa: i + 1, nominal: nom, efetiva: rbt12 > 0 ? Math.max(0, (rbt12 * nom - pd) / rbt12) : nom }; }
// RBT12: receita dos 12 meses anteriores ao mês de referência (início de atividade: média mensal × 12)
function rbt12De(D, ref) { const c = tribCfg(); if (+c.rbt12_manual > 0) return { v: +c.rbt12_manual, manual: true };
  const m0 = new Date(ref.getFullYear(), ref.getMonth(), 1), a = new Date(m0.getFullYear(), m0.getMonth() - 12, 1), ls = (D?.pedidos || []).filter(o => o.data >= a && o.data < m0 && o.valor > 0);
  if (!ls.length) return { v: 0, meses: 0 }; const pri = ls.reduce((x, o) => o.data < x ? o.data : x, m0), meses = Math.min(12, Math.max(1, (m0.getFullYear() - pri.getFullYear()) * 12 + m0.getMonth() - pri.getMonth())), tot = ls.reduce((x, o) => x + o.valor, 0);
  return { v: meses < 12 ? tot / meses * 12 : tot, meses }; }
function taxasTrib(D, ref) { const c = tribCfg(), R = rbt12De(D, ref), ap = aliqSimples(c.anexo_prod, R.v), ar = aliqSimples(c.anexo_rev, R.v);
  return { ativo: c.ativo !== false, c, rbt12: R, ap, ar, prod: c.ativo === false ? 0 : c.efetiva_prod != null && c.efetiva_prod !== '' ? +c.efetiva_prod / 100 : ap.efetiva, rev: c.ativo === false ? 0 : c.efetiva_rev != null && c.efetiva_rev !== '' ? +c.efetiva_rev / 100 : ar.efetiva }; }
// imposto de um pedido: itens de produção própria × taxa do anexo de indústria, revenda (sem ficha técnica) × taxa do anexo de comércio
function impostoPedido(D, o, T) { if (!T.ativo || !(o.valor > 0)) return 0; if (!o.itens?.length) return o.valor * T.prod; const cfg = custosCfg(), cache = D._rev = D._rev || {};
  return o.itens.reduce((a, i) => { if (cache[i.cod] == null) { const p = D.porCod?.[i.cod]; cache[i.cod] = !!(p && !custoProducao(cfg, p)); } return a + i.rec * (cache[i.cod] ? T.rev : T.prod); }, 0); }

// custo do km = gasolina ÷ consumo + desgaste (pneus, óleo, manutenção, depreciação); editado em Regras e metas
const finPrem = () => { const r = S.base.regras.fin_premissas || {}, x = { gasolina: 6.3, consumo: 10, custo_visita: 15, ...r };
  if (r.desgaste == null) x.desgaste = Math.max(0, Math.round(((r.custo_km ?? 1.2) - x.gasolina / (x.consumo || 1)) * 100) / 100);
  x.custo_km = x.gasolina / (+x.consumo || 1) + (+x.desgaste || 0); return x; };
async function telaFinPainel() {
  const F = S.fpF = S.fpF || { per: 'mes' }, h0 = new Date(); h0.setHours(0, 0, 0, 0);
  const ini = F.per === 'mes' ? new Date(h0.getFullYear(), h0.getMonth(), 1) : F.per === 'mesant' ? new Date(h0.getFullYear(), h0.getMonth() - 1, 1) : F.per === '3m' ? new Date(h0.getFullYear(), h0.getMonth() - 3, h0.getDate() + 1) : new Date((F.de || hojeISO()) + 'T00:00');
  const fim = F.per === 'mesant' ? new Date(h0.getFullYear(), h0.getMonth(), 1) : F.per === 'custom' ? new Date(new Date((F.ate || hojeISO()) + 'T00:00').getTime() + DIA) : new Date(+h0 + DIA);
  const len = +fim - +ini, iniA = new Date(+ini - len), dias = Math.max(1, Math.round(len / DIA));
  $('#main').innerHTML = '<section class="view on"><div class="dash pnl"><div class="loading">Calculando o financeiro (pedidos, contagens, rotas e Bling)…</div></div></section>';
  let D, peds, rec = [], pag = [], blingOk = true;
  try {
    if (!PV.dados || Date.now() - (PV.t || 0) > 10 * 60000) { PV.dados = prepararPainel(await db.painelDados()); PV.t = Date.now(); } D = PV.dados;
    peds = await db.listarPedidos(new Date(+iniA - 120 * DIA).toISOString(), new Date(Date.now() + DIA).toISOString());
    [rec, pag] = await Promise.all([finLer('/contas/receber', 20), finLer('/contas/pagar', 20)]).catch(() => { blingOk = false; return [[], []]; });
  } catch (e) { return erro(e); }
  const P = finPrem(), prod = D.prod, custoP = id => +(prod[id]?.custo || 0), hojeS = hojeISO();
  const no = (o, a, b) => o.data >= a && o.data < b && o.valor > 0;
  const pp = D.pedidos.filter(o => no(o, ini, fim)), ppA = D.pedidos.filter(o => no(o, iniA, ini));
  const N = numeros(pp), NA = numeros(ppA);
  // tributos do Simples Nacional: saem da margem (receita líquida − custo do produto)
  const T = taxasTrib(D, new Date(+fim - DIA)), TA = taxasTrib(D, new Date(+ini - DIA)), impO = new Map();
  const imp = o => { if (!impO.has(o.id)) impO.set(o.id, impostoPedido(D, o, o.data >= ini ? T : TA)); return impO.get(o.id); };
  const impP = pp.reduce((a, o) => a + imp(o), 0), impA = ppA.reduce((a, o) => a + imp(o), 0);
  N.imp = impP; N.margem -= impP; N.margemP = N.fat ? N.margem / N.fat : null; NA.margem -= impA;
  const pedInfo = Object.fromEntries(peds.map(o => [o.id, o]));
  // perdas: trocas (das contagens) e bonificações, a preço de custo
  const contP = (D.contagens || []).filter(c => c.visitas && new Date(c.visitas.em) >= ini && new Date(c.visitas.em) < fim);
  const trocaCli = {}; let custoTroca = 0; contP.forEach(c => { const v = (+c.troca || 0) * custoP(c.produto_id); custoTroca += v; trocaCli[c.visitas.pdv_id] = (trocaCli[c.visitas.pdv_id] || 0) + v; });
  const idsP = new Set(pp.map(o => o.id)), bonCli = {}; let custoBon = 0, custoBonAb = 0;
  (D.pitens || []).forEach(i => { if (!idsP.has(i.pedido_id) || !+i.bonificado) return; const o = D.pedidos.find(x => x.id === i.pedido_id), v = +i.bonificado * custoP(i.produto_id); custoBon += v; bonCli[o.pdv_id] = (bonCli[o.pdv_id] || 0) + v; if (o.tipo === 'abertura') custoBonAb += v; });
  const freteCli = {}; let freteNosso = 0, freteTot = 0; pp.forEach(o => { const x = pedInfo[o.id]; if (!x?.frete) return; freteTot += +x.frete; if (!x.frete_cobrado) { freteNosso += +x.frete; freteCli[o.pdv_id] = (freteCli[o.pdv_id] || 0) + +x.frete; } });
  const perdas = custoTroca + custoBon;
  // 2. margem de contribuição por cliente
  const mc = {}; pp.forEach(o => { const m = mc[o.pdv_id] = mc[o.pdv_id] || { fat: 0, cmv: 0 }; m.fat += o.valor; m.cmv += o.custo + imp(o); });
  const MC = Object.entries(mc).map(([id, m]) => { const v = m.fat - m.cmv - (trocaCli[id] || 0) - (bonCli[id] || 0) - (freteCli[id] || 0); return { id, nome: S.pdvs.find(p => p.id === id)?.nome || 'Cliente', fat: m.fat, v, p: m.fat ? v / m.fat : 0 }; }).sort((a, b) => b.v - a.v);
  // 4. CAC: expositor deixado + bonificação da abertura + visitas de prospecção, por cliente novo
  const B = base(D, ini, fim, iniA), novos = B.novos || 0;
  // CAC: expositor que cada cliente novo do período recebeu (1º registro do histórico; sem histórico, o expositor do cadastro), pelo custo em Regras e metas
  const hist = S.base.regras.expositores_hist || {}, expNovos = {};
  Object.entries(D.porPdv).forEach(([id, ps]) => { if (!(ps[0].data >= ini && ps[0].data < fim)) return; const p = S.pdvs.find(x => x.id === id), h = (hist[id] || [])[0];
    const eid = h ? h.expositor_id : p?.expositor_id; if (eid == null || eid === '') return; const e = S.base.expositores.find(x => String(x.id) === String(eid)); if (e) expNovos[e.id] = (expNovos[e.id] || 0) + 1; });
  const custoExp = Object.entries(expNovos).reduce((a, [id, n]) => a + n * +(S.base.expositores.find(x => String(x.id) === id)?.custo || 0), 0);
  const expTxt = Object.entries(expNovos).map(([id, n]) => { const e = S.base.expositores.find(x => String(x.id) === id); return `${n}× ${e.capacidade} un`; }).join(', ');
  const visProsp = (D.visitas || []).filter(v => v.tipo === 'prospeccao' && new Date(v.em) >= ini && new Date(v.em) < fim).length, custoProsp = visProsp * P.custo_visita;
  const cacTot = custoExp + custoBonAb + custoProsp, CAC = novos ? cacTot / novos : null;
  // 5. payback e LTV: margem mensal média por cliente que comprou nos últimos 90 dias
  const u90 = D.pedidos.filter(o => o.data >= new Date(Date.now() - 90 * DIA) && o.valor > 0), cl90 = new Set(u90.map(o => o.pdv_id)).size;
  const mMensal = cl90 ? u90.reduce((a, o) => a + o.valor - o.custo - impostoPedido(D, o, T), 0) / cl90 / 3 : 0, payback = CAC != null && mMensal > 0 ? CAC / mMensal : null, LTV = mMensal * 12;
  // 6. prazo médio de recebimento e mix
  let somaPz = 0, somaV = 0; const mix = {}; pp.forEach(o => { const x = pedInfo[o.id]; if (!x) return; const parc = Array.isArray(x.pagamentos) && x.pagamentos.length ? x.pagamentos : [{ forma: (x.condicao || 'Outro').replace(/^\d+×\s*/, ''), valor: o.valor, vencimento: x.vencimento }];
    parc.forEach(pc => { const v = +pc.valor || 0, d = pc.vencimento ? Math.max(0, Math.round((new Date(pc.vencimento + 'T12:00') - new Date(isoDe(o.data) + 'T12:00')) / DIA)) : 0; somaPz += d * v; somaV += v; const f = /boleto/i.test(pc.forma) ? 'Boleto' : /pix/i.test(pc.forma) ? 'Pix' : /cart/i.test(pc.forma) ? 'Cartão' : /dinheiro/i.test(pc.forma) ? 'Dinheiro' : 'Outro'; mix[f] = (mix[f] || 0) + v; }); });
  const PMR = somaV ? somaPz / somaV : null;
  // 7. inadimplência (Bling) e 8. fluxo de caixa
  const aberto = x => [1, 3].includes(+x.situacao), recA = rec.filter(aberto), pagA = pag.filter(aberto), atraso = x => Math.floor((new Date(hojeS) - new Date(x.vencimento)) / DIA);
  const venc = recA.filter(x => x.vencimento < hojeS), fx = [['Até 15 dias', 1, 15], ['16 a 30 dias', 16, 30], ['Mais de 30 dias', 31, 99999]].map(([n, a, b]) => { const ls = venc.filter(x => atraso(x) >= a && atraso(x) <= b); return { n, v: ls.reduce((s, x) => s + val(x.valor), 0), q: ls.length }; });
  const totRec = recA.reduce((s, x) => s + val(x.valor), 0), totVenc = venc.reduce((s, x) => s + val(x.valor), 0);
  const prev = peds.filter(o => o.bling_id && !pedFin(o.id).caixa && /em aberto/i.test(o.bling_situacao || '') && !rec.some(x => String(x.origem?.id) === String(o.bling_id)));
  const janela = (a, b) => { const de = isoDe(new Date(+h0 + a * DIA)), ate = isoDe(new Date(+h0 + b * DIA)); const dentro = v => a === 0 ? v <= ate : v > de && v <= ate;
    const ent = recA.filter(x => dentro(x.vencimento)).reduce((s, x) => s + val(x.valor), 0) + prev.filter(o => dentro(o.vencimento || hojeS)).reduce((s, o) => s + (+o.valor || 0), 0);
    const sai = pagA.filter(x => dentro(x.vencimento)).reduce((s, x) => s + val(x.valor), 0); return { ent, sai, saldo: ent - sai }; };
  const FC = [['Próximos 30 dias', 0, 30], ['31 a 60 dias', 30, 60], ['61 a 90 dias', 60, 90]].map(([n, a, b]) => ({ n, ...janela(a, b) })); let acum = 0; FC.forEach(x => { acum += x.saldo; x.acum = acum; });
  // 9. ponto de equilíbrio: custo fixo do mês (contas a pagar marcadas como fixo) ÷ margem de contribuição %
  const mRef = new Date(+fim - DIA), mIni = isoDe(new Date(mRef.getFullYear(), mRef.getMonth(), 1)), mFim = isoDe(new Date(mRef.getFullYear(), mRef.getMonth() + 1, 0));
  const fixoMes = pag.filter(x => classeConta(x) === 'fixo' && +x.situacao !== 4 && x.vencimento >= mIni && x.vencimento <= mFim).reduce((s, x) => s + val(x.valor), 0);
  const margemContrib = N.fat ? (N.margem - perdas - freteNosso) / N.fat : null, PE = fixoMes > 0 && margemContrib > 0 ? fixoMes / margemContrib : null;
  const fatMes = numeros(D.pedidos.filter(o => no(o, new Date(mRef.getFullYear(), mRef.getMonth(), 1), new Date(mRef.getFullYear(), mRef.getMonth() + 1, 1)))).fat;
  // 10. custo logístico: km das rotas (linha reta × 1,35, saindo e voltando da base) × custo do km + frete por nossa conta
  const bR = baseRota(), km2p = (a, b) => { const R = 6371, dLa = (b.lat - a.lat) * Math.PI / 180, dLo = (b.lng - a.lng) * Math.PI / 180, x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
  let km = 0, paradas = 0; (D.rotas || []).filter(r => r.data && new Date(r.data + 'T12:00') >= ini && new Date(r.data + 'T12:00') < fim && new Date(r.data + 'T12:00') <= new Date()).forEach(r => { const pts = (r.paradas || []).map(s => S.pdvs.find(p => p.id === s.id)).filter(p => p?.lat); if (!pts.length) return; paradas += pts.length; let a = bR; pts.forEach(p => { km += km2p(a, p) * 1.35; a = p; }); km += km2p(a, bR) * 1.35; });
  const custoLog = km * P.custo_km + freteNosso, logP = N.fat ? custoLog / N.fat : null;
  // ---- desenho (dashboard)
  const pctS = v => v == null || !isFinite(v) ? '—' : (Math.round(v * 1000) / 10).toString().replace('.', ',') + '%';
  const delta = (a, b, inv) => b ? (() => { const d = a / b - 1, bom = inv ? d <= 0 : d >= 0; return `<span class="fdl ${bom ? 'up' : 'dn'}">${d >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(d * 100))}%</span>`; })() : '<span class="fdl" style="color:var(--mute)">sem comparação</span>';
  const ST = { ok: ['Saudável', COR.bom], at: ['Atenção', COR.aviso], cr: ['Crítico', COR.ruim], nd: ['Sem dados', 'var(--neutro)'] };
  const st = k => `<span class="fst" style="--c:${ST[k][1]}">${ST[k][0]}</span>`;
  const faixa = (v, ok, at, menor = true) => v == null || !isFinite(v) ? 'nd' : menor ? (v <= ok ? 'ok' : v <= at ? 'at' : 'cr') : (v >= ok ? 'ok' : v >= at ? 'at' : 'cr');
  const barra = (v, max, cor, marca) => `<div class="kbar"><i style="width:${Math.max(0, Math.min(100, (v || 0) / max * 100))}%;background:${cor}"></i>${marca != null ? `<em style="left:${Math.min(100, marca / max * 100)}%"></em>` : ''}</div>`;
  // últimos 6 meses (faturamento e margem bruta), para as tendências
  const meses = [...Array(6)].map((_, k) => { const a = new Date(h0.getFullYear(), h0.getMonth() - 5 + k, 1), b = new Date(h0.getFullYear(), h0.getMonth() - 4 + k, 1); const ls = D.pedidos.filter(o => no(o, a, b)), x = numeros(ls), Tm = taxasTrib(D, a); x.margem -= ls.reduce((s2, o) => s2 + impostoPedido(D, o, Tm), 0); return { n: a.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''), ...x }; });
  const spark = (vals, cor) => { const W = 120, H = 34, mx = Math.max(...vals, 1), mn = Math.min(...vals, 0), Y = v => H - 3 - (v - mn) / (mx - mn || 1) * (H - 6), X = i => i * W / (vals.length - 1 || 1);
    return `<svg class="fspk" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${vals.map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join('')}" fill="none" stroke="${cor}" stroke-width="2" vector-effect="non-scaling-stroke"/><circle cx="${X(vals.length - 1)}" cy="${Y(vals[vals.length - 1])}" r="3" fill="${cor}"/></svg>`; };
  const mcR = N.fat ? N.margem - perdas - freteNosso : 0, mcRA = NA.margem;
  const hero = (n, v, sub, dl, sp, cls = '') => `<div class="fhero ${cls}"><small>${n}</small><b>${v}</b><div class="fhs">${dl}${sub ? `<span>${sub}</span>` : ''}</div>${sp || ''}</div>`;
  const card = (num, n, v, sub, stK, extra = '') => `<div class="fcard"><div class="fch"><small><em>${num}</em>${n}</small>${st(stK)}</div><b>${v}</b>${extra}<p>${sub}</p></div>`;
  const totMix = Object.values(mix).reduce((a, b) => a + b, 0);
  const perdP = N.fat ? perdas / N.fat : null, inadP = totRec ? totVenc / totRec : null, ltvCac = CAC ? LTV / CAC : null;
  const peP = PE ? fatMes / PE : null, mixOrd = Object.entries(mix).sort((a, b) => b[1] - a[1]), corMix = { Pix: COR.s1, Boleto: COR.s2, 'Cartão': COR.s3, Dinheiro: '#8b5cf6', Outro: 'var(--neutro)' };
  const agingCor = [COR.aviso, COR.s2, COR.ruim];
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl fdash">
   <div class="fhead"><div><h2>Painel financeiro</h2><small>${ini.toLocaleDateString('pt-BR')} a ${new Date(+fim - DIA).toLocaleDateString('pt-BR')} · comparado com os ${dias} dias anteriores</small></div>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><div class="fseg">${[['mes', 'Mês'], ['mesant', 'Mês passado'], ['3m', '3 meses'], ['custom', 'Personalizado']].map(([k, n]) => `<button data-fper="${k}" class="${F.per === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    ${F.per === 'custom' ? `<button class="btn" id="fpCal">📅 ${dstr((F.de || hojeISO()) + 'T12:00')} – ${dstr((F.ate || hojeISO()) + 'T12:00')}</button>` : ''}
    <span class="fst" style="--c:${blingOk ? COR.bom : COR.ruim}">${blingOk ? 'Bling conectado' : 'Bling indisponível'}</span></div></div>
   ${blingOk ? '' : '<p class="esteira" style="margin:0 0 12px">⚠️ Não consegui ler o Bling agora: inadimplência, fluxo de caixa e ponto de equilíbrio ficam incompletos.</p>'}
   <div class="fheros">
    ${hero('Faturamento', brl(N.fat), `${N.pedidos} pedidos · ${N.compradores} clientes`, delta(N.fat, NA.fat), spark(meses.map(m => m.fat), COR.s1))}
    ${hero('1 · Margem bruta', brl(N.margem), N.margemP == null ? '' : pctS(N.margemP) + ' do faturamento · após impostos', delta(N.margem, NA.margem), spark(meses.map(m => m.margem), COR.bom))}
    ${hero('Margem de contribuição', brl(mcR), N.fat ? `${pctS(mcR / N.fat)} · depois de perdas e frete` : '', delta(mcR, mcRA), '')}
    ${hero('Caixa · próximos 30 dias', brl(FC[0].saldo), `entra ${brl(FC[0].ent)} · sai ${brl(FC[0].sai)}`, `<span class="fdl ${FC[0].saldo >= 0 ? 'up' : 'dn'}">${FC[0].saldo >= 0 ? '▲ positivo' : '▼ negativo'}</span>`, '', FC[0].saldo < 0 ? 'neg' : '')}
   </div>
   <div class="fgrid">
    <div class="panel s8"><div class="fph"><h3>Faturamento e margem bruta · últimos 6 meses</h3>${legenda([{ nome: 'Faturamento', cor: COR.s1 }, { nome: 'Margem bruta (após impostos)', cor: COR.bom }])}</div>
     ${grafBarras('fpMes', meses.map(m => m.n), [{ nome: 'Faturamento', cor: COR.s1, vals: meses.map(m => m.fat) }, { nome: 'Margem bruta', cor: COR.bom, vals: meses.map(m => m.margem) }], 'R$', { h: 210 })}</div>
    <div class="panel s4"><div class="fph"><h3>9 · Ponto de equilíbrio</h3>${st(peP == null ? 'nd' : peP >= 1 ? 'ok' : peP >= 0.7 ? 'at' : 'cr')}</div>
     ${PE == null ? `<div class="fvazio"><b>—</b><p>Marque as contas fixas (aluguel, salários, contador, sistemas) em Contas a pagar, coluna Classe.</p><button class="btn" id="fpIrPagar">Marcar contas fixas</button></div>`
      : `<div class="fbig">${brl(PE)}</div><p class="psub">faturamento mínimo no mês para empatar</p>${barra(fatMes, Math.max(PE, fatMes) * 1.1, peP >= 1 ? COR.bom : COR.aviso, PE)}
       <div class="kmeta" style="margin-top:6px"><span>Faturado ${brl(fatMes)}</span><b>${Math.round(peP * 100)}%</b></div>
       <dl class="fdl2"><div><dt>Custo fixo do mês</dt><dd>${brl(fixoMes)}</dd></div><div><dt>Margem de contribuição</dt><dd>${pctS(margemContrib)}</dd></div><div><dt>${peP >= 1 ? 'Acima do equilíbrio' : 'Falta faturar'}</dt><dd>${brl(Math.abs(fatMes - PE))}</dd></div></dl>`}</div>
   </div>
   <div class="fcards">
    ${card('T', 'Impostos · Simples', T.ativo ? brl(impP) : '—', T.ativo ? `${N.fat ? pctS(impP / N.fat) + ' do faturamento · ' : ''}produção ${pctS(T.prod)} (anexo ${T.c.anexo_prod}${T.c.efetiva_prod != null && T.c.efetiva_prod !== '' ? ', informada' : ', faixa ' + T.ap.faixa}) · revenda ${pctS(T.rev)} (anexo ${T.c.anexo_rev}) · RBT12 ${brl(T.rbt12.v)}${T.rbt12.manual ? ' (informada)' : T.rbt12.meses < 12 ? ` (média de ${T.rbt12.meses} ${T.rbt12.meses === 1 ? 'mês' : 'meses'} × 12)` : ''}` : 'desligado em Regras e metas', T.ativo ? (T.ap.faixa <= 2 ? 'ok' : 'at') : 'nd', T.ativo ? `<div class="kmeta"><span>Faixa ${T.ap.faixa} de 6 · vai até ${brl(SIMPLES[T.c.anexo_prod].f[Math.min(5, T.ap.faixa - 1)][0])}</span></div>${barra(T.rbt12.v, SIMPLES[T.c.anexo_prod].f[Math.min(5, T.ap.faixa - 1)][0], COR.s1)}` : '')}
    ${card('3', 'Perdas', pctS(perdP), `${brl(perdas)} · trocas ${brl(custoTroca)} · bonificação ${brl(custoBon)}`, faixa(perdP, 0.03, 0.06), barra(perdP || 0, 0.1, perdP > 0.06 ? COR.ruim : perdP > 0.03 ? COR.aviso : COR.bom, 0.03))}
    ${card('4', 'CAC', CAC == null ? '—' : brl(CAC), `custo por cliente novo · ${novos} novo${novos === 1 ? '' : 's'} · expositores ${brl(custoExp)}${expTxt ? ` (${expTxt})` : ''} · bonificação ${brl(custoBonAb)} · ${visProsp} visitas ${brl(custoProsp)}`, CAC == null ? 'nd' : payback <= 3 ? 'ok' : payback <= 6 ? 'at' : 'cr')}
    ${card('5', 'Payback', payback == null ? '—' : (payback < 1 ? Math.round(payback * 30) + ' dias' : dec(payback) + ' meses'), `margem por cliente ${brl(mMensal)}/mês · LTV 12 meses ${brl(LTV)}`, faixa(ltvCac, 3, 1.5, false), ltvCac ? `<div class="kmeta"><span>LTV ÷ CAC</span><b>${dec(ltvCac)}×</b></div>${barra(ltvCac, Math.max(10, ltvCac), ltvCac >= 3 ? COR.bom : COR.aviso, 3)}` : '')}
    ${card('10', 'Logística', logP == null ? '—' : pctS(logP), `${brl(custoLog)} · ~${Math.round(km)} km × ${brl(P.custo_km)}/km + frete ${brl(freteNosso)}${paradas ? ` · ${brl(custoLog / paradas)} por parada` : ''}`, faixa(logP, 0.08, 0.12), barra(logP || 0, 0.25, logP > 0.12 ? COR.ruim : logP > 0.08 ? COR.aviso : COR.bom, 0.08))}
   </div>
   <div class="fgrid">
    <div class="panel s7"><div class="fph"><h3>8 · Fluxo de caixa projetado</h3>${legenda([{ nome: 'Entra', cor: COR.bom }, { nome: 'Sai', cor: COR.ruim }])}</div>
     ${grafBarras('fpFC', FC.map(x => x.n.replace('Próximos ', '')), [{ nome: 'Entra', cor: COR.bom, vals: FC.map(x => x.ent) }, { nome: 'Sai', cor: COR.ruim, vals: FC.map(x => x.sai) }], 'R$', { h: 180 })}
     <div class="fmini">${FC.map(x => `<div><small>${x.n}</small><b style="color:${x.saldo < 0 ? 'var(--t-bad)' : 'var(--t-ok)'}">${brl(x.saldo)}</b><span>acumulado ${brl(x.acum)}</span></div>`).join('')}</div></div>
    <div class="panel s5"><div class="fph"><h3>7 · Inadimplência</h3>${st(faixa(inadP, 0.05, 0.15))}</div>
     <div class="fduo"><div><small>Vencido</small><b style="color:${totVenc ? 'var(--t-bad)' : 'inherit'}">${brl(totVenc)}</b><span>${inadP == null ? '' : pctS(inadP) + ' do que há para receber'}</span></div><div><small>A receber em aberto</small><b>${brl(totRec)}</b><span>${recA.length} contas</span></div></div>
     <div class="fstack">${totVenc ? fx.map((x, i) => x.v ? `<i style="width:${x.v / totVenc * 100}%;background:${agingCor[i]}" data-tip="${x.n}: ${brl(x.v)}"></i>` : '').join('') : '<i style="width:100%;background:var(--sand)"></i>'}</div>
     ${legenda(fx.map((x, i) => ({ nome: `${x.n} · ${brl(x.v)} (${x.q})`, cor: agingCor[i], q: x.q })).filter(x => x.q || !totVenc))}
     ${venc.length ? `<table class="ftab"><tr><th>Quem está devendo</th><th>Atraso</th><th>Valor</th></tr>${venc.sort((a, b) => a.vencimento < b.vencimento ? -1 : 1).slice(0, 6).map(x => `<tr><td>${esc(nomeContato(x.contato))}</td><td>${atraso(x)} d</td><td><b>${brl(val(x.valor))}</b></td></tr>`).join('')}</table>` : '<p class="psub" style="margin-top:10px">Nenhuma conta vencida.</p>'}</div>
   </div>
   <div class="fgrid">
    <div class="panel s7"><div class="fph"><h3>2 · Margem de contribuição por cliente</h3></div><p class="psub">Faturamento − impostos − custo do produto − trocas − bonificação − frete por nossa conta</p>
     <div class="fcols"><div><p class="ftit">Mais lucrativos</p>${ranking(MC.slice(0, 6).map(x => ({ n: x.nome, v: x.v, c: COR.bom, tip: `${Math.round(x.p * 100)}% de ${brl(x.fat)}` })), 'R$')}</div>
     <div>${MC.filter(x => x.v < 0).length ? `<p class="ftit" style="color:var(--t-bad)">Dando prejuízo</p>${ranking(MC.filter(x => x.v < 0).slice(-6).reverse().map(x => ({ n: x.nome, v: -x.v, c: COR.ruim, tip: `fatura ${brl(x.fat)}` })), 'R$')}` : `<p class="ftit">Menor margem</p>${ranking(MC.filter(x => x.v >= 0).slice(-6).reverse().map(x => ({ n: x.nome, v: x.v, c: COR.s2, tip: `${Math.round(x.p * 100)}% de ${brl(x.fat)}` })), 'R$')}`}</div></div></div>
    <div class="panel s5"><div class="fph"><h3>6 · Prazo de recebimento e mix</h3></div>
     <div class="fduo"><div><small>Prazo médio</small><b>${PMR == null ? '—' : Math.round(PMR) + ' dias'}</b><span>ponderado pelo valor</span></div><div><small>Vendido a prazo</small><b>${totMix ? Math.round((mix.Boleto || 0) / totMix * 100) + '%' : '—'}</b><span>boleto</span></div></div>
     <div class="fstack">${mixOrd.map(([n, v]) => `<i style="width:${v / totMix * 100}%;background:${corMix[n]}" data-tip="${n}: ${brl(v)}"></i>`).join('') || '<i style="width:100%;background:var(--sand)"></i>'}</div>
     <table class="ftab">${mixOrd.map(([n, v]) => `<tr><td><i class="fsq" style="background:${corMix[n]}"></i>${n}</td><td>${Math.round(v / totMix * 100)}%</td><td><b>${brl(v)}</b></td></tr>`).join('')}</table></div>
   </div>
   <p class="fnota">Impostos: DAS do Simples Nacional sobre o faturamento (sem ICMS-ST ou DIFAL, se houver). Custo dos produtos: Regras e metas → Custos de produção. Km das rotas: linha reta × 1,35 a partir das paradas do Dia de rota, a ${brl(P.custo_km)}/km (gasolina ${brl(P.gasolina)}/L ÷ ${dec(P.consumo)} km/L + desgaste ${brl(P.desgaste)}/km). Visita de prospecção: ${brl(P.custo_visita)}. <a href="#" id="fpIrRegras">Editar em Regras e metas</a></p>
  </div></section>`;
  document.querySelectorAll('[data-fper]').forEach(b => b.onclick = () => { F.per = b.dataset.fper; if (F.per === 'custom' && !F.de) { F.de = isoDe(new Date(Date.now() - 29 * DIA)); F.ate = hojeISO(); } telaFinPainel(); if (F.per === 'custom') setTimeout(() => $('#fpCal')?.click(), 60); });
  if ($('#fpCal')) $('#fpCal').onclick = e => { e.stopPropagation(); calendarioFaixa($('#fpCal'), F.de, F.ate, (a, b) => { F.de = a; F.ate = b; telaFinPainel(); }); };
  if ($('#fpIrPagar')) $('#fpIrPagar').onclick = () => irPara('fpagar');
  $('#fpIrRegras').onclick = e => { e.preventDefault(); irPara('regras'); setTimeout(() => $('#logPanel')?.scrollIntoView({ behavior: 'smooth' }), 300); };
  document.querySelectorAll('.fstack i[data-tip]').forEach(i => { i.onmousemove = e => dica(e, esc(i.dataset.tip)); i.onmouseleave = () => dica(); });
  ligarGraficos($('#main section'));
}

// contas a receber, contas a pagar e caixas e bancos: leitura direto do Bling; criar conta, baixa total e lançamento no caixa gravam lá
const FIN = { nomes: (() => { try { return JSON.parse(localStorage.getItem('jg-fin-nomes') || '{}'); } catch (e) { return {}; } })() };
// classe de cada conta a pagar (para o ponto de equilíbrio e a margem): marcada na conta ou no fornecedor (vale para todas dele)
const CLASSES_FIN = { fixo: 'Custo fixo', insumo: 'Insumos (produção)', revenda: 'Mercadoria p/ revenda', variavel: 'Outro variável', invest: 'Investimento' };
// detalhe das contas (categoria, histórico): a lista do Bling não traz; o app lê uma vez e guarda neste aparelho
const CTDET = (() => { try { return JSON.parse(localStorage.getItem('jg-ctdet') || '{}'); } catch { return {}; } })();
const salvaCtDet = () => { try { localStorage.setItem('jg-ctdet', JSON.stringify(CTDET)); } catch { } };
async function buscarCtDet(tipo, ls, depois) { const falta = ls.map(x => String(x.id)).filter(id => !(id in CTDET) || !('forma' in CTDET[id])); if (!falta.length || buscarCtDet.rodando) return; buscarCtDet.rodando = true;
  try { for (let i = 0; i < falta.length; i += 40) { const r = await db.bling('contas_detalhes', { caminho: tipo, itens: falta.slice(i, i + 40) }); Object.assign(CTDET, r?.data ?? r ?? {}); salvaCtDet(); } depois(); } catch (e) { console.warn('detalhes', e); } finally { buscarCtDet.rodando = false; } }
const formasAtivas = () => (FIN.formas || []).filter(f => f.situacao == null || +f.situacao === 1);
const nomeForma = id => (FIN.formas || []).find(f => String(f.id) === String(id))?.descricao || 'forma ' + id;
const catConta = x => x.categoria?.id || CTDET[String(x.id)]?.categoria || null;
// classe de cada categoria do Bling (usada nos indicadores: custo fixo entra no ponto de equilíbrio, insumo e revenda no custo do produto)
const CLASSE_AUTO = nome => { const n = norm(nome || ''); if (!n) return ''; return /materia prima|insumo|producao|embalag|rotulo/.test(n) ? 'insumo' : /mercadoria|fornecedor|revenda/.test(n) ? 'revenda'
  : /aluguel|locac|agua|energia|luz|internet|telefon|software|sistema|contab|consultoria|administrat|pessoal|pro labore|prolabore|salari|seguro|limpeza|assinatura/.test(n) ? 'fixo'
  : /investiment|imobiliz|equipament|maquin|reforma/.test(n) ? 'invest' : 'variavel'; };
const classeDaCat = id => id ? ((S.base.regras.fin_classe_cat || {})[id] || CLASSE_AUTO(nomeCatBling(id) || '')) : '';
const classeConta = x => { const c = S.base.regras.fin_classes || {}; return classeDaCat(catConta(x)) || (c.contas || {})[x.id] || (c.fornecedores || {})[x.contato?.id] || ''; };
async function marcarClasse(x, v, todasDoFornecedor) { const c = JSON.parse(JSON.stringify(S.base.regras.fin_classes || {})); c.contas = c.contas || {}; c.fornecedores = c.fornecedores || {};
  if (todasDoFornecedor && x.contato?.id) { if (v) c.fornecedores[x.contato.id] = v; else delete c.fornecedores[x.contato.id]; Object.keys(c.contas).forEach(k => { const o = (FIN.ls_pagar || []).find(y => String(y.id) === k); if (o && String(o.contato?.id) === String(x.contato.id)) delete c.contas[k]; }); }
  else { if (v) c.contas[x.id] = v; else delete c.contas[x.id]; }
  await db.salvarRegra('fin_classes', c); S.base.regras.fin_classes = c; }
const SIT_FIN = { receber: { 1: 'Em aberto', 2: 'Recebido', 3: 'Parcial', 4: 'Devolvido', 5: 'Cancelado' }, pagar: { 1: 'Em aberto', 2: 'Pago', 3: 'Parcial', 4: 'Cancelado', 5: 'Cancelado' } };
const finLer = (caminho, paginas) => db.bling('fin_listar', { caminho, paginas }).then(r => r?.data || []);
const finUm = caminho => db.bling('ler', { caminho }).then(r => r?.data || r);
const finEsc = (metodo, caminho, corpo) => db.bling('fin_escrever', { metodo, caminho, corpo });
const val = x => +(x ?? 0) || 0;
const nomeContato = c => { if (!c) return '—'; if (c.nome) return c.nome; const p = S.pdvs.find(x => String(x.bling_contato_id) === String(c.id)); return p?.nome || FIN.nomes[c.id] || 'Contato #' + c.id; };
async function resolverNomes(ls) {
  const faltam = [...new Set(ls.map(x => x.contato?.id).filter(id => id && !ls.find(y => y.contato?.id === id && y.contato?.nome) && !S.pdvs.some(p => String(p.bling_contato_id) === String(id)) && !FIN.nomes[id]))].slice(0, 25);
  for (const id of faltam) { try { const c = await finUm('/contatos/' + id); if (c?.nome) FIN.nomes[id] = c.nome; } catch (e) { } }
  try { localStorage.setItem('jg-fin-nomes', JSON.stringify(FIN.nomes)); } catch (e) { }
}
async function finCadastros() {
  if (!FIN.contas) FIN.contas = await finLer('/contas-contabeis', 3).catch(() => []);
  if (!FIN.cats?.length) FIN.cats = await finLer('/categorias/receitas-despesas', 5).catch(() => null) || []; // vazio não fica guardado: tenta de novo na próxima
  if (!FIN.formas) FIN.formas = await finLer('/formas-pagamentos', 3).catch(() => []);
}
const erroFin = e => { const m = String(e.message || e);
  if (/insufficient_scope|\(403\)/.test(m)) return `<div class="panel"><h3>O Bling ainda não deu permissão para esta parte</h3><p>O app conectado ao Bling não tem a permissão (escopo) de <b>Caixas e bancos</b>. No Bling: <b>Central de extensões → Área do integrador → seu aplicativo → Escopos</b>, marque <b>Caixas e bancos</b> (e <b>Contas a pagar/receber</b>, se não estiverem), salve e depois reconecte o Bling em <b>Regras e metas</b>.</p><small style="color:var(--mute)">${esc(m.slice(0, 200))}</small></div>`; if (/não permitido|desconhecida/.test(m)) return `<div class="panel"><h3>Falta publicar a função do Bling</h3><p>Para o financeiro funcionar, a função <b>bling-oauth</b> no Supabase precisa ser atualizada com a versão nova (Edge Functions → bling-oauth → colar o código → Deploy).</p><small style="color:var(--mute)">${esc(m)}</small></div>`; return `<div class="panel"><h3>Não consegui ler do Bling</h3><p style="color:var(--t-bad)">${esc(m)}</p></div>`; };
// período em lista suspensa (Dia, Mês, Mês passado, Últimos 3 meses, Personalizado), como em Pedidos
const PERS = [['hoje', 'Dia'], ['mes', 'Mês'], ['mesant', 'Mês passado'], ['3m', 'Últimos 3 meses'], ['custom', 'Personalizado']];
function aplicarPer(F) { const h = new Date(), iso = d => isoDe(d), y = h.getFullYear(), m = h.getMonth();
  if (F.per === 'hoje') { F.de = F.ate = hojeISO(); } else if (F.per === 'mes') { F.de = iso(new Date(y, m, 1)); F.ate = iso(new Date(y, m + 1, 0)); }
  else if (F.per === 'mesant') { F.de = iso(new Date(y, m - 1, 1)); F.ate = iso(new Date(y, m, 0)); } else if (F.per === '3m') { F.de = iso(new Date(y, m - 3, h.getDate() + 1)); F.ate = hojeISO(); }
  return F; }
const perHtml = (id, F) => `<div><label class="lb">Período</label><select id="${id}">${PERS.map(([k, n]) => `<option value="${k}" ${F.per === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>${F.per === 'custom' ? `<div><label class="lb">&nbsp;</label><button class="btn" id="${id}Cal">📅 ${dstr(F.de + 'T12:00')} – ${dstr(F.ate + 'T12:00')}</button></div>` : ''}`;
function ligarPer(id, F, redesenha) { $('#' + id).onchange = e => { F.per = e.target.value; aplicarPer(F); redesenha(); if (F.per === 'custom') setTimeout(() => $('#' + id + 'Cal')?.click(), 60); };
  if ($('#' + id + 'Cal')) $('#' + id + 'Cal').onclick = e => { e.stopPropagation(); calendarioFaixa($('#' + id + 'Cal'), F.de, F.ate, (a, b) => { F.de = a; F.ate = b; redesenha(); }); }; }
function finPeriodo(k) { FIN[k] = FIN[k] || aplicarPer({ per: 'mes', sit: 'abertos' }); return FIN[k]; }
async function telaContas(tipo) { // tipo: 'receber' | 'pagar'
  const F = finPeriodo(tipo), rec = tipo === 'receber';
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl"><div class="loading">Lendo as contas a ${tipo} no Bling…</div></div></section>`;
  let ls; try { ls = await finLer(`/contas/${tipo}?dataVencimentoInicial=${F.de}&dataVencimentoFinal=${F.ate}`, 20); await resolverNomes(ls); await finCadastros().catch(() => { }); } catch (e) { return $('#main .dash').innerHTML = erroFin(e); }
  FIN['ls_' + tipo] = ls;
  // no Bling a conta a receber só nasce quando o pedido é atendido/lançado; os pedidos em aberto aparecem aqui como "previsto"
  let prev = []; if (rec) { try { prev = (await db.listarPedidos(new Date(Date.now() - 180 * DIA).toISOString(), new Date(Date.now() + DIA).toISOString())).filter(o => o.bling_id && !pedFin(o.id).caixa && /em aberto/i.test(o.bling_situacao || '') && !ls.some(x => String(x.origem?.id) === String(o.bling_id))); } catch (e) { } }
  const hoje0 = hojeISO(), aberto = x => [1, 3].includes(+x.situacao), em7 = isoDe(new Date(Date.now() + 7 * DIA));
  const desenha = () => {
    const q = (FIN['q_' + tipo] || '').toLowerCase();
    const f = ls.filter(x => (F.sit === 'todos' || (F.sit === 'abertos' ? aberto(x) : F.sit === 'vencidos' ? aberto(x) && x.vencimento < hoje0 : !aberto(x) && [2].includes(+x.situacao))) && (!q || nomeContato(x.contato).toLowerCase().includes(q)))
      .sort((a, b) => a.vencimento < b.vencimento ? -1 : 1);
    // quando foi dado o recebimento pelo app (baixa pelo app ou pedido marcado como Pago)
    const BX = { ...(S.base.regras.baixas_app || {}) }, PF = S.base.regras.pedidos_fin || {}, pagos = Object.entries(PF).filter(([, v]) => v.pago).map(([k]) => k);
    if (rec && pagos.length && !FIN._bidMap) { FIN._bidMap = {}; db.pedidosPorId(pagos).then(r => { FIN._bidMap = Object.fromEntries(r.map(x => [String(x.bling_id), x.id])); desenha(); }).catch(() => { }); }
    const quando = x => BX[x.id] || (rec && +x.situacao === 2 && FIN._bidMap?.[String(x.origem?.id)] ? (PF[FIN._bidMap[String(x.origem.id)]]?.pago_hora || PF[FIN._bidMap[String(x.origem.id)]]?.em) : null);
    const ORDF = { venc: x => x.vencimento || '', nome: x => nomeContato(x.contato).toLowerCase(), valor: x => val(x.valor), sit: x => +x.situacao, quando: x => quando(x) || '' };
    F.ord = F.ord || 'venc'; F.dir = F.dir || 1; f.sort((a, b) => { const A = ORDF[F.ord](a), B = ORDF[F.ord](b); return (A < B ? -1 : A > B ? 1 : 0) * F.dir; });
    const thO = (k, n, st = '') => `<th data-ordf="${k}" style="cursor:pointer;white-space:nowrap;${st}">${n}${F.ord === k ? (F.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`;
    const soma = a => a.reduce((s, x) => s + val(x.saldo ?? x.valor), 0), abertos = ls.filter(aberto);
    const venc = abertos.filter(x => x.vencimento < hoje0), prox = abertos.filter(x => x.vencimento >= hoje0 && x.vencimento <= em7), quit = ls.filter(x => +x.situacao === 2);
    $('#finCorpo').innerHTML = `<div class="kpis"><div class="kpi"><small>Em aberto</small><b>${brl(soma(abertos))}</b><small class="sub">${abertos.length} contas no período</small></div>
      <div class="kpi"><small>Vencido</small><b style="color:${venc.length ? 'var(--t-bad)' : 'inherit'}">${brl(soma(venc))}</b><small class="sub">${venc.length} conta${venc.length === 1 ? '' : 's'}</small></div>
      <div class="kpi"><small>Vence em 7 dias</small><b>${brl(soma(prox))}</b><small class="sub">${prox.length} conta${prox.length === 1 ? '' : 's'}</small></div>
      <div class="kpi"><small>${rec ? 'Recebido' : 'Pago'} no período</small><b>${brl(quit.reduce((s, x) => s + val(x.valor), 0))}</b><small class="sub">${quit.length} conta${quit.length === 1 ? '' : 's'}</small></div></div>
     ${rec && prev.length ? `<details class="panel" style="overflow-x:auto"><summary style="cursor:pointer"><b>Pedidos do Bling sem conta a receber (${prev.length}) · ${brl(prev.reduce((a, o) => a + (+o.valor || 0), 0))}</b> <small style="color:var(--mute)">· não aparecem em Contas a receber no Bling nem nos totais acima</small></summary><p class="psub" style="margin-top:8px">São pedidos que ainda não tiveram a conta lançada. Se o cliente ainda vai pagar, use <b>Lançar conta</b>: ela passa a aparecer aqui e no Bling como em aberto.</p>
       <table class="dped"><tr><th>Vencimento</th><th>Cliente</th><th>Pedido</th><th>Pagamento</th><th style="text-align:right">Valor</th><th></th></tr>${prev.sort((a, b) => String(a.vencimento || a.criado_em).localeCompare(String(b.vencimento || b.criado_em))).map(o => `<tr class="lnk" data-pprev="${o.id}" data-pdv="${o.pdv_id}"><td>${o.vencimento ? dstr(o.vencimento + 'T12:00') : '<small style="color:var(--mute)">sem vencimento</small>'}</td><td>${esc(o.pdvs?.nome || '—')}</td><td>Bling ${esc(o.bling_pedido_id || '')} · ${new Date(o.criado_em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</td><td>${esc(o.condicao || '—')}</td><td style="text-align:right"><b>${brl(+o.valor || 0)}</b></td><td><button class="mini" data-lanc="${o.id}">Lançar conta</button></td></tr>`).join('')}</table></details>` : ''}
     ${!rec ? (() => { const cats = [...new Set(ls.map(catConta).filter(Boolean).map(String))]; return cats.length ? `<details class="panel"><summary style="cursor:pointer"><b>Classe de cada categoria</b> <small style="color:var(--mute)">· define os indicadores abaixo e o ponto de equilíbrio do Painel financeiro</small></summary>
       <table class="dped" style="margin-top:8px"><tr><th>Categoria do Bling</th><th>Classe</th></tr>${cats.map(id => `<tr><td>${esc(nomeCatBling(id) || 'Categoria ' + id)}</td><td><select class="fcc" data-cat="${id}">${Object.entries(CLASSES_FIN).map(([k, n]) => `<option value="${k}" ${classeDaCat(id) === k ? 'selected' : ''}>${n}</option>`).join('')}</select>${(S.base.regras.fin_classe_cat || {})[id] ? '' : ' <small style="color:var(--mute)">automática</small>'}</td></tr>`).join('')}</table></details>` : ''; })() : ''}
     ${!rec ? `<div class="kpis k2">${Object.entries(CLASSES_FIN).map(([k, n]) => { const ls2 = ls.filter(x => classeConta(x) === k && +x.situacao !== 4); return ls2.length ? `<div class="kpi"><small>${n}</small><b>${brl(ls2.reduce((a, x) => a + val(x.valor), 0))}</b><small class="sub">${ls2.length} conta${ls2.length === 1 ? '' : 's'} no período</small></div>` : ''; }).join('')}${(() => { const sc = ls.filter(x => !classeConta(x)); return sc.length ? `<div class="kpi"><small>Sem classe</small><b>${brl(sc.reduce((a, x) => a + val(x.valor), 0))}</b><small class="sub">${sc.length} conta${sc.length === 1 ? '' : 's'}: marque na coluna Classe</small></div>` : ''; })()}</div>` : ''}
     <div class="panel" style="overflow-x:auto">${f.length ? `<table class="dped"><tr>${thO('venc', 'Vencimento')}${thO('nome', rec ? 'Cliente' : 'Fornecedor')}${thO('valor', 'Valor')}<th>Forma</th>${thO('sit', 'Situação')}${thO('quando', rec ? 'Recebido em' : 'Pago em')}${rec ? '' : '<th>Categoria (Bling)</th><th title="Classe usada nos indicadores do topo e no Painel financeiro">Classe</th>'}<th></th></tr>${f.map(x => { const atr = aberto(x) && x.vencimento < hoje0;
       return `<tr class="lnk" data-fid="${x.id}"><td style="${atr ? 'color:var(--t-bad);font-weight:600' : ''}">${dstr(x.vencimento + 'T12:00')}${atr ? `<br><small>${Math.floor((new Date(hoje0) - new Date(x.vencimento)) / DIA)} dias atrasado</small>` : ''}</td><td>${esc(nomeContato(x.contato))}</td><td><b>${brl(val(x.valor))}</b></td>
        <td>${(fid => fid ? `<small>${esc(nomeForma(fid))}</small>` : 'forma' in (CTDET[String(x.id)] || {}) ? '<small style="color:var(--mute)">—</small>' : '<small style="color:var(--mute)">lendo…</small>')(x.formaPagamento?.id || CTDET[String(x.id)]?.forma)}</td>
        <td><span class="badge" style="background:${+x.situacao === 2 ? 'var(--bg-ok)' : atr ? 'var(--bg-bad)' : aberto(x) ? 'var(--bg-warn)' : 'var(--sand)'}">${SIT_FIN[tipo][x.situacao] || x.situacao}</span></td>
        <td>${(q => q ? `${dstr(q)} <small style="color:var(--mute)">${new Date(q).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</small>` : +x.situacao === 2 ? '<small style="color:var(--mute)">no Bling</small>' : '—')(quando(x))}</td>
        ${rec ? '' : `<td>${!(String(x.id) in CTDET) && !x.categoria ? '<small style="color:var(--mute)">lendo…</small>' : `<select class="fcat" data-cid="${x.id}" style="max-width:220px">${opcoes(catsDo('pagar', catConta(x)), catConta(x), '— sem categoria —')}</select>`}</td>
        <td><small>${CLASSES_FIN[classeConta(x)] || '—'}</small></td>`}
        <td>${aberto(x) ? `<button class="mini" data-baixa="${x.id}">${rec ? 'Receber' : 'Pagar'}</button>` : ''}</td></tr>`; }).join('')}</table>` : '<p class="empty">Nenhuma conta com esses filtros.</p>'}</div>`;
    document.querySelectorAll('[data-ordf]').forEach(th => th.onclick = () => { if (F.ord === th.dataset.ordf) F.dir = -F.dir; else { F.ord = th.dataset.ordf; F.dir = th.dataset.ordf === 'quando' || th.dataset.ordf === 'valor' ? -1 : 1; } telaContas(tipo); });
    document.querySelectorAll('[data-fid]').forEach(tr => tr.onclick = e => { if (e.target.closest('[data-baixa],.fcat')) return; detalheConta(tipo, tr.dataset.fid); });
    document.querySelectorAll('.fcat').forEach(sel => { sel.onclick = e => e.stopPropagation(); sel.onchange = async () => { sel.disabled = true;
      try { await editarContaBling(tipo, sel.dataset.cid, { categoria: sel.value ? { id: +sel.value } : null }); CTDET[sel.dataset.cid] = { ...(CTDET[sel.dataset.cid] || {}), categoria: sel.value ? +sel.value : null }; salvaCtDet(); toast('Categoria alterada no Bling'); desenha(); }
      catch (e) { sel.disabled = false; toast('O Bling não aceitou: ' + msgBling(e)); } }; });
    document.querySelectorAll('.fcc').forEach(sel => sel.onchange = async () => { const o = { ...(S.base.regras.fin_classe_cat || {}), [sel.dataset.cat]: sel.value }; try { await db.salvarRegra('fin_classe_cat', o); S.base.regras.fin_classe_cat = o; PV.dados = null; toast('Classe da categoria salva'); desenha(); } catch (e) { erro(e); } });
    document.querySelectorAll('[data-baixa]').forEach(b => b.onclick = () => baixarConta(tipo, b.dataset.baixa));
    document.querySelectorAll('[data-lanc]').forEach(b => b.onclick = async e => { e.stopPropagation(); b.disabled = true; b.textContent = 'Lançando…';
      try { const r = await db.bling('contas_pedido', { pedido_id: b.dataset.lanc }); if (r.contas?.length) { await salvarPedFin(b.dataset.lanc, { contas: r.contas, conta_erro: null }); toast('Conta lançada no Bling'); }
        else { // o Bling diz que a conta já existe (ex.: forma Dinheiro que entra direto no caixa): pergunta antes de dar como pago
          const pg = confirm('O Bling diz que a conta deste pedido já foi lançada (talvez direto no caixa).\n\nOK = o dinheiro já entrou: marcar como pago e tirar da lista\nCancelar = só tirar da lista, sem marcar pago');
          await salvarPedFin(b.dataset.lanc, { contas: [], conta_erro: null, caixa: true, ...(pg ? { pago: true, pago_em: hojeISO(), pago_hora: new Date().toISOString() } : {}) });
          toast(pg ? 'Marcado como pago e fora da lista' : 'Fora da lista (não marcado como pago)'); if (pg) db.bling('atender_recebidos').catch(() => { }); }
        telaContas(tipo); }
      catch (er) { toast('Conta não lançada: ' + msgBling(er)); b.disabled = false; b.textContent = 'Lançar conta'; } });
    document.querySelectorAll('[data-pprev]').forEach(tr => tr.onclick = () => verPedido(tr.dataset.pprev, S.pdvs.find(x => x.id === tr.dataset.pdv) || { id: tr.dataset.pdv, nome: 'Cliente' }));
  };
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl">
   <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
    ${perHtml('fPer', F)}
    <div><label class="lb">Mostrar</label><select id="fSit">${[['abertos', 'Em aberto'], ['vencidos', 'Vencidos'], ['quitados', rec ? 'Recebidos' : 'Pagos'], ['todos', 'Todos']].map(([k, n]) => `<option value="${k}" ${F.sit === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    <div><label class="lb">Buscar</label><input id="fQ" placeholder="${rec ? 'Cliente' : 'Fornecedor'}…" value="${esc(FIN['q_' + tipo] || '')}"></div>
    <button class="btn" id="fRec" title="Ler de novo do Bling">↻</button>${tipo === 'pagar' ? '<button class="btn" id="fNota" style="margin-left:auto" title="Lê o XML da NF-e ou o QR code da nota e monta a conta a pagar (com as parcelas da nota)">📄 Importar nota fiscal</button>' : ''}<button class="btn pri" id="fNova" style="${tipo === 'pagar' ? '' : 'margin-left:auto'}">+ Nova conta a ${tipo}</button>${rec ? '' : '<div id="finSaldoCx"></div>'}</div>
   <div id="finCorpo"></div><small style="color:var(--mute)">Dados lidos do Bling agora. Toque numa conta para ver os detalhes.</small></div></section>`;
  ligarPer('fPer', F, () => telaContas(tipo));
  // quadrinho do saldo dos caixas (Caixas e bancos), para ver na hora se dá para pagar o que vence
  if (!rec) {
    const quadro = () => { const sd = FIN.saldos, el = $('#finSaldoCx'); if (!el) return; if (!sd) { el.innerHTML = `<div class="kpi" style="min-width:220px;padding:8px 12px"><small>Saldo nos caixas</small><b style="font-size:16px">calculando…</b></div>`; return; }
      const aj = S.base.regras.cx_saldo_ajuste || {}, cs = (FIN.contas || []).map(c => ({ n: c.descricao, v: (sd.por[String(c.id)] || 0) + (+aj[c.id] || 0) })).filter(c => Math.abs(c.v) > 0.004), tot = cs.reduce((a, c) => a + c.v, 0);
      const vence = ls.filter(x => aberto(x) && String(x.vencimento) <= em7).reduce((a, x) => a + val(x.saldo ?? x.valor), 0), sobra = tot - vence;
      el.innerHTML = `<div class="kpi" style="min-width:230px;padding:6px 12px;cursor:pointer;margin:0" title="${esc(cs.map(c => `${c.n}: ${brl(c.v)}`).join('\n'))}\n\nToque para abrir Caixas e bancos"><small>Saldo nos caixas</small><b style="font-size:18px;color:${tot < 0 ? 'var(--t-bad)' : 'inherit'}">${brl(tot)}</b>
        <small class="sub">${cs.map(c => `${esc(c.n)} ${brl(c.v)}`).join(' · ')}</small><small class="sub">vence até 7 dias: ${brl(vence)} · <b style="color:${sobra < 0 ? 'var(--t-bad)' : 'var(--t-ok)'}">${sobra < 0 ? 'falta ' + brl(-sobra) : 'sobra ' + brl(sobra)}</b></small></div>`;
      el.firstElementChild.onclick = () => irPara('fcaixa'); };
    quadro(); finCadastros().then(() => lerSaldosCx(false)).then(quadro).catch(() => { if ($('#finSaldoCx')) $('#finSaldoCx').innerHTML = ''; }); }
  $('#fSit').onchange = e => { F.sit = e.target.value; desenha(); }; $('#fQ').oninput = e => { FIN['q_' + tipo] = e.target.value; desenha(); };
  $('#fRec').onclick = () => { ls.forEach(x => delete CTDET[String(x.id)]); salvaCtDet(); telaContas(tipo); }; $('#fNova').onclick = () => novaConta(tipo); if ($('#fNota')) $('#fNota').onclick = () => importarNotaConta();
  desenha();
  buscarCtDet(tipo, ls, () => { if (S.aba === (rec ? 'freceber' : 'fpagar') && FIN['ls_' + tipo] === ls) desenha(); });
}
// edita uma conta no Bling: lê a conta inteira e manda de volta só com o que mudou
async function editarContaBling(tipo, id, mudar) {
  const c = await finUm(`/contas/${tipo}/${id}`);
  const corpo = { vencimento: c.vencimento, valor: val(c.valor), contato: c.contato?.id ? { id: c.contato.id } : undefined, formaPagamento: c.formaPagamento?.id ? { id: c.formaPagamento.id } : undefined,
    dataEmissao: c.dataEmissao, competencia: c.competencia, historico: c.historico || '', numeroDocumento: c.numeroDocumento || '', ...(c.portador?.id ? { portador: { id: c.portador.id } } : {}),
    ...(c.categoria?.id ? { categoria: { id: c.categoria.id } } : {}), ...(c.ocorrencia ? { ocorrencia: c.ocorrencia } : {}), ...mudar };
  if (mudar.categoria === null) delete corpo.categoria;
  Object.keys(corpo).forEach(k => corpo[k] === undefined && delete corpo[k]);
  return finEsc('PUT', `/contas/${tipo}/${id}`, corpo);
}
function editarConta(tipo, id, c) { const rec = tipo === 'receber';
  modal(`<h3 style="margin-top:0">Editar conta a ${tipo} · ${esc(nomeContato(c.contato))}</h3>
   <div class="row" style="gap:10px;flex-wrap:wrap"><div><label>Vencimento</label><input type="date" id="ecV" value="${c.vencimento || ''}"></div><div><label>Valor (R$)</label><input type="number" step="0.01" id="ecVal" value="${val(c.valor).toFixed(2)}" style="width:120px"></div>
    <div><label>Competência</label><input type="date" id="ecComp" value="${c.competencia || ''}"></div></div>
   <label>Categoria</label><select id="ecCat">${opcoes(catsDo(tipo, c.categoria?.id), c.categoria?.id, '— sem categoria —')}</select>
   <label>Histórico</label><input id="ecH" value="${esc(c.historico || '')}" style="width:100%"><label>Nº do documento</label><input id="ecDoc" value="${esc(c.numeroDocumento || '')}" style="width:100%">
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="ecOk">Salvar no Bling</button></div>`);
  $('#ecOk').onclick = async () => { const v = +$('#ecVal').value; if (!(v > 0) || !$('#ecV').value) return toast('Preencha vencimento e valor'); $('#ecOk').disabled = true;
    try { await editarContaBling(tipo, id, { vencimento: $('#ecV').value, valor: v, competencia: $('#ecComp').value || c.competencia, categoria: $('#ecCat').value ? { id: +$('#ecCat').value } : null, historico: $('#ecH').value.trim(), numeroDocumento: $('#ecDoc').value.trim() });
      delete CTDET[String(id)]; salvaCtDet(); fecharModal(); toast('Conta alterada no Bling'); telaContas(tipo); }
    catch (e) { $('#ecOk').disabled = false; toast('O Bling não aceitou: ' + msgBling(e)); } };
}
async function excluirConta(tipo, id, c) {
  if (!confirm(`Excluir esta conta a ${tipo} no Bling?\n\n${nomeContato(c.contato)} · ${brl(val(c.valor))} · vence ${c.vencimento ? dstr(c.vencimento + 'T12:00') : '—'}\n\nEla some do Bling e não dá para desfazer.`)) return;
  try { await finEsc('DELETE', `/contas/${tipo}/${id}`); delete CTDET[String(id)]; salvaCtDet(); fecharModal(); toast('Conta excluída do Bling'); telaContas(tipo); }
  catch (e) { toast('O Bling não excluiu: ' + msgBling(e)); }
}
async function detalheConta(tipo, id) {
  modal('<div class="loading">Abrindo a conta no Bling…</div>');
  let c; try { c = await finUm(`/contas/${tipo}/${id}`); await finCadastros(); } catch (e) { fecharModal(); return erro(e); }
  const nm = (ls, x) => x?.id ? (ls.find(y => String(y.id) === String(x.id))?.descricao || ls.find(y => String(y.id) === String(x.id))?.nome || '#' + x.id) : '—';
  const lin = (n, v) => v == null || v === '' ? '' : `<tr><td style="color:var(--mute)">${n}</td><td>${v}</td></tr>`;
  // negócio do pedido de venda que gerou a conta
  let ped = null; if (/venda/i.test(c.origem?.tipoOrigem || '') && c.origem?.numero) ped = await db.pedidoPorNumeroBling(c.origem.numero).catch(() => null); const pdvO = ped && S.pdvs.find(x => x.id === ped.pdv_id);
  modal(`<h3 style="margin-top:0">Conta a ${tipo} · ${esc(nomeContato(c.contato))}</h3><table class="dped">
   ${pdvO ? lin('Negócio', `<a href="#" id="dcNeg" data-perfil="${pdvO.id}"><b>${esc(pdvO.nome)}</b></a>${pdvO.bairro || pdvO.cidade ? ` <small style="color:var(--mute)">· ${esc([pdvO.bairro, pdvO.cidade].filter(Boolean).join(', '))}</small>` : ''}`) : ''}
   ${ped ? lin('Pedido', `Bling ${esc(String(ped.bling_pedido_id))} · app ${esc(String(ped.numero || ''))} <a href="#" id="dcPed">ver pedido</a>`) : ''}
   ${lin('Situação', SIT_FIN[tipo][c.situacao] || c.situacao)}${lin('Valor', brl(val(c.valor)))}${c.saldo != null ? lin('Saldo', brl(val(c.saldo))) : ''}${lin('Vencimento', c.vencimento ? dstr(c.vencimento + 'T12:00') : '')}
   ${lin('Emissão', c.dataEmissao ? dstr(c.dataEmissao + 'T12:00') : '')}${lin('Competência', c.competencia ? dstr(c.competencia + 'T12:00') : '')}${lin('Documento', esc(c.numeroDocumento || ''))}${lin('Histórico', esc(c.historico || ''))}
   ${lin('Categoria', esc(nm(FIN.cats, c.categoria)))}${lin('Conta financeira', esc(nm(FIN.contas, c.portador || c.contaContabil)))}${lin('Forma de pagamento', esc(nm(FIN.formas, c.formaPagamento)))}${c.origem?.numero ? lin('Origem', esc((c.origem.tipoOrigem || '') + ' ' + c.origem.numero)) : ''}${c.linkBoleto ? lin('Boleto', `<a href="${esc(c.linkBoleto)}" target="_blank" rel="noopener">abrir ↗</a>`) : ''}${c.linkQRCodePix ? lin('Pix', `<a href="${esc(c.linkQRCodePix)}" target="_blank" rel="noopener">QR Code ↗</a>`) : ''}</table>
   <div class="row" style="margin-top:14px;justify-content:space-between"><span class="row" style="gap:6px">${[1, 3].includes(+c.situacao) ? `<button class="btn car" id="dcBaixa">${tipo === 'receber' ? 'Receber' : 'Pagar'} (baixa total)</button><button class="btn" id="dcEdit">✏️ Editar</button><button class="btn" id="dcDel" style="color:var(--t-bad)">🗑 Excluir</button>` : ''}</span><button class="btn pri" onclick="fecharModal()">Fechar</button></div>`);
  if ($('#dcNeg')) $('#dcNeg').onclick = e => { e.preventDefault(); fecharModal(); abrirPerfil(pdvO.id); };
  if ($('#dcPed')) $('#dcPed').onclick = e => { e.preventDefault(); verPedido(ped.id, pdvO); };
  if ($('#dcBaixa')) $('#dcBaixa').onclick = () => baixarConta(tipo, id, c);
  if ($('#dcEdit')) $('#dcEdit').onclick = () => editarConta(tipo, id, c);
  if ($('#dcDel')) $('#dcDel').onclick = () => excluirConta(tipo, id, c);
}
const opcoes = (ls, sel, vazio) => `<option value="">${vazio}</option>` + ls.map(x => `<option value="${x.id}" ${String(sel) === String(x.id) ? 'selected' : ''}>${esc(x.descricao || x.nome || '#' + x.id)}</option>`).join('');
// categorias do Bling: tipo 2 = receita, 1 = despesa, 3 = transferência, 4 = transferência de entrada, 5 = de saída (a subcategoria herda o tipo do pai)
const tipoCat = c => { const pai = (c.idCategoriaPai && String(c.idCategoriaPai) !== '0') ? (FIN.cats || []).find(y => String(y.id) === String(c.idCategoriaPai)) : null; return +(c.tipo || pai?.tipo || 0); };
const catsDo = (tipo, atual) => (FIN.cats || []).filter(c => String(c.id) === String(atual) || (tipo === 'receber' ? [2, 3, 4] : [1, 3, 5]).includes(tipoCat(c)))
  .map(c => ({ id: c.id, descricao: nomeCatBling(c.id) || c.descricao })).sort((a, b) => a.descricao.localeCompare(b.descricao));
async function baixarConta(tipo, id, c) {
  modal('<div class="loading">Preparando a baixa…</div>');
  try { c = c || await finUm(`/contas/${tipo}/${id}`); await finCadastros(); } catch (e) { fecharModal(); return erro(e); }
  const saldo = val(c.saldo ?? c.valor), rec = tipo === 'receber';
  modal(`<h3 style="margin-top:0">${rec ? 'Receber' : 'Pagar'} · ${esc(nomeContato(c.contato))}</h3>
   <p style="margin:0">Saldo de <b>${brl(saldo)}</b> (vencimento ${c.vencimento ? dstr(c.vencimento + 'T12:00') : '—'}).</p>
   <div class="row" style="gap:10px;flex-wrap:wrap"><div><label>Data do ${rec ? 'recebimento' : 'pagamento'}</label><input type="date" id="bxD" value="${hojeISO()}"></div>
    <div style="flex:1;min-width:200px"><label>Conta financeira</label><select id="bxC">${opcoes(FIN.contas || [], c.portador?.id ?? c.contaContabil?.id, '— escolha —')}</select></div></div>
   <label>Categoria</label><select id="bxCat">${opcoes(catsDo(tipo, c.categoria?.id), c.categoria?.id, '— sem categoria —')}</select>
   ${rec ? '' : `<div class="row" style="gap:10px;flex-wrap:wrap"><div><label>Juros por atraso (R$)</label><input type="number" step="0.01" min="0" id="bxJ" value="" placeholder="0,00" style="width:120px"></div><div><label>Multa (R$)</label><input type="number" step="0.01" min="0" id="bxM" value="" placeholder="0,00" style="width:120px"></div><div style="align-self:flex-end;padding-bottom:8px"><small id="bxTot" style="color:var(--soft)"></small></div></div>`}
   <label>Histórico</label><input id="bxH" value="${esc(c.historico || '')}" style="width:100%">
   <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end"><div><label>Valor ${rec ? 'recebido' : 'pago'} agora (R$)</label><input type="number" step="0.01" min="0.01" id="bxV" value="${saldo.toFixed(2)}" style="width:140px"></div>
    <div id="bxRestoBox" hidden><label>Vencimento do restante</label><input type="date" id="bxRV" value="${c.vencimento && c.vencimento >= hojeISO() ? c.vencimento : hojeISO()}"></div><small id="bxRestoTxt" style="color:var(--choc);padding-bottom:8px"></small></div>
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="bxOk">Confirmar ${rec ? 'recebimento' : 'pagamento'} de ${brl(saldo)}</button></div>`);
  const extra = () => rec ? { j: 0, m: 0 } : { j: Math.max(0, +$('#bxJ').value || 0), m: Math.max(0, +$('#bxM').value || 0) };
  // recebimento/pagamento parcial: baixa o valor informado e o que falta continua em aberto (no Bling, ou numa conta nova com o restante)
  const parcial = () => { const v = Math.round((+$('#bxV').value || 0) * 100) / 100; return v > 0 && v < saldo - 0.004 ? v : 0; };
  $('#bxV').oninput = () => { const v = parcial(); $('#bxRestoBox').hidden = !v; $('#bxRestoTxt').textContent = v ? `Fica em aberto: ${brl(saldo - v)}` : '';
    const { j, m } = extra(), base = v || saldo; $('#bxOk').textContent = `Confirmar ${rec ? 'recebimento' : 'pagamento'} de ${brl(base + j + m)}`; };
  if (!rec) ['#bxJ', '#bxM'].forEach(k => $(k).oninput = () => { const { j, m } = extra(), t = saldo + j + m; $('#bxTot').textContent = j || m ? `Total pago: ${brl(t)}` : ''; $('#bxOk').textContent = `Confirmar pagamento de ${brl(t)}`; });
  $('#bxOk').onclick = async () => { if (!$('#bxC').value) return toast('Escolha a conta financeira'); if ((+$('#bxV').value || 0) > saldo + 0.004) return toast('O valor não pode passar do saldo ' + brl(saldo));
    const vp = parcial(), base = vp || saldo; $('#bxOk').disabled = true; const { j, m } = extra(), totPg = Math.round((base + j + m) * 100) / 100;
    // Bling Conta: o Bling recusa a baixa quando a conta financeira é informada; sem informar, cai na própria Bling Conta
    const nomeC = (FIN.contas || []).find(x => String(x.id) === $('#bxC').value)?.descricao || '', semPort = /bling conta/i.test(nomeC) || /bling conta/i.test(c.contaContabil?.descricao || '') && String(c.contaContabil?.id) === $('#bxC').value;
    const notaJM = j || m ? [j ? `juros ${brl(j)}` : '', m ? `multa ${brl(m)}` : ''].filter(Boolean).join(' + ') : '';
    const corpo = { data: $('#bxD').value, valor: base, valorPago: totPg, valorRecebido: base, ...(j ? { juros: j } : {}), ...(m ? { multa: m } : {}), ...(semPort ? {} : { portador: { id: +$('#bxC').value } }), ...($('#bxCat').value ? { categoria: { id: +$('#bxCat').value } } : {}), historico: [$('#bxH').value.trim(), notaJM ? `pago com ${notaJM}` : ''].filter(Boolean).join(' · ') || undefined };
    try { try { await finEsc('POST', `/contas/${tipo}/${id}/baixar`, corpo); } catch (e1) { if (!(j || m)) throw e1; const c2 = { ...corpo }; delete c2.juros; delete c2.multa; await finEsc('POST', `/contas/${tipo}/${id}/baixar`, c2); }
      let restoTxt = '';
      if (vp) { // o Bling às vezes quita a conta inteira com valor parcial: nesse caso o restante vira uma conta nova, igual à original
        const resto = Math.round((saldo - vp) * 100) / 100, dep = await finUm(`/contas/${tipo}/${id}`).catch(() => null);
        if (dep && +dep.situacao === 2) { const nova = { vencimento: $('#bxRV').value || hojeISO(), valor: resto, contato: { id: c.contato?.id }, ...(c.formaPagamento?.id ? { formaPagamento: { id: c.formaPagamento.id } } : {}), ...(c.categoria?.id ? { categoria: { id: c.categoria.id } } : {}), ...((c.portador?.id || c.contaContabil?.id) ? { portador: { id: c.portador?.id || c.contaContabil?.id } } : {}), dataEmissao: hojeISO(), competencia: hojeISO(), historico: `Saldo restante · ${c.historico || ''}`.trim().slice(0, 200), numeroDocumento: c.numeroDocumento || '' };
          try { await finEsc('POST', `/contas/${tipo}`, nova); restoTxt = ` · restante ${brl(resto)} lançado em aberto para ${dstr(nova.vencimento + 'T12:00')}`; } catch (e2) { restoTxt = ` · ⚠️ não consegui lançar o restante (${brl(resto)}): ${msgBling(e2)}`; } }
        else restoTxt = ` · fica em aberto ${brl(resto)}`; }
      if (!vp) await marcarBaixa([id]); fecharModal(); toast(`${rec ? 'Recebimento' : 'Pagamento'} de ${brl(totPg)} baixado no Bling${notaJM ? ' (' + notaJM + ')' : ''}${restoTxt}`, 6000); telaContas(tipo); }
    catch (e) { $('#bxOk').disabled = false; modal(`<h3>O Bling recusou a baixa</h3><p style="font-size:13px;color:var(--t-bad)">${esc(e.message)}</p><div class="row" style="justify-content:flex-end"><button class="btn pri" onclick="fecharModal()">Ok</button></div>`); } };
}
async function novaConta(tipo, pre) {
  modal('<div class="loading">Carregando cadastros do Bling…</div>'); try { await finCadastros(); } catch (e) { } const rec = tipo === 'receber';
  modal(`<h3 style="margin-top:0">Nova conta a ${tipo}</h3>
   <label>${rec ? 'Cliente' : 'Fornecedor'} (cadastro no Bling)</label><div class="row" style="gap:8px;align-items:flex-start"><div class="mbusca" style="flex:1"><input id="ncQ" placeholder="Digite o nome e escolha" autocomplete="off"><div class="sugs" id="ncS"></div></div><button class="btn" id="ncNovoC" type="button">+ cadastrar</button></div><input type="hidden" id="ncId">
   <div id="ncCad" hidden style="margin-top:8px;padding:10px;border:1px solid var(--line);border-radius:10px"><b>Novo ${rec ? 'cliente' : 'fornecedor'} no Bling</b>
    <div class="row" style="gap:10px;flex-wrap:wrap"><div style="flex:2;min-width:200px"><label>Nome / razão social</label><input id="ncCN" style="width:100%"></div><div style="flex:1;min-width:150px"><label>CPF ou CNPJ</label><input id="ncCD" style="width:100%" placeholder="só números"></div><div style="flex:1;min-width:130px"><label>Telefone</label><input id="ncCT" style="width:100%"></div></div>
    <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="btn pri" id="ncCOk" type="button">Cadastrar e usar</button></div></div>
   <div class="row" style="gap:10px;flex-wrap:wrap"><div><label>Valor total</label><input type="number" step="0.01" min="0" id="ncV" style="width:120px"></div><div><label>Parcelas</label><input type="number" min="1" max="48" id="ncN" value="1" style="width:70px"></div><div><label id="ncVenL">Vencimento</label><input type="date" id="ncVen" value="${hojeISO()}"></div><div id="ncIntB" hidden><label>A cada (dias)</label><input type="number" min="1" id="ncInt" value="30" style="width:80px"></div><div><label>Competência</label><input type="date" id="ncComp" value="${hojeISO()}"></div><div><label>Nº documento</label><input id="ncDoc" style="width:120px"></div></div>
   <div id="ncParc"></div>
   <label>Categoria</label><select id="ncCat">${opcoes(catsDo(tipo), '', '— escolha —')}</select>
   <div class="row" style="gap:10px;flex-wrap:wrap"><div style="flex:1"><label>Conta financeira</label><select id="ncPort">${opcoes(FIN.contas || [], '', '— opcional —')}</select></div><div style="flex:1"><label>Forma de pagamento</label><select id="ncForma">${opcoes(FIN.formas || [], '', '— opcional —')}</select></div></div>
   <label>Histórico</label><input id="ncH" style="width:100%" placeholder="${rec ? 'Ex.: venda balcão' : 'Ex.: compra Baccaro, aluguel, combustível'}">
   <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="ncOk">Lançar no Bling</button></div>`);
  let tmr; $('#ncQ').oninput = () => { clearTimeout(tmr); $('#ncId').value = ''; const q = $('#ncQ').value.trim(); if (q.length < 2) { $('#ncS').style.display = 'none'; return; }
    const loc = rec ? S.pdvs.filter(p => p.bling_contato_id && p.nome.toLowerCase().includes(q.toLowerCase())).slice(0, 6).map(p => ({ id: p.bling_contato_id, nome: p.nome })) : [];
    const pinta = ls => { $('#ncS').innerHTML = ls.map(c => `<div data-ci="${c.id}" data-cn="${esc(c.nome)}"><b>${esc(c.nome)}</b>${c.numeroDocumento ? ' <small>' + esc(c.numeroDocumento) + '</small>' : ''}</div>`).join('') || '<div><small>Nada encontrado</small></div>'; $('#ncS').style.display = 'block';
      $('#ncS').querySelectorAll('[data-ci]').forEach(d => d.onmousedown = () => { $('#ncId').value = d.dataset.ci; $('#ncQ').value = d.dataset.cn; $('#ncS').style.display = 'none'; }); };
    pinta(loc); tmr = setTimeout(async () => { try { const r = await finUm('/contatos?pesquisa=' + encodeURIComponent(q) + '&limite=10'); const ls = [...loc, ...(Array.isArray(r) ? r : []).filter(c => !loc.some(l => String(l.id) === String(c.id)))]; if ($('#ncQ')?.value.trim() === q) pinta(ls); } catch (e) { } }, 450); };
  // parcelas: divide o total, vencimentos a cada N dias (cada parcela dá para ajustar valor, data e forma)
  let parc = [];
  const montar = () => { const n = Math.max(1, Math.min(48, Math.round(+$('#ncN').value || 1))), tot = Math.round((+$('#ncV').value || 0) * 100), it = Math.max(1, +$('#ncInt').value || 30), v0 = $('#ncVen').value || hojeISO();
    $('#ncIntB').hidden = n < 2; $('#ncVenL').textContent = n > 1 ? '1º vencimento' : 'Vencimento';
    const base = Math.floor(tot / n), fp = $('#ncForma').value; parc = Array.from({ length: n }, (_, k) => { const d = new Date(v0 + 'T12:00'); d.setDate(d.getDate() + it * k); return { venc: d.toISOString().slice(0, 10), valor: (k === n - 1 ? tot - base * (n - 1) : base) / 100, forma: fp }; });
    $('#ncParc').innerHTML = n < 2 ? '' : `<table class="dped" style="margin-top:8px"><tr><th>Parcela</th><th>Vencimento</th><th>Valor</th><th>Forma de pagamento</th></tr>${parc.map((x, k) => `<tr><td>${k + 1}/${n}</td><td><input type="date" class="npD" data-k="${k}" value="${x.venc}"></td><td><input type="number" step="0.01" class="npV" data-k="${k}" value="${x.valor.toFixed(2)}" style="width:110px"></td><td><select class="npF" data-k="${k}">${opcoes(FIN.formas || [], x.forma, '— opcional —')}</select></td></tr>`).join('')}</table><small id="ncSoma" style="color:var(--mute)"></small>`;
    const soma = () => { const t = parc.reduce((a, x) => a + x.valor, 0), alvo = +$('#ncV').value || 0; if ($('#ncSoma')) $('#ncSoma').innerHTML = Math.abs(t - alvo) > 0.004 ? `<span style="color:var(--t-bad)">As parcelas somam ${brl(t)} e o total é ${brl(alvo)}</span>` : `Parcelas somam ${brl(t)}`; };
    document.querySelectorAll('.npD').forEach(x => x.onchange = () => parc[+x.dataset.k].venc = x.value); document.querySelectorAll('.npF').forEach(x => x.onchange = () => parc[+x.dataset.k].forma = x.value);
    document.querySelectorAll('.npV').forEach(x => x.oninput = () => { parc[+x.dataset.k].valor = Math.round((+x.value || 0) * 100) / 100; soma(); }); soma(); };
  ['#ncV', '#ncN', '#ncVen', '#ncInt', '#ncForma'].forEach(k => $(k).addEventListener('change', montar)); $('#ncN').addEventListener('input', montar); montar();
  // vindo de uma nota fiscal: fornecedor, total, parcelas (duplicatas da nota), nº e competência já preenchidos
  if (pre) { if (pre.contato?.id) { $('#ncId').value = pre.contato.id; $('#ncQ').value = pre.contato.nome || ''; } if (pre.valor) $('#ncV').value = (+pre.valor).toFixed(2); if (pre.doc) $('#ncDoc').value = pre.doc; if (pre.comp) $('#ncComp').value = pre.comp; if (pre.hist) $('#ncH').value = pre.hist;
    if (pre.cat) $('#ncCat').value = pre.cat; const ps = (pre.parcelas || []).filter(x => x.venc && x.valor > 0);
    if (ps.length) { $('#ncN').value = ps.length; $('#ncVen').value = ps[0].venc; montar(); if (ps.length > 1) { ps.forEach((x, k) => { parc[k].venc = x.venc; parc[k].valor = Math.round(x.valor * 100) / 100; const d = document.querySelector(`.npD[data-k="${k}"]`), v = document.querySelector(`.npV[data-k="${k}"]`); if (d) d.value = x.venc; if (v) { v.value = parc[k].valor.toFixed(2); v.dispatchEvent(new Event('input')); } }); } }
    else montar(); if (pre.aviso) $('#modalBox h3').insertAdjacentHTML('afterend', `<p class="psub" style="margin-top:0">${pre.aviso}</p>`); }
  // cadastrar fornecedor/cliente sem sair daqui
  $('#ncNovoC').onclick = () => { $('#ncCad').hidden = !$('#ncCad').hidden; if (!$('#ncCad').hidden) { $('#ncCN').value = $('#ncQ').value.trim(); $('#ncCN').focus(); } };
  $('#ncCOk').onclick = async () => { const nome = $('#ncCN').value.trim(), doc = $('#ncCD').value.replace(/\D/g, ''); if (!nome) return toast('Coloque o nome'); if (doc && ![11, 14].includes(doc.length)) return toast('CPF tem 11 números e CNPJ 14');
    $('#ncCOk').disabled = true; try { const t = rec ? null : await tipoFornecedor(); const r = await finEsc('POST', '/contatos', { nome, situacao: 'A', tipo: doc.length === 11 ? 'F' : 'J', ...(doc ? { numeroDocumento: doc } : {}), ...($('#ncCT').value.trim() ? { telefone: $('#ncCT').value.trim() } : {}), ...(t ? { tiposContato: [{ id: t }] } : {}) });
      const id = r?.data?.id; if (!id) throw new Error('o Bling não devolveu o cadastro'); $('#ncId').value = id; $('#ncQ').value = nome; $('#ncCad').hidden = true; if (!rec) EB.forns = null; toast(nome + ' cadastrado no Bling'); }
    catch (e) { toast('O Bling não aceitou: ' + msgBling(e)); } $('#ncCOk').disabled = false; };
  $('#ncOk').onclick = async () => { const v = +$('#ncV').value; if (!$('#ncId').value) return toast('Escolha o ' + (rec ? 'cliente' : 'fornecedor') + ' na lista ou cadastre'); if (!(v > 0)) return toast('Coloque o valor');
    const n = parc.length, ls = n > 1 ? parc : [{ venc: $('#ncVen').value, valor: v, forma: $('#ncForma').value }];
    if (n > 1 && Math.abs(ls.reduce((a, x) => a + x.valor, 0) - v) > 0.004) return toast('A soma das parcelas não bate com o total'); if (ls.some(x => !(x.valor > 0) || !x.venc)) return toast('Confira o valor e o vencimento de cada parcela');
    const doc = $('#ncDoc').value.trim(), hist = $('#ncH').value.trim(); $('#ncOk').disabled = true; let feitas = 0;
    try { for (const [k, x] of ls.entries()) {
        const corpo = { contato: { id: +$('#ncId').value }, valor: x.valor, vencimento: x.venc, competencia: $('#ncComp').value || undefined, dataEmissao: pre?.comp || hojeISO(), numeroDocumento: doc ? doc + (n > 1 ? `/${k + 1}` : '') : undefined, historico: (hist + (n > 1 ? ` (parcela ${k + 1}/${n})` : '')).trim() || undefined,
          ...($('#ncCat').value ? { categoria: { id: +$('#ncCat').value } } : {}), ...($('#ncPort').value ? { portador: { id: +$('#ncPort').value } } : {}), ...(x.forma ? { formaPagamento: { id: +x.forma } } : {}) };
        await finEsc('POST', `/contas/${tipo}`, corpo); feitas++; }
      if (pre?.chave) { const t = { ...(S.base.regras.nf_contas || {}), [pre.chave]: { em: new Date().toISOString(), valor: v, doc } }; S.base.regras.nf_contas = t; await db.salvarRegra('nf_contas', t).catch(() => { }); }
      fecharModal(); toast(n > 1 ? `${n} parcelas a ${tipo} (${brl(v)}) lançadas no Bling` : `Conta a ${tipo} de ${brl(v)} lançada no Bling`); telaContas(tipo); }
    catch (e) { $('#ncOk').disabled = false; toast((feitas ? `${feitas} de ${ls.length} parcelas lançadas; ` : '') + 'o Bling recusou: ' + e.message.slice(0, 160)); } };
}
// categoria dos lançamentos de caixa = a do Bling. A lista do Bling não traz a categoria: o app lê o detalhe de cada lançamento uma vez e guarda (localStorage)
const CXCAT = (() => { try { return JSON.parse(localStorage.getItem('jg-cxcat') || '{}'); } catch { return {}; } })();
const salvaCxCat = () => { try { localStorage.setItem('jg-cxcat', JSON.stringify(CXCAT)); } catch { } };
const nomeCatBling = id => { const c = (FIN.cats || []).find(x => String(x.id) === String(id)); if (!c) return null; const pai = c.idCategoriaPai || c.categoriaPai?.id; const pc = pai && (FIN.cats || []).find(x => String(x.id) === String(pai)); return (pc ? pc.descricao + ' › ' : '') + c.descricao; };
// saldo atual de cada conta: o Bling não tem endpoint de saldo, então soma todos os lançamentos de caixa desde o início
// (menos os excluídos só do app) + o acerto que você informa uma vez (saldo inicial que não está lançado no Bling)
async function lerSaldosCx(forca) { if (FIN.saldos && !forca && Date.now() - FIN.saldos.ts < 10 * 60e3) return FIN.saldos;
  if (lerSaldosCx.p) return lerSaldosCx.p; lerSaldosCx.p = lerSaldosCx0().finally(() => { lerSaldosCx.p = null; }); return lerSaldosCx.p; }
async function lerSaldosCx0() {
  const hoje = hojeISO(), todos = []; let ini = new Date(2025, 0, 1);
  while (isoDe(ini) <= hoje) { const fim = new Date(ini.getFullYear(), ini.getMonth() + 6, 0), ate = isoDe(fim) < hoje ? isoDe(fim) : hoje;
    todos.push(...await finLer(`/caixas?dataInicial=${isoDe(ini)}&dataFinal=${ate}`, 30)); ini = new Date(ini.getFullYear(), ini.getMonth() + 6, 1); }
  const vistos = new Set(), por = {}; todos.forEach(x => { if (vistos.has(String(x.id))) return; vistos.add(String(x.id)); if ((S.base.regras.cx_ocultos || {})[x.id]) return;
    const c = String(x.contaFinanceira?.id ?? '-'), v = (String(x.debCred ?? '').toUpperCase().startsWith('D') ? -1 : 1) * Math.abs(+x.valor || 0); por[c] = (por[c] || 0) + v; });
  return FIN.saldos = { ts: Date.now(), por, n: vistos.size }; }
function saldosHtml() { const sd = FIN.saldos; if (!sd) return `<div class="panel"><h3>Saldo atual por conta</h3><p class="psub">Calculando o saldo de cada conta no Bling…</p></div>`;
  const aj = S.base.regras.cx_saldo_ajuste || {}, contas = (FIN.contas || []).filter(c => sd.por[String(c.id)] != null || aj[c.id] != null || (FIN.contas || []).length <= 8);
  const tot = contas.reduce((a, c) => a + (sd.por[String(c.id)] || 0) + (+aj[c.id] || 0), 0);
  return `<div class="panel"><div class="row" style="justify-content:space-between;align-items:baseline"><h3 style="margin:0">Saldo atual por conta</h3><b style="font-size:18px">${brl(tot)}</b></div>
   ${contas.map(c => { const v = (sd.por[String(c.id)] || 0) + (+aj[c.id] || 0); return `<div class="row" style="justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--line)"><span>${esc(c.descricao)} <a href="#" class="cxAcerta" data-c="${c.id}" style="font-size:12px;margin-left:6px">acertar</a></span><b style="color:${v < 0 ? 'var(--t-bad)' : 'var(--ink)'}">${brl(v)}</b></div>`; }).join('')}
   <small style="color:var(--mute)">Soma de todos os lançamentos de cada conta no Bling até hoje (sem os excluídos só do app). Se algum saldo não bater com o Bling, toque em <b>acertar</b> e digite o saldo certo: o app guarda a diferença (ex.: saldo inicial que não foi lançado).</small></div>`; }
function ligarSaldos() { document.querySelectorAll('.cxAcerta').forEach(a => a.onclick = async e => { e.preventDefault(); const id = a.dataset.c, c = (FIN.contas || []).find(x => String(x.id) === id), soma = FIN.saldos.por[id] || 0, aj = S.base.regras.cx_saldo_ajuste || {};
    const r = prompt(`Saldo certo de ${c?.descricao || 'conta'} hoje (como está no Bling ou no banco):`, String(Math.round((soma + (+aj[id] || 0)) * 100) / 100).replace('.', ','));
    if (r == null) return; const v = +String(r).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'); if (isNaN(v)) return toast('Valor inválido');
    const o = { ...aj, [id]: Math.round((v - soma) * 100) / 100 }; try { await db.salvarRegra('cx_saldo_ajuste', o); S.base.regras.cx_saldo_ajuste = o; $('#cxSaldos').innerHTML = saldosHtml(); ligarSaldos(); toast('Saldo acertado'); } catch (er) { erro(er); } }); }
const TENT_CX = {};
async function buscarCxCat(ls, depois) { if (buscarCxCat.rodando) return;
  if (!(FIN.cats || []).length && !buscarCxCat.catsTent) { buscarCxCat.catsTent = 1; FIN.cats = await finLer('/categorias/receitas-despesas', 5).catch(() => null) || []; if (FIN.cats.length) { buscarCxCat.catsTent = 0; return depois(); } }
  const faltam = ls.map(x => String(x.id)).filter(id => !(id in CXCAT) && (TENT_CX[id] || 0) < 3); if (!faltam.length) return;
  buscarCxCat.rodando = true; try { for (let i = 0; i < faltam.length; i += 40) { const lote = faltam.slice(i, i + 40); lote.forEach(id => TENT_CX[id] = (TENT_CX[id] || 0) + 1);
      const r = await db.bling('caixas_categorias', { itens: lote }); Object.assign(CXCAT, r?.data ?? r ?? {}); salvaCxCat(); if (i + 40 < faltam.length) depois(); } }
  catch (e) { buscarCxCat.erro = e.message; } finally { buscarCxCat.rodando = false; }
  // o que o Bling não respondeu (limite de chamadas) tenta de novo até 3 vezes; depois disso aparece sem categoria
  ls.forEach(x => { const id = String(x.id); if (!(id in CXCAT) && (TENT_CX[id] || 0) >= 3) CXCAT[id] = null; });
  setTimeout(depois, ls.some(x => !(String(x.id) in CXCAT)) ? 3000 : 0); }
async function telaCaixas() {
  const F = FIN.cx = FIN.cx || aplicarPer({ per: 'mes', conta: '' });
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl"><div class="loading">Lendo caixas e bancos no Bling…</div></div></section>`;
  const chaveCx = `${F.de}|${F.ate}|${F.conta}`; let ls;
  if (FIN.cxCache?.k === chaveCx && !telaCaixas._forca) ls = FIN.cxCache.ls;
  else { try { FIN.cats = null; buscarCxCat.catsTent = 0; await finCadastros(); ls = await finLer(`/caixas?dataInicial=${F.de}&dataFinal=${F.ate}${F.conta ? '&idContaFinanceira=' + F.conta : ''}`, 20); FIN.cxCache = { k: chaveCx, ls }; } catch (e) { return $('#main .dash').innerHTML = erroFin(e); } }
  telaCaixas._forca = false; F.mov = F.mov || ''; F.q = F.q || '';
  // o Bling manda debCred (C = entrada, D = saída) e o valor já com sinal
  const sinal = x => { const t = String(x.debCred ?? x.debitoCredito ?? x.tipo ?? '').toUpperCase(); return t.startsWith('D') || t === '2' || t === 'S' || (!t && val(x.valor) < 0) ? -1 : 1; }, absV = x => Math.abs(val(x.valor));
  const contaDe = x => x.contaFinanceira?.id ?? x.contaContabil?.id ?? x.portador?.id;
  const nmC0 = id => (FIN.contas || []).find(c => String(c.id) === String(id))?.descricao || '';
  const qn = norm(F.q).trim(), bate = x => !qn || norm([x.observacoes, x.historico, x.descricao, x.contaFinanceira?.descricao, nmC0(contaDe(x)), x.categoria?.descricao, brl(absV(x)), String(absV(x)).replace('.', ',')].filter(Boolean).join(' ')).includes(qn);
  if (!(F.sel instanceof Set)) F.sel = new Set(); if (!(F.abertas instanceof Set)) F.abertas = new Set(); F.catQ = F.catQ || '';
  const CA = S.base.regras.cx_cat_app || {}, TA = S.base.regras.cx_tipo_app || {};
  // recebimento de pedido (baixa feita pelo app ou no Bling) sem categoria: entra como venda direta
  const ehRecPedido = x => sinal(x) > 0 && /pedido de venda|pedido n[º°o.]?\s*\d|recebido (na entrega|via pix)/i.test(String(x.historico || x.observacoes || ''));
  const catVenda = String((FIN.cats || []).find(c => /^venda direta$/i.test(String(c.descricao || '').trim()))?.id || '');
  const catDe = x => { if (CA[x.id]) return String(CA[x.id]); const c = x.categoria?.id ? x.categoria : CXCAT[String(x.id)]; if (c?.id) return String(c.id); if (catVenda && ehRecPedido(x) && (String(x.id) in CXCAT || buscarCxCat.erro)) return catVenda; return String(x.id) in CXCAT || buscarCxCat.erro ? '-' : '?'; }, nomeCat = k => k === '-' ? 'Sem categoria' : k === '?' ? 'lendo…' : (nomeCatBling(k) || Object.values(CXCAT).find(c => c && String(c.id) === k)?.nome || 'Categoria ' + k), tipoDe = x => TA[x.id] || (x.descricao || '').trim() || (ehRecPedido(x) ? 'Venda direta' : '-');
  const tiposTodos = [...new Set(ls.map(x => (x.descricao || '').trim()).concat(Object.values(TA)).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const catsOrd = (FIN.cats || []).map(c => ({ id: c.id, t: tipoCat(c), n: nomeCatBling(c.id) || c.descricao })).sort((a, b) => a.n.localeCompare(b.n));
  const OC = S.base.regras.cx_ocultos || {}, nOc = ls.filter(x => OC[x.id]).length;
  const f = ls.filter(x => (F.verOc ? OC[x.id] : !OC[x.id])).filter(x => (!F.conta || String(contaDe(x)) === String(F.conta)) && (!F.mov || (F.mov === 'C' ? sinal(x) > 0 : sinal(x) < 0)) && (!F.sel.size || F.sel.has(catDe(x))) && (bate(x) || (qn && norm(nomeCat(catDe(x))).includes(qn)))).sort((a, b) => String(b.data).localeCompare(String(a.data)));
  // árvore como no Bling: categoria-pai → subcategorias (a categoria sem pai fica como item dela mesma)
  const paiDe = c => { const x = (FIN.cats || []).find(y => String(y.id) === String(c)), p = x && (x.idCategoriaPai || x.categoriaPai?.id); return p && String(p) !== '0' ? String(p) : c; };
  const nomeCurto = c => (FIN.cats || []).find(y => String(y.id) === String(c))?.descricao || nomeCat(c);
  const arv = new Map(); ls.forEach(x => { const c = catDe(x); if (c === '?') return; const p = paiDe(c); if (!arv.has(p)) arv.set(p, new Map()); const m = arv.get(p); m.set(c, (m.get(c) || 0) + 1); });
  // ordenar tocando no título da coluna (toque de novo inverte)
  F.ord = F.ord || 'data'; if (F.dir == null) F.dir = -1;
  const ORDC = { data: x => String(x.data || ''), hist: x => norm(x.observacoes || x.historico || ''), conta: x => norm(x.contaFinanceira?.descricao || nmC0(contaDe(x))), tipo: x => norm(tipoDe(x) === '-' ? 'zzz' : tipoDe(x)), cat: x => { const k = catDe(x); return k === '-' || k === '?' ? 'zzz' : norm(nomeCat(k)); }, valor: x => sinal(x) * absV(x) };
  f.sort((a, b) => { const p = ORDC[F.ord](a), q = ORDC[F.ord](b); return (p < q ? -1 : p > q ? 1 : String(b.data).localeCompare(String(a.data))) * (p === q ? 1 : F.dir); });
  const thC = (k, n, st = '') => `<th data-ordc="${k}" style="cursor:pointer;user-select:none;${st}" title="Ordenar">${n}${F.ord === k ? (F.dir < 0 ? ' ▼' : ' ▲') : ''}</th>`;
  // transferência entre as próprias contas não é entrada nem saída da empresa: fica fora dos totais
  // pela categoria (Bling ou app) ou pelo tipo do lançamento ("Transferência entre contas", que vem do extrato do Bling Conta)
  const ehTransf = x => { const k = catDe(x), c = (FIN.cats || []).find(y => String(y.id) === k), pai = c && (FIN.cats || []).find(y => String(y.id) === String(c.idCategoriaPai));
    if (/transfer[eê]ncia/i.test(String(tipoDe(x) || ''))) return true;
    return !!c && ([3, 4, 5].includes(+c.tipo) || /transfer[eê]ncias? entre contas/i.test(c.descricao) || (pai && /transfer[eê]ncias? entre contas/i.test(pai.descricao))); };
  const tr = f.filter(ehTransf), trV = tr.reduce((s, x) => s + absV(x), 0);
  const ent = f.filter(x => sinal(x) > 0 && !ehTransf(x)).reduce((s, x) => s + absV(x), 0), sai = f.filter(x => sinal(x) < 0 && !ehTransf(x)).reduce((s, x) => s + absV(x), 0);
  // transferências entre contas: cada uma precisa dos dois lados (saída numa conta e entrada na outra) para o saldo de cada conta bater
  const diasEntre = (a, b) => Math.abs(new Date(String(a).slice(0, 10) + 'T12:00') - new Date(String(b).slice(0, 10) + 'T12:00')) / DIA;
  const trOk = S.base.regras.cx_transf_ok || {}, usados = new Set(), pares = [], soltos = [];
  [...tr].sort((a, b) => String(a.data).localeCompare(String(b.data))).forEach(x => { if (usados.has(x.id)) return; usados.add(x.id);
    const y = ls.find(z => !usados.has(z.id) && String(contaDe(z)) !== String(contaDe(x)) && sinal(z) === -sinal(x) && Math.abs(absV(z) - absV(x)) < 0.011 && diasEntre(z.data, x.data) <= 3);
    if (y) { usados.add(y.id); pares.push(sinal(x) < 0 ? [x, y] : [y, x]); } else if (!trOk[x.id]) soltos.push(x); });
  function transfHtml() {
    if (!pares.length && !soltos.length) return '';
    return `<div class="panel"><h3 style="margin-top:0">↔ Transferências entre contas · no período</h3>
     ${soltos.length ? `<p style="margin:0 0 6px;color:var(--car-d)"><b>${soltos.length} sem o outro lado</b>: o saldo de uma das contas ainda não mudou. Escolha a outra conta e o app lança o lado que falta.</p>
      <table class="dped">${soltos.map(x => `<tr><td>${dstr(String(x.data).slice(0, 10) + 'T12:00')}</td><td>${sinal(x) < 0 ? 'Saiu de' : 'Entrou em'} <b>${esc(nmC0(contaDe(x)))}</b><br><small style="color:var(--mute)">${esc(String(x.observacoes || x.historico || '').slice(0, 70))}</small></td><td style="text-align:right"><b>${brl(absV(x))}</b></td>
       <td>${sinal(x) < 0 ? 'para' : 'veio de'} <select class="trCt" data-id="${x.id}">${opcoes((FIN.contas || []).filter(c => String(c.id) !== String(contaDe(x))), '', '— conta —')}</select></td><td><button class="mini trLado" data-id="${x.id}">Lançar o outro lado</button> <a href="#" class="trIgn" data-id="${x.id}" style="font-size:12px">não é entre minhas contas</a></td></tr>`).join('')}</table>` : ''}
     ${pares.length ? `<details ${soltos.length ? '' : 'open'} style="margin-top:6px"><summary>${pares.length} transferência${pares.length > 1 ? 's' : ''} com os dois lados certos</summary><table class="dped">${pares.map(([sa, en]) => `<tr><td>${dstr(String(sa.data).slice(0, 10) + 'T12:00')}</td><td>${esc(nmC0(contaDe(sa)))} → <b>${esc(nmC0(contaDe(en)))}</b></td><td style="text-align:right">${brl(absV(sa))}</td></tr>`).join('')}</table></details>` : ''}</div>`;
  }
  const porConta = {}; f.filter(x => !ehTransf(x)).forEach(x => { const k = contaDe(x) || '-'; porConta[k] = (porConta[k] || 0) + sinal(x) * absV(x); });
  const nmC = id => (FIN.contas || []).find(c => String(c.id) === String(id))?.descricao || (id === '-' ? 'Sem conta' : '#' + id);
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl">
   <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">${perHtml('cxPer', F)}
    <div><label class="lb">Conta</label><select id="cxConta">${opcoes(FIN.contas || [], F.conta, 'Todas as contas')}</select></div><div><label class="lb">Movimento</label><select id="cxMov">${[['', 'Entradas e saídas'], ['C', 'Só entradas'], ['D', 'Só saídas']].map(([k, n]) => `<option value="${k}" ${F.mov === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    <div><label class="lb">Categoria (Bling)</label><div class="msel" id="cxCt"><button type="button" class="msbtn ${F.sel.size ? 'on' : ''}" id="cxCtBtn">${!F.sel.size ? 'Todas' : (() => { const ps = [...new Set([...F.sel].map(paiDe))]; return F.sel.size === 1 ? nomeCat([...F.sel][0]) : ps.length === 1 ? nomeCurto(ps[0]) + (F.sel.size < (arv.get(ps[0])?.size || 0) ? ` · ${F.sel.size} subcategorias` : '') : `${ps.length} categorias`; })()}</button>
     <div class="msmenu cxct" id="cxCtMenu" hidden><input id="cxCtQ" placeholder="Pesquisar categoria ou subcategoria" value="${esc(F.catQ)}" style="width:100%;margin-bottom:6px"><div class="msatalhos"><button type="button" id="cxCtTodas">Limpar</button></div><div id="cxCtLista"></div></div></div></div>
    <div style="flex:1;min-width:200px;max-width:360px"><label class="lb">Pesquisar</label><input id="cxQ" placeholder="Histórico, conta, tipo ou valor" value="${esc(F.q)}" style="width:100%"></div><button class="btn" id="cxRec" title="Ler de novo no Bling">↻</button><button class="btn" id="cxTrNova" style="margin-left:auto">↔ Transferir entre contas</button><button class="btn pri" id="cxNovo">+ Lançamento</button></div>
   <div class="kpis"><div class="kpi"><small>Entradas</small><b style="color:var(--t-ok)">${brl(ent)}</b></div><div class="kpi"><small>Saídas</small><b style="color:var(--t-bad)">${brl(sai)}</b></div><div class="kpi"><small>Resultado do período</small><b>${brl(ent - sai)}</b></div><div class="kpi"><small>Lançamentos</small><b>${f.length}</b>${tr.length ? `<small class="sub">${tr.length} transferência${tr.length > 1 ? 's' : ''} entre contas (${brl(trV)}) só no histórico (não contam como entrada nem saída)</small>` : ''}</div></div>
   <div id="cxSaldos">${saldosHtml()}</div>
   ${transfHtml()}
   ${(() => { // entradas e saídas do período agrupadas pela categoria (categoria-pai do Bling) e pelo tipo, sem as transferências entre contas
     const base = f.filter(x => !ehTransf(x)); if (!base.length) return ''; const ag = chave => { const m = new Map(); base.forEach(x => { const k = chave(x), r = m.get(k) || { e: 0, s: 0, n: 0 }; sinal(x) > 0 ? r.e += absV(x) : r.s += absV(x); r.n++; m.set(k, r); }); return [...m.entries()].sort((a, b) => (b[1].e + b[1].s) - (a[1].e + a[1].s)); };
     const tab = (ls, nome) => `<table class="dped"><tr><th>${nome}</th><th style="text-align:right">Entradas</th><th style="text-align:right">Saídas</th><th style="text-align:right">Resultado</th><th style="text-align:right">Lanç.</th></tr>${ls.map(([k, r]) => `<tr><td>${esc(k)}</td><td style="text-align:right;color:var(--t-ok)">${r.e ? brl(r.e) : '—'}</td><td style="text-align:right;color:var(--t-bad)">${r.s ? brl(r.s) : '—'}</td><td style="text-align:right;font-weight:600">${brl(r.e - r.s)}</td><td style="text-align:right">${r.n}</td></tr>`).join('')}</table>`;
     const porCat = ag(x => { const c = catDe(x); if (c === '?' || c === '-') return nomeCat(c); const pai = paiDe(c); return pai !== c ? nomeCurto(pai) + ' › ' + nomeCurto(c) : nomeCurto(c); }), porTipo = ag(x => { const t = tipoDe(x); return t === '-' ? 'Sem tipo' : t; });
     return `<details class="panel" ${F.agAberto ? 'open' : ''} id="cxAg"><summary style="cursor:pointer;font-weight:700">Entradas e saídas por categoria e por tipo</summary><div class="row" style="gap:16px;flex-wrap:wrap;align-items:flex-start;margin-top:10px"><div style="flex:1;min-width:320px;overflow-x:auto"><h3 style="margin:0 0 6px">Por categoria</h3>${tab(porCat, 'Categoria')}</div><div style="flex:1;min-width:280px;overflow-x:auto"><h3 style="margin:0 0 6px">Por tipo</h3>${tab(porTipo, 'Tipo')}</div></div><small style="color:var(--mute)">Período e filtros escolhidos acima, sem as transferências entre contas.</small></details>`; })()}
   ${Object.keys(porConta).length > 1 ? `<div class="panel"><h3>Movimento por conta</h3>${Object.entries(porConta).map(([k, v]) => `<div class="row" style="justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--line)"><span>${esc(nmC(k))}</span><b style="color:${v >= 0 ? 'var(--t-ok)' : 'var(--t-bad)'}">${v >= 0 ? '+ ' : '− '}${brl(Math.abs(v))}</b></div>`).join('') + '<small style="color:var(--mute)">Movimento (entradas − saídas) no período escolhido, sem as transferências entre contas. O saldo atual de cada conta está no Bling.</small>'}</div>` : ''}
   <div class="panel" style="overflow-x:auto">${f.length ? `<table class="dped"><tr>${thC('data', 'Data')}${thC('hist', 'Histórico')}${thC('conta', 'Conta')}${thC('cat', 'Categoria')}${thC('tipo', 'Tipo')}${thC('valor', 'Valor', 'text-align:right')}<th></th></tr>${f.map((x, ix) => `<tr><td>${x.data ? dstr(String(x.data).slice(0, 10) + 'T12:00') : '—'}</td><td>${esc(x.observacoes || x.historico || x.descricao || '')}</td><td>${esc(x.contaFinanceira?.descricao || nmC(contaDe(x) || '-'))}</td><td>${catDe(x) === '?' ? '<small style="color:var(--mute)">lendo…</small>' : `<select class="cxcatb" data-ix="${ix}" style="max-width:220px"><option value="-">—</option>${catsOrd.filter(c => String(c.id) === catDe(x) || (sinal(x) > 0 ? [2, 3, 4] : [1, 3, 5]).includes(c.t)).map(c => `<option value="${c.id}" ${String(c.id) === catDe(x) ? 'selected' : ''}>${esc(c.n)}</option>`).join('')}</select>${CA[x.id] ? '<small class="cxapp" title="O Bling não deixa editar este lançamento pela integração (extrato do Bling Conta): a categoria ficou guardada no app">app</small>' : ''}`}</td>
     <td><select class="cxtipo" data-ix="${ix}" style="max-width:170px" title="${TA[x.id] ? 'Tipo ajustado no app (o Bling não deixa editar o tipo pela integração)' : 'Tipo do Bling'}">${[...new Set([tipoDe(x), ...tiposTodos])].map(t => `<option value="${esc(t)}" ${t === tipoDe(x) ? 'selected' : ''}>${t === '-' ? '—' : esc(t)}</option>`).join('')}<option value="__novo">+ Outro…</option></select>${TA[x.id] ? '<small class="cxapp">app</small>' : ''}</td><td style="text-align:right;font-weight:600;color:${ehTransf(x) ? 'var(--soft)' : sinal(x) > 0 ? 'var(--t-ok)' : 'var(--t-bad)'}" title="${ehTransf(x) ? 'Transferência entre contas: só registro, não conta como entrada nem saída' : ''}">${ehTransf(x) ? '↔ ' : sinal(x) > 0 ? '+ ' : '− '}${brl(absV(x))}</td><td style="width:64px;white-space:nowrap">${/^\d+$/.test(String(x.id)) && !OC[x.id] ? `<button class="mini cxed" data-ix="${ix}" title="Alterar o lançamento no Bling">✏️</button> ` : ''}<button class="mini cxoc" data-ix="${ix}" title="${OC[x.id] ? 'Voltar a mostrar no app' : 'Excluir só do app (duplicado): some da lista e dos totais; no Bling continua'}">${OC[x.id] ? '↩' : '✕'}</button></td></tr>`).join('')}</table>` : `<p class="empty">${F.q || F.mov ? 'Nenhum lançamento com esses filtros.' : 'Nenhum lançamento no período.'}</p>`}</div>
   ${buscarCxCat.erro ? `<p style="color:var(--t-bad);font-size:13px">Não deu para ler as categorias dos lançamentos: ${esc(buscarCxCat.erro)}. Publique a última versão da função bling-oauth no Supabase.</p>` : ''}${!(FIN.cats || []).length ? '<p style="color:var(--soft);font-size:13px">Os nomes das categorias não vieram do Bling: falta a permissão <b>Categorias de receitas e despesas</b> no aplicativo do Bling (Central de extensões → Área do integrador → seu aplicativo → Escopos). Marque, salve e reconecte o Bling em Regras e metas.</p>' : ''}
   ${nOc || F.verOc ? `<p style="font-size:13px"><a href="#" id="cxVerOc">${F.verOc ? '← Voltar aos lançamentos' : `Ver ${nOc} lançamento${nOc > 1 ? 's' : ''} excluído${nOc > 1 ? 's' : ''} só do app`}</a></p>` : ''}
   <small style="color:var(--mute)">Lido do Bling agora (Financeiro → Caixas e bancos). As categorias são as do Bling: para mudar, edite o lançamento no Bling e toque em ↻.</small></div></section>`;
  if ($('#cxAg')) $('#cxAg').ontoggle = () => { F.agAberto = $('#cxAg').open; };
  ligarPer('cxPer', F, () => telaCaixas()); $('#cxConta').onchange = e => { F.conta = e.target.value; telaCaixas(); };
  $('#cxRec').onclick = () => { telaCaixas._forca = true; FIN.saldos = null; buscarCxCat.erro = null; ls.forEach(x => delete CXCAT[String(x.id)]); salvaCxCat(); FIN.cats = null; telaCaixas(); };
  $('#cxMov').onchange = e => { F.mov = e.target.value; telaCaixas(); };
  // filtro em cascata: categoria → tipos daquela categoria (marcar a categoria marca todos os tipos dela)
  const desenhaCt = () => { const q = norm(F.catQ), el = $('#cxCtLista'); if (!el) return;
    const cats = [...arv.keys()].sort((a, b) => a === '-' ? 1 : b === '-' ? -1 : nomeCurto(a).localeCompare(nomeCurto(b)));
    el.innerHTML = cats.map(c => { const ts = [...arv.get(c).entries()].sort((a, b) => nomeCurto(a[0]).localeCompare(nomeCurto(b[0]))), bateC = !q || norm(nomeCurto(c)).includes(q), tsV = ts.filter(([t]) => bateC || norm(nomeCurto(t)).includes(q)); if (!tsV.length) return '';
      const n = ts.filter(([t]) => F.sel.has(t)).length, sub = ts.some(([t]) => t !== c), aberta = sub && (F.abertas.has(c) || (q && !bateC));
      return `<div class="ctcat"><label><input type="checkbox" data-ctc="${esc(c)}" ${n === ts.length ? 'checked' : ''} ${n && n < ts.length ? 'data-meio="1"' : ''}><span style="flex:1">${esc(nomeCurto(c))}</span><small style="color:var(--mute)">${ts.reduce((a, x) => a + x[1], 0)}</small>${sub ? `<a href="#" class="ctseta" data-ctab="${esc(c)}">${aberta ? '▾' : '▸'}</a>` : '<span class="ctseta"></span>'}</label>
        ${aberta ? `<div class="cttipos">${tsV.map(([t, k]) => `<label><input type="checkbox" data-ctt="${esc(t)}" ${F.sel.has(t) ? 'checked' : ''}><span style="flex:1">${t === c ? '(direto na categoria)' : esc(nomeCurto(t))}</span><small style="color:var(--mute)">${k}</small></label>`).join('')}</div>` : ''}</div>`; }).join('') || '<small style="color:var(--mute);padding:6px">Nada encontrado</small>';
    el.querySelectorAll('[data-meio]').forEach(i => i.indeterminate = true);
    const aplica = () => { const ab = [...F.abertas], q0 = F.catQ; telaCaixas().then(() => { const m = $('#cxCtMenu'); if (m) { m.hidden = false; const i = $('#cxCtQ'); if (q0) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } } }); };
    el.querySelectorAll('[data-ctc]').forEach(i => i.onchange = () => { const c = i.dataset.ctc, ts = [...arv.get(c).keys()]; ts.forEach(t => i.checked ? F.sel.add(t) : F.sel.delete(t)); if (i.checked) F.abertas.add(c); aplica(); });
    el.querySelectorAll('[data-ctt]').forEach(i => i.onchange = () => { i.checked ? F.sel.add(i.dataset.ctt) : F.sel.delete(i.dataset.ctt); aplica(); });
    el.querySelectorAll('[data-ctab]').forEach(a => a.onclick = e => { e.preventDefault(); e.stopPropagation(); const c = a.dataset.ctab; F.abertas.has(c) ? F.abertas.delete(c) : F.abertas.add(c); desenhaCt(); }); };
  $('#cxCtBtn').onclick = e => { e.stopPropagation(); document.querySelectorAll('.msmenu').forEach(m => { if (m.id !== 'cxCtMenu') m.hidden = true; }); const m = $('#cxCtMenu'); m.hidden = !m.hidden; if (!m.hidden) $('#cxCtQ').focus(); };
  $('#cxCtMenu').onclick = e => e.stopPropagation();
  $('#cxCtQ').oninput = e => { F.catQ = e.target.value; desenhaCt(); };
  $('#cxCtTodas').onclick = () => { F.sel.clear(); F.catQ = ''; telaCaixas(); };
  if (!S.msFecha) { S.msFecha = true; document.addEventListener('click', () => document.querySelectorAll('.msmenu').forEach(m => { if (!m.closest('.mfpanel')) m.hidden = true; })); }
  document.querySelectorAll('th[data-ordc]').forEach(t => t.onclick = () => { const k = t.dataset.ordc; if (F.ord === k) F.dir = -F.dir; else { F.ord = k; F.dir = ['data', 'valor'].includes(k) ? -1 : 1; } telaCaixas(); });
  desenhaCt(); ligarSaldos();
  lerSaldosCx(false).then(() => { if (S.aba === 'fcaixa' && $('#cxSaldos')) { $('#cxSaldos').innerHTML = saldosHtml(); ligarSaldos(); } }).catch(e => { if ($('#cxSaldos')) $('#cxSaldos').innerHTML = `<div class="panel"><h3>Saldo atual por conta</h3><p style="color:var(--t-bad);font-size:13px">Não deu para calcular: ${esc(e.message)}</p></div>`; });
  if ($('#cxVerOc')) $('#cxVerOc').onclick = e => { e.preventDefault(); F.verOc = !F.verOc; telaCaixas(); };
  document.querySelectorAll('.cxoc').forEach(b => b.onclick = async () => { const x = f[+b.dataset.ix], o = { ...(S.base.regras.cx_ocultos || {}) };
    if (o[x.id]) delete o[x.id]; else { if (!confirm(`Excluir só do app?\n\n${x.observacoes || x.descricao || ''} · ${brl(absV(x))}\n\nSome da lista e dos totais aqui. No Bling o lançamento continua.`)) return; o[x.id] = { em: new Date().toISOString(), valor: sinal(x) * absV(x), hist: x.observacoes || '' }; }
    try { await db.salvarRegra('cx_ocultos', o); S.base.regras.cx_ocultos = o; FIN.saldos = null; toast(o[x.id] ? 'Excluído só do app' : 'Voltou para a lista'); telaCaixas(); } catch (e) { erro(e); } });
  const redes = () => { if (S.aba !== 'fcaixa') return; if (document.querySelector('.msmenu:not([hidden])') || document.querySelector('.cxcatb:focus, .cxtipo:focus, #cxQ:focus')) return setTimeout(redes, 1500); telaCaixas(); };
  buscarCxCat(ls, redes);
  const salvaApp = async (chave, id, v) => { const o = { ...(S.base.regras[chave] || {}) }; if (v) o[id] = v; else delete o[id]; await db.salvarRegra(chave, o); S.base.regras[chave] = o; };
  document.querySelectorAll('.cxcatb').forEach(sel => sel.onchange = async () => { const x = f[+sel.dataset.ix], v = sel.value === '-' ? '' : sel.value; sel.disabled = true;
    try { if (/^\d+$/.test(String(x.id))) { const r = await db.bling('caixa_categoria', { caminho: String(x.id), numero: v ? +v : 0 }); CXCAT[String(x.id)] = (r?.data ?? r)?.categoria || null; salvaCxCat(); if (CA[x.id]) await salvaApp('cx_cat_app', x.id, ''); toast('Categoria alterada no Bling'); }
      else { await salvaApp('cx_cat_app', x.id, v); toast('Categoria guardada no app (o Bling não deixa editar o extrato do Bling Conta pela integração)'); }
      telaCaixas(); } catch (e) { sel.disabled = false; toast(e.message.slice(0, 220)); } });
  document.querySelectorAll('.cxtipo').forEach(sel => sel.onchange = async () => { const x = f[+sel.dataset.ix]; let v = sel.value;
    if (v === '__novo') { v = (prompt('Nome do tipo') || '').trim(); if (!v) return telaCaixas(); }
    const orig = (x.descricao || '').trim() || '-'; try { await salvaApp('cx_tipo_app', x.id, v === orig ? '' : v); toast('Tipo alterado'); telaCaixas(); } catch (e) { erro(e); } });
  let tq; $('#cxQ').oninput = e => { F.q = e.target.value; clearTimeout(tq); tq = setTimeout(async () => { await telaCaixas(); const i = $('#cxQ'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); };
  document.querySelectorAll('.cxed').forEach(b => b.onclick = () => editarLancCx(f[+b.dataset.ix], sinal(f[+b.dataset.ix]) > 0 ? 'C' : 'D', contaDe(f[+b.dataset.ix]), catDe(f[+b.dataset.ix])));
  document.querySelectorAll('.trIgn').forEach(a => a.onclick = async e => { e.preventDefault(); const o = { ...(S.base.regras.cx_transf_ok || {}), [a.dataset.id]: 1 }; await db.salvarRegra('cx_transf_ok', o).catch(() => { }); S.base.regras.cx_transf_ok = o; telaCaixas(); });
  document.querySelectorAll('.trLado').forEach(b => b.onclick = async () => { const x = ls.find(z => String(z.id) === b.dataset.id), ct = document.querySelector(`.trCt[data-id="${b.dataset.id}"]`).value; if (!ct) return toast('Escolha a outra conta');
    b.disabled = true; try { await lancarLadoTransf(sinal(x) < 0 ? 'C' : 'D', ct, absV(x), String(x.data).slice(0, 10), `Transferência ${sinal(x) < 0 ? 'vinda de' : 'para'} ${nmC0(contaDe(x))}`); toast('Lado que faltava lançado: o saldo das duas contas foi atualizado'); FIN.saldos = null; telaCaixas._forca = true; telaCaixas(); } catch (e) { b.disabled = false; toast('O Bling recusou: ' + msgBling(e)); } });
  $('#cxTrNova').onclick = () => modalTransferencia(nmC0);
  $('#cxNovo').onclick = () => { modal(`<h3 style="margin-top:0">Novo lançamento no caixa</h3><div class="nbol" id="lxT"><button type="button" data-t="C" class="on">Entrada</button><button type="button" data-t="D">Saída</button></div>
    <div class="row" style="gap:10px;flex-wrap:wrap"><div><label>Data</label><input type="date" id="lxD" value="${hojeISO()}"></div><div><label>Valor</label><input type="number" step="0.01" min="0" id="lxV" style="width:120px"></div><div style="flex:1;min-width:180px"><label>Conta</label><select id="lxC">${opcoes(FIN.contas || [], F.conta, '— escolha —')}</select></div></div>
    <label>Categoria</label><select id="lxCat">${opcoes(catsDo('receber'), '', '— sem categoria —')}</select><label>Histórico</label><input id="lxH" style="width:100%">
    <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="lxOk">Lançar no Bling</button></div>`);
    document.querySelectorAll('#lxT [data-t]').forEach(b => b.onclick = () => { document.querySelectorAll('#lxT [data-t]').forEach(x => x.classList.toggle('on', x === b)); $('#lxCat').innerHTML = opcoes(catsDo(b.dataset.t === 'C' ? 'receber' : 'pagar'), '', '— sem categoria —'); });
    $('#lxOk').onclick = async () => { const v = +$('#lxV').value; if (!(v > 0)) return toast('Coloque o valor'); if (!$('#lxC').value) return toast('Escolha a conta'); if (!$('#lxH').value.trim()) return toast('Escreva o histórico');
      const t = document.querySelector('#lxT .on').dataset.t; $('#lxOk').disabled = true;
      try { await finEsc('POST', '/caixas', { data: $('#lxD').value, competencia: $('#lxD').value, valor: v, debCred: t, idContaContabil: +$('#lxC').value, contaFinanceira: { id: +$('#lxC').value }, observacoes: $('#lxH').value.trim() || (t === 'C' ? 'Entrada' : 'Saída') + ' lançada pelo app', ...($('#lxCat').value ? { categoria: { id: +$('#lxCat').value } } : {}) });
        fecharModal(); toast('Lançamento feito no Bling'); telaCaixas._forca = true; telaCaixas(); } catch (e) { $('#lxOk').disabled = false; toast('O Bling recusou: ' + e.message.slice(0, 160)); } }; };
}

// transferência entre contas: lança os dois lados (saída na origem, entrada no destino) com a categoria de transferência; o lado que já veio do extrato não é lançado de novo
const catTransf = dc => { const cs = FIN.cats || [], ok = c => /transfer/i.test(c.descricao || '');
  return (cs.find(c => ok(c) && +c.tipo === (dc === 'C' ? 4 : 5)) || cs.find(c => ok(c) && +c.tipo === 3) || cs.find(c => ok(c) && +c.tipo === (dc === 'C' ? 2 : 1)) || cs.find(ok))?.id || null; };
async function lancarLadoTransf(dc, conta, valor, data, hist) { const cat = catTransf(dc);
  return finEsc('POST', '/caixas', { data, competencia: data, valor: Math.round(valor * 100) / 100, debCred: dc, idContaContabil: +conta, contaFinanceira: { id: +conta }, observacoes: hist, ...(cat ? { categoria: { id: +cat } } : {}) }); }
async function acharLadoCx(dc, conta, valor, data) { const d = new Date(data + 'T12:00'), ls = await finLer(`/caixas?dataInicial=${isoDe(new Date(d.getTime() - 3 * DIA))}&dataFinal=${isoDe(new Date(d.getTime() + 3 * DIA))}&idContaFinanceira=${conta}`, 5).catch(() => []);
  return (ls || []).find(x => String(x.contaFinanceira?.id ?? '') === String(conta) && (String(x.debCred ?? '').toUpperCase().startsWith('D') ? 'D' : 'C') === dc && Math.abs(Math.abs(+x.valor) - valor) < 0.011) || null; }
function modalTransferencia(nmC0) {
  modal(`<h3 style="margin-top:0">↔ Transferir entre contas</h3><p class="psub" style="margin-top:0">Não é entrada nem saída da empresa: o dinheiro só muda de conta. O app lança os dois lados e atualiza o saldo de cada conta.</p>
   <div class="row" style="gap:10px;flex-wrap:wrap"><div style="flex:1;min-width:180px"><label>De (saiu de)</label><select id="trDe">${opcoes(FIN.contas || [], '', '— conta —')}</select></div><div style="flex:1;min-width:180px"><label>Para (entrou em)</label><select id="trPara">${opcoes(FIN.contas || [], '', '— conta —')}</select></div></div>
   <div class="row" style="gap:10px;flex-wrap:wrap"><div><label>Valor</label><input type="number" step="0.01" min="0" id="trV" style="width:130px"></div><div><label>Data</label><input type="date" id="trD" value="${hojeISO()}"></div><div style="flex:1;min-width:180px"><label>Observação</label><input id="trH" style="width:100%" placeholder="Ex.: Pix do PagBank para o BB"></div></div>
   <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="trOk">Transferir</button></div>`);
  $('#trOk').onclick = async () => { const de = $('#trDe').value, para = $('#trPara').value, v = Math.round((+$('#trV').value || 0) * 100) / 100, d = $('#trD').value || hojeISO(), h = $('#trH').value.trim();
    if (!de || !para) return toast('Escolha as duas contas'); if (de === para) return toast('Escolha contas diferentes'); if (!(v > 0)) return toast('Coloque o valor');
    $('#trOk').disabled = true; $('#trOk').textContent = 'Conferindo o extrato…';
    try { // o extrato da conta integrada (Bling Conta, PagBank) já pode ter trazido um dos lados
      const jaSai = await acharLadoCx('D', de, v, d), jaEnt = await acharLadoCx('C', para, v, d); let feitos = 0;
      if (!jaSai || !confirm(`Já existe uma saída de ${brl(v)} em ${nmC0(de)} no dia ${dstr(String(jaSai.data).slice(0, 10) + 'T12:00')}${jaSai.observacoes ? ' (' + String(jaSai.observacoes).slice(0, 50) + ')' : ''}.\n\nÉ essa transferência? OK = usa essa e não lança a saída de novo`)) { await lancarLadoTransf('D', de, v, d, `Transferência para ${nmC0(para)}${h ? ' · ' + h : ''}`); feitos++; }
      if (!jaEnt || !confirm(`Já existe uma entrada de ${brl(v)} em ${nmC0(para)} no dia ${dstr(String(jaEnt.data).slice(0, 10) + 'T12:00')}${jaEnt.observacoes ? ' (' + String(jaEnt.observacoes).slice(0, 50) + ')' : ''}.\n\nÉ essa transferência? OK = usa essa e não lança a entrada de novo`)) { await lancarLadoTransf('C', para, v, d, `Transferência vinda de ${nmC0(de)}${h ? ' · ' + h : ''}`); feitos++; }
      fecharModal(); toast(feitos ? `Transferência lançada (${feitos} lançamento${feitos > 1 ? 's' : ''}): saldos atualizados` : 'Os dois lados já estavam lançados'); FIN.saldos = null; telaCaixas._forca = true; telaCaixas(); }
    catch (e) { $('#trOk').disabled = false; $('#trOk').textContent = 'Transferir'; toast('O Bling recusou: ' + msgBling(e)); } };
}
// alterar um lançamento de Caixas e bancos direto no Bling (PUT /caixas/{id}); excluir também
function editarLancCx(x, t0, conta0, cat0) {
  const cat = /^\d+$/.test(String(cat0)) ? String(cat0) : '', catsT = t => catsDo(t === 'C' ? 'receber' : 'pagar');
  modal(`<h3 style="margin-top:0">Alterar lançamento</h3><div class="nbol" id="exT"><button type="button" data-t="C" class="${t0 === 'C' ? 'on' : ''}">Entrada</button><button type="button" data-t="D" class="${t0 === 'D' ? 'on' : ''}">Saída</button></div>
    <div class="row" style="gap:10px;flex-wrap:wrap"><div><label>Data</label><input type="date" id="exD" value="${String(x.data || hojeISO()).slice(0, 10)}"></div><div><label>Valor</label><input type="number" step="0.01" min="0" id="exV" value="${Math.abs(val(x.valor)).toFixed(2)}" style="width:120px"></div><div style="flex:1;min-width:180px"><label>Conta</label><select id="exC">${opcoes(FIN.contas || [], conta0, '— escolha —')}</select></div></div>
    <label>Categoria</label><select id="exCat">${opcoes(catsT(t0), cat, '— sem categoria —')}</select><label>Histórico</label><input id="exH" style="width:100%" value="${esc(x.observacoes || x.historico || '')}">
    <div class="row" style="margin-top:14px;justify-content:space-between"><button class="btn" id="exDel" style="color:var(--t-bad)">🗑 Excluir no Bling</button><span class="row" style="gap:6px"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="exOk">Salvar no Bling</button></span></div>`);
  document.querySelectorAll('#exT [data-t]').forEach(b => b.onclick = () => { document.querySelectorAll('#exT [data-t]').forEach(y => y.classList.toggle('on', y === b)); $('#exCat').innerHTML = opcoes(catsT(b.dataset.t), $('#exCat').value, '— sem categoria —'); });
  const semPerm = e => /não permitida/.test(e.message) ? 'Falta publicar a função bling-oauth nova no Supabase (Edge Functions → bling-oauth → colar o código → Deploy).' : 'O Bling recusou: ' + e.message.slice(0, 180);
  $('#exOk').onclick = async () => { const v = +$('#exV').value; if (!(v > 0)) return toast('Coloque o valor'); if (!$('#exC').value) return toast('Escolha a conta'); if (!$('#exH').value.trim()) return toast('Escreva o histórico');
    const t = document.querySelector('#exT .on')?.dataset.t || t0; $('#exOk').disabled = true;
    try { await finEsc('PUT', '/caixas/' + x.id, { data: $('#exD').value, competencia: $('#exD').value, valor: v, debCred: t, idContaContabil: +$('#exC').value, contaFinanceira: { id: +$('#exC').value }, observacoes: $('#exH').value.trim(), ...($('#exCat').value ? { categoria: { id: +$('#exCat').value } } : {}) });
      delete CXCAT[String(x.id)]; salvaCxCat(); FIN.saldos = null; fecharModal(); toast('Lançamento alterado no Bling'); telaCaixas._forca = true; telaCaixas(); } catch (e) { $('#exOk').disabled = false; toast(semPerm(e)); } };
  $('#exDel').onclick = async () => { if (!confirm(`Excluir no Bling o lançamento "${x.observacoes || ''}" de ${brl(Math.abs(val(x.valor)))}? Não dá para desfazer.`)) return; $('#exDel').disabled = true;
    try { await finEsc('DELETE', '/caixas/' + x.id); FIN.saldos = null; fecharModal(); toast('Lançamento excluído no Bling'); telaCaixas._forca = true; telaCaixas(); } catch (e) { $('#exDel').disabled = false; toast(semPerm(e)); } };
}

/* =================== financeiro fase 2: ficha do cliente, faturamento, controle do dia, comissões =================== */
// forma de pagamento de um pedido (ou de uma parcela) em grupos
const FORMAS_G = ['Dinheiro', 'Pix', 'Cartão', 'A prazo', 'Consignado', 'Bonificação', 'Outro'];
const grupoForma = t => { t = String(t || ''); return /dinheiro|esp[eé]cie/i.test(t) ? 'Dinheiro' : /pix/i.test(t) ? 'Pix' : /cart[aã]o|cr[eé]dito|d[eé]bito/i.test(t) ? 'Cartão' : /consig/i.test(t) ? 'Consignado' : /bonif/i.test(t) ? 'Bonificação' : /boleto|prazo|dias|faturad|\d+\s*x|×/i.test(t) ? 'A prazo' : 'Outro'; };
const partesPed = o => Array.isArray(o.pagamentos) && o.pagamentos.length ? o.pagamentos.map(x => ({ forma: grupoForma(x.forma), valor: +x.valor || 0, venc: x.vencimento })) : [{ forma: grupoForma(o.condicao), valor: +o.valor || 0, venc: o.vencimento }];
const nomePessoa = id => (FIN2.perfis || []).find(x => x.id === id)?.nome || (S.eu?.id === id ? S.eu.nome : '—');
const FIN2 = {};
async function pedsPeriodo(de, ate) { FIN2.perfis = FIN2.perfis || await db.perfisTodos().catch(() => []); return (await db.listarPedidos(de + 'T00:00:00', isoDe(new Date(new Date(ate + 'T12:00').getTime() + DIA)) + 'T00:00:00')).filter(o => o.tipo !== 'cancelado'); }
const barraF = (v, max, cor = 'var(--car)') => `<div style="height:8px;border-radius:4px;background:var(--line);min-width:80px"><div style="height:8px;border-radius:4px;width:${max ? Math.max(2, Math.round(v / max * 100)) : 0}%;background:${cor}"></div></div>`;

// ---------- Ficha financeira do cliente ----------
async function telaFicha() {
  const F = S.fiF = S.fiF || {}; const p = F.id ? S.pdvs.find(x => x.id === F.id) : null;
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl"><div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end"><div class="mbusca" style="flex:1;min-width:260px;max-width:460px"><label class="lb">Cliente</label><input id="fiQ" autocomplete="off" placeholder="🔍 Nome do cliente" value="${esc(p?.nome || '')}"><div class="sugs" id="fiS"></div></div></div><div id="fiC">${p ? '<div class="loading">Juntando pedidos e contas do Bling…</div>' : '<p class="empty">Escolha um cliente para ver a ficha financeira: o que comprou, como paga e o que está em aberto.</p>'}</div></div></section>`;
  const q = $('#fiQ'); q.oninput = () => { const t = norm(q.value.trim()); if (t.length < 2) { $('#fiS').style.display = 'none'; return; }
    const ls = S.pdvs.filter(x => norm(x.nome).includes(t)).slice(0, 10); $('#fiS').innerHTML = ls.map(x => `<div data-fi="${x.id}"><b>${esc(x.nome)}</b> <small>${esc(x.bairro || '')} · ${etapa(x.etapa).n}</small></div>`).join('') || '<div><small>Nada encontrado</small></div>'; $('#fiS').style.display = 'block';
    $('#fiS').querySelectorAll('[data-fi]').forEach(d => d.onmousedown = () => { F.id = d.dataset.fi; telaFicha(); }); };
  if (!p) return;
  let peds = [], rec = [], blingErr = ''; const ini = isoDe(new Date(Date.now() - 365 * DIA));
  try { peds = (await pedsPeriodo(ini, hojeISO())).filter(o => o.pdv_id === p.id); } catch (e) { return erro(e); }
  if (p.bling_contato_id) { try { rec = (await finLer('/contas/receber', 20)).filter(x => String(x.contato?.id) === String(p.bling_contato_id)); } catch (e) { blingErr = e.message; } }
  const h = hojeISO(), vend = peds.filter(o => +o.valor > 0), d90 = isoDe(new Date(Date.now() - 90 * DIA)), tot = vend.reduce((a, o) => a + +o.valor, 0), tot90 = vend.filter(o => o.criado_em.slice(0, 10) >= d90).reduce((a, o) => a + +o.valor, 0);
  const aberto = rec.filter(x => [1, 3].includes(+x.situacao)), venc = aberto.filter(x => x.vencimento < h), atraso = x => Math.floor((new Date(h) - new Date(x.vencimento)) / DIA);
  const formas = {}; vend.forEach(o => partesPed(o).forEach(x => formas[x.forma] = (formas[x.forma] || 0) + x.valor));
  let pz = 0, pv = 0; vend.forEach(o => partesPed(o).forEach(x => { if (!x.venc) return; const d = Math.max(0, Math.round((new Date(x.venc + 'T12:00') - new Date(o.criado_em)) / DIA)); pz += d * x.valor; pv += x.valor; }));
  const ult = vend[0], meses = {}; vend.forEach(o => { const m = o.criado_em.slice(0, 7); meses[m] = (meses[m] || 0) + +o.valor; }); const mx = Math.max(1, ...Object.values(meses));
  $('#fiC').innerHTML = `<div class="kpis"><div class="kpi"><small>Comprou em 12 meses</small><b>${brl(tot)}</b><small class="sub">${vend.length} pedido(s)</small></div><div class="kpi"><small>Últimos 90 dias</small><b>${brl(tot90)}</b><small class="sub">${brl(tot90 / 3)} por mês</small></div>
    <div class="kpi"><small>Ticket médio</small><b>${vend.length ? brl(tot / vend.length) : '—'}</b></div><div class="kpi"><small>Última compra</small><b>${ult ? dstr(ult.criado_em) : '—'}</b>${ult ? `<small class="sub">há ${Math.round((Date.now() - new Date(ult.criado_em)) / DIA)} dias</small>` : ''}</div>
    <div class="kpi"><small>Prazo médio</small><b>${pv ? Math.round(pz / pv) + ' dias' : 'à vista'}</b></div><div class="kpi"><small>Em aberto no Bling</small><b style="color:${venc.length ? 'var(--t-bad)' : 'inherit'}">${brl(aberto.reduce((a, x) => a + val(x.valor), 0))}</b><small class="sub">${venc.length ? `${venc.length} vencida(s): ${brl(venc.reduce((a, x) => a + val(x.valor), 0))}` : 'nada vencido'}</small></div></div>
   <div class="row" style="gap:12px;flex-wrap:wrap;align-items:flex-start">
    <div class="panel" style="flex:1;min-width:280px"><h3>Como paga</h3>${Object.keys(formas).length ? FORMAS_G.filter(f => formas[f]).map(f => `<div class="row" style="gap:10px;align-items:center;padding:4px 0"><span style="width:100px">${f}</span>${barraF(formas[f], tot)}<b style="white-space:nowrap">${brl(formas[f])}</b></div>`).join('') : '<p class="empty">Sem compras.</p>'}</div>
    <div class="panel" style="flex:1;min-width:280px"><h3>Compras por mês</h3>${Object.keys(meses).sort().reverse().slice(0, 12).map(m => `<div class="row" style="gap:10px;align-items:center;padding:3px 0"><span style="width:70px">${m.slice(5)}/${m.slice(2, 4)}</span>${barraF(meses[m], mx)}<b style="white-space:nowrap">${brl(meses[m])}</b></div>`).join('') || '<p class="empty">—</p>'}</div></div>
   <div class="panel"><h3>Contas a receber no Bling</h3>${!p.bling_contato_id ? '<p class="empty">Cliente sem cadastro ligado ao Bling.</p>' : blingErr ? `<p style="color:var(--t-bad)">${esc(blingErr)}</p>` : aberto.length ? `<table class="dped"><tr><th>Vencimento</th><th>Documento</th><th style="text-align:right">Valor</th><th>Situação</th></tr>${aberto.sort((a, b) => String(a.vencimento).localeCompare(b.vencimento)).map(x => `<tr><td>${dstr(x.vencimento + 'T12:00')}</td><td>${esc(x.numeroDocumento || '')}</td><td style="text-align:right">${brl(val(x.valor))}</td><td>${x.vencimento < h ? `<span class="badge" style="background:var(--bg-bad)">vencida há ${atraso(x)} dias</span>` : 'a vencer'}</td></tr>`).join('')}</table>` : '<p class="empty">Nada em aberto. 👍</p>'}</div>
   <div class="panel" style="overflow-x:auto"><h3>Pedidos dos últimos 12 meses</h3>${peds.length ? `<table class="dped"><tr><th>Data</th><th>Tipo</th><th style="text-align:right">Un.</th><th>Pagamento</th><th>Vendedor</th><th style="text-align:right">Valor</th></tr>${peds.map(o => `<tr><td>${dstr(o.criado_em)}</td><td>${esc(o.tipo || '')}</td><td style="text-align:right">${o.unidades || 0}</td><td>${esc(o.condicao || '—')}${o.vencimento ? ` <small>· vence ${dstr(o.vencimento + 'T12:00')}</small>` : ''}</td><td>${esc(nomePessoa(o.criado_por))}</td><td style="text-align:right"><b>${brl(+o.valor || 0)}</b></td></tr>`).join('')}</table>` : '<p class="empty">Sem pedidos.</p>'}</div>`;
}

// ---------- Faturamento agrupado ----------
async function telaFaturamento() {
  const F = S.ftF = S.ftF || aplicarPer({ per: 'mes', por: 'dia' });
  $('#main').innerHTML = '<section class="view on"><div class="dash pnl"><div class="loading">Somando o faturamento…</div></div></section>';
  let ls; try { ls = (await pedsPeriodo(F.de, F.ate)).filter(o => +o.valor > 0); } catch (e) { return erro(e); }
  const sem = d => { const x = new Date(d.slice(0, 10) + 'T12:00'), seg = new Date(x.getTime() - ((x.getDay() + 6) % 7) * DIA); return isoDe(seg); };
  const CH = { dia: o => o.criado_em.slice(0, 10), semana: o => sem(o.criado_em), mes: o => o.criado_em.slice(0, 7), cliente: o => o.pdvs?.nome || 'Cliente', regiao: o => regNome(o.pdvs?.regiao), vendedor: o => nomePessoa(o.criado_por), forma: o => grupoForma(o.condicao), tipo: o => o.tipo || '—' };
  const ROT = { dia: d => `${DIAS_SEM[new Date(d + 'T12:00').getDay()]} ${dstr(d + 'T12:00')}`, semana: d => 'semana de ' + dstr(d + 'T12:00'), mes: m => `${m.slice(5)}/${m.slice(0, 4)}` };
  const g = new Map(); ls.forEach(o => { if (F.por === 'forma') { partesPed(o).forEach(x => { const r = g.get(x.forma) || { v: 0, un: 0, n: 0, cl: new Set() }; r.v += x.valor; g.set(x.forma, r); }); return; }
    const k = CH[F.por](o), r = g.get(k) || { v: 0, un: 0, n: 0, cl: new Set() }; r.v += +o.valor; r.un += +o.unidades || 0; r.n++; r.cl.add(o.pdv_id); g.set(k, r); });
  const linhas = [...g.entries()].sort((a, b) => ['dia', 'semana', 'mes'].includes(F.por) ? String(b[0]).localeCompare(String(a[0])) : b[1].v - a[1].v), tot = ls.reduce((a, o) => a + +o.valor, 0), mx = Math.max(1, ...linhas.map(([, r]) => r.v));
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl"><div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">${perHtml('ftPer', F)}<div><label class="lb">Agrupar por</label><select id="ftPor">${[['dia', 'Dia'], ['semana', 'Semana'], ['mes', 'Mês'], ['cliente', 'Cliente'], ['regiao', 'Região'], ['vendedor', 'Vendedor'], ['forma', 'Forma de pagamento'], ['tipo', 'Tipo de pedido']].map(([k, n]) => `<option value="${k}" ${F.por === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
   <div class="kpis"><div class="kpi"><small>Faturamento</small><b>${brl(tot)}</b></div><div class="kpi"><small>Pedidos</small><b>${ls.length}</b></div><div class="kpi"><small>Unidades</small><b>${ls.reduce((a, o) => a + (+o.unidades || 0), 0).toLocaleString('pt-BR')}</b></div><div class="kpi"><small>Ticket médio</small><b>${ls.length ? brl(tot / ls.length) : '—'}</b></div><div class="kpi"><small>Clientes</small><b>${new Set(ls.map(o => o.pdv_id)).size}</b></div></div>
   <div class="panel" style="overflow-x:auto">${linhas.length ? `<table class="dped"><tr><th>${{ dia: 'Dia', semana: 'Semana', mes: 'Mês', cliente: 'Cliente', regiao: 'Região', vendedor: 'Vendedor', forma: 'Forma', tipo: 'Tipo' }[F.por]}</th><th style="text-align:right">Faturamento</th><th style="min-width:120px"></th><th style="text-align:right">% do total</th>${F.por === 'forma' ? '' : '<th style="text-align:right">Pedidos</th><th style="text-align:right">Unidades</th><th style="text-align:right">Ticket</th>'}</tr>${linhas.map(([k, r]) => `<tr><td>${esc(ROT[F.por] ? ROT[F.por](k) : k)}</td><td style="text-align:right"><b>${brl(r.v)}</b></td><td>${barraF(r.v, mx)}</td><td style="text-align:right">${tot ? Math.round(r.v / tot * 1000) / 10 : 0}%</td>${F.por === 'forma' ? '' : `<td style="text-align:right">${r.n}</td><td style="text-align:right">${r.un.toLocaleString('pt-BR')}</td><td style="text-align:right">${brl(r.v / r.n)}</td>`}</tr>`).join('')}</table>` : '<p class="empty">Nenhum pedido com valor no período.</p>'}
   <small style="color:var(--mute)">Pedidos do app com valor (bonificação fora). Forma de pagamento: pagamento dividido conta cada parte na sua forma.</small></div></div></section>`;
  ligarPer('ftPer', F, telaFaturamento); $('#ftPor').onchange = e => { F.por = e.target.value; telaFaturamento(); };
}

// ---------- Controle do dia (prestação de contas) ----------
async function telaControleDia() {
  const F = S.cdF = S.cdF || { d: hojeISO() };
  $('#main').innerHTML = '<section class="view on"><div class="dash pnl"><div class="loading">Lendo os pedidos do dia…</div></div></section>';
  let ls; try { ls = await pedsPeriodo(F.d, F.d); } catch (e) { return erro(e); }
  const CF = S.base.regras.caixa_dia || {}, conf = CF[F.d] || {};
  const pess = {}; ls.forEach(o => partesPed(o).forEach(x => { const k = o.criado_por || '-', r = pess[k] = pess[k] || {}; r[x.forma] = (r[x.forma] || 0) + x.valor; }));
  const porF = {}; ls.forEach(o => partesPed(o).forEach(x => porF[x.forma] = (porF[x.forma] || 0) + x.valor)); const fs = FORMAS_G.filter(f => porF[f]);
  const tot = ls.reduce((a, o) => a + (+o.valor || 0), 0);
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl"><div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end"><div><label class="lb">Dia</label><input type="date" id="cdD" value="${F.d}"></div><button class="btn" id="cdAnt">← dia anterior</button>${F.d < hojeISO() ? '<button class="btn" id="cdProx">próximo dia →</button>' : ''}</div>
   <div class="kpis"><div class="kpi"><small>Vendido no dia</small><b>${brl(tot)}</b><small class="sub">${ls.length} pedido(s)</small></div>${fs.map(f => `<div class="kpi"><small>${f}</small><b>${brl(porF[f])}</b></div>`).join('')}</div>
   <div class="panel" style="overflow-x:auto"><h3>Prestação de contas por pessoa</h3>${Object.keys(pess).length ? `<table class="dped"><tr><th>Pessoa</th>${fs.map(f => `<th style="text-align:right">${f}</th>`).join('')}<th style="text-align:right">Dinheiro entregue</th><th>Conferido</th></tr>${Object.entries(pess).map(([k, r]) => { const c = conf[k] || {}; return `<tr><td><b>${esc(nomePessoa(k))}</b></td>${fs.map(f => `<td style="text-align:right">${r[f] ? brl(r[f]) : '—'}</td>`).join('')}<td style="text-align:right"><input type="number" step="0.01" min="0" class="cdEnt" data-k="${k}" value="${c.entregue ?? ''}" placeholder="${(r.Dinheiro || 0).toFixed(2)}" style="width:110px;text-align:right">${c.entregue != null && Math.abs(c.entregue - (r.Dinheiro || 0)) > 0.009 ? `<br><small style="color:var(--t-bad)">diferença ${brl(c.entregue - (r.Dinheiro || 0))}</small>` : ''}</td><td><label class="chkcomp" style="margin:0"><input type="checkbox" class="cdOk" data-k="${k}" ${c.ok ? 'checked' : ''}> ${c.ok ? `<small>${esc(c.quem || '')}</small>` : ''}</label></td></tr>`; }).join('')}</table>` : '<p class="empty">Nenhum pedido neste dia.</p>'}
    <small style="color:var(--mute)">Dinheiro esperado = pedidos pagos em dinheiro de cada pessoa. Digite quanto foi entregue e marque como conferido.</small></div>
   <div class="panel" style="overflow-x:auto"><h3>Pedidos do dia</h3>${ls.length ? `<table class="dped"><tr><th>Hora</th><th>Cliente</th><th>Pessoa</th><th>Pagamento</th><th style="text-align:right">Valor</th></tr>${ls.map(o => `<tr><td>${new Date(o.criado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</td><td>${esc(o.pdvs?.nome || '')}</td><td>${esc(nomePessoa(o.criado_por))}</td><td>${partesPed(o).map(x => `${x.forma}${partesPed(o).length > 1 ? ' ' + brl(x.valor) : ''}`).join(' + ')}</td><td style="text-align:right"><b>${brl(+o.valor || 0)}</b></td></tr>`).join('')}</table>` : '<p class="empty">—</p>'}</div></div></section>`;
  const ir = d => { F.d = d; telaControleDia(); };
  $('#cdD').onchange = e => ir(e.target.value || hojeISO()); $('#cdAnt').onclick = () => ir(isoDe(new Date(new Date(F.d + 'T12:00').getTime() - DIA))); if ($('#cdProx')) $('#cdProx').onclick = () => ir(isoDe(new Date(new Date(F.d + 'T12:00').getTime() + DIA)));
  const salvar = async (k, patch) => { const t = { ...(S.base.regras.caixa_dia || {}) }; t[F.d] = { ...(t[F.d] || {}), [k]: { ...((t[F.d] || {})[k] || {}), ...patch } }; try { await db.salvarRegra('caixa_dia', t); S.base.regras.caixa_dia = t; telaControleDia(); } catch (e) { erro(e); } };
  document.querySelectorAll('.cdEnt').forEach(i => i.onchange = () => salvar(i.dataset.k, { entregue: i.value === '' ? null : Math.round(+i.value * 100) / 100 }));
  document.querySelectorAll('.cdOk').forEach(i => i.onchange = () => salvar(i.dataset.k, { ok: i.checked, quem: i.checked ? S.eu?.nome || '' : '', em: new Date().toISOString() }));
}

// ---------- Comissões por vendedor ----------
async function telaComissoes() {
  const F = S.cmF = S.cmF || aplicarPer({ per: 'mes', base: 'fat' });
  $('#main').innerHTML = '<section class="view on"><div class="dash pnl"><div class="loading">Calculando as comissões…</div></div></section>';
  let ls, hist; try { [ls, hist] = await Promise.all([pedsPeriodo(F.de, F.ate), pedsPeriodo(isoDe(new Date(new Date(F.de + 'T12:00').getTime() - 400 * DIA)), isoDe(new Date(new Date(F.de + 'T12:00').getTime() - DIA)))]); } catch (e) { return erro(e); }
  const CM = S.base.regras.comissoes || {}, antes = new Set(hist.filter(o => +o.valor > 0).map(o => o.pdv_id)), vend = ls.filter(o => +o.valor > 0);
  const P = {}; vend.forEach(o => { const k = o.criado_por || '-', r = P[k] = P[k] || { fat: 0, avista: 0, n: 0, cl: new Set(), novos: new Set(), un: 0 }; r.fat += +o.valor; r.n++; r.un += +o.unidades || 0; r.cl.add(o.pdv_id); if (!antes.has(o.pdv_id)) r.novos.add(o.pdv_id);
    partesPed(o).forEach(x => { if (['Dinheiro', 'Pix', 'Cartão'].includes(x.forma)) r.avista += x.valor; }); });
  (FIN2.perfis || []).forEach(x => { if (CM[x.id] && !P[x.id]) P[x.id] = { fat: 0, avista: 0, n: 0, cl: new Set(), novos: new Set(), un: 0 }; });
  const baseDe = r => F.base === 'avista' ? r.avista : r.fat, cfg = k => CM[k] || {}, com = (k, r) => baseDe(r) * (+cfg(k).pct || 0) / 100 + r.novos.size * (+cfg(k).novo || 0);
  const linhas = Object.entries(P).sort((a, b) => b[1].fat - a[1].fat), totC = linhas.reduce((a, [k, r]) => a + com(k, r), 0);
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl"><div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">${perHtml('cmPer', F)}<div><label class="lb">Comissão sobre</label><select id="cmBase"><option value="fat" ${F.base === 'fat' ? 'selected' : ''}>Tudo que vendeu</option><option value="avista" ${F.base === 'avista' ? 'selected' : ''}>Só o recebido à vista (dinheiro, Pix, cartão)</option></select></div></div>
   <div class="kpis"><div class="kpi"><small>Faturamento do período</small><b>${brl(vend.reduce((a, o) => a + +o.valor, 0))}</b></div><div class="kpi"><small>Comissões</small><b>${brl(totC)}</b></div><div class="kpi"><small>Clientes novos</small><b>${new Set(linhas.flatMap(([, r]) => [...r.novos])).size}</b></div></div>
   <div class="panel" style="overflow-x:auto"><table class="dped"><tr><th>Vendedor</th><th style="text-align:right">Faturamento</th><th style="text-align:right">Pedidos</th><th style="text-align:right">Clientes</th><th style="text-align:right">Novos</th><th style="text-align:right">% comissão</th><th style="text-align:right">R$ por cliente novo</th><th style="text-align:right">Comissão</th></tr>
    ${linhas.map(([k, r]) => `<tr><td><b>${esc(nomePessoa(k))}</b></td><td style="text-align:right">${brl(r.fat)}${F.base === 'avista' ? `<br><small>à vista ${brl(r.avista)}</small>` : ''}</td><td style="text-align:right">${r.n}</td><td style="text-align:right">${r.cl.size}</td><td style="text-align:right">${r.novos.size}</td><td style="text-align:right">${k === '-' ? '—' : `<input type="number" step="0.1" min="0" class="cmP" data-k="${k}" data-c="pct" value="${cfg(k).pct ?? ''}" placeholder="0" style="width:70px;text-align:right">`}</td><td style="text-align:right">${k === '-' ? '—' : `<input type="number" step="1" min="0" class="cmP" data-k="${k}" data-c="novo" value="${cfg(k).novo ?? ''}" placeholder="0" style="width:80px;text-align:right">`}</td><td style="text-align:right"><b>${brl(com(k, r))}</b></td></tr>`).join('') || '<tr><td colspan="8" class="empty">Nenhuma venda no período.</td></tr>'}</table>
   <small style="color:var(--mute)">Vendedor = quem lançou o pedido no app. Cliente novo = primeira compra nos últimos 400 dias. O % e o valor por cliente novo ficam salvos para cada pessoa.</small></div></div></section>`;
  ligarPer('cmPer', F, telaComissoes); $('#cmBase').onchange = e => { F.base = e.target.value; telaComissoes(); };
  document.querySelectorAll('.cmP').forEach(i => i.onchange = async () => { const t = { ...(S.base.regras.comissoes || {}) }, k = i.dataset.k; t[k] = { ...(t[k] || {}), [i.dataset.c]: i.value === '' ? null : +i.value }; try { await db.salvarRegra('comissoes', t); S.base.regras.comissoes = t; toast('Comissão salva'); telaComissoes(); } catch (e) { erro(e); } });
}

/* =================== estoque =================== */
// saldo por produto no depósito e no carro de cada um; entradas de compra, carga/devolução do carro, perdas e inventário.
// As reposições e vendas baixam sozinhas do carro de quem fez (vendido, bonificado e trocado).
const TIPOS_EST = { compra: 'Compra', carga: 'Carga do carro', retorno: 'Devolução do carro', venda: 'Venda', bonificacao: 'Bonificação', troca: 'Troca', perda: 'Perda / vencido', ajuste: 'Ajuste de inventário' };
const EST = {};
const nomeProd = p => `${(p.linha || '').split(' ')[0]} ${p.sabor}`;
async function telaEstoqueApp() {
  $('#main').innerHTML = '<section class="view on"><div class="loading">Carregando o estoque…</div></section>';
  try { [EST.movs, EST.perfis] = await Promise.all([db.estoqueMovs(), db.perfisLista()]); }
  catch (e) { if (/estoque_mov/.test(e.message || '')) return $('#main').innerHTML = `<section class="view on"><div class="dash pnl"><div class="panel"><h3>Falta criar a tabela do estoque</h3><p>Rode o <b>034_estoque.sql</b> no Supabase (SQL Editor → colar → Run) e abra esta aba de novo.</p></div></div></section>`; return erro(e); }
  desenharEstoque();
}
function calcEstoque() {
  const prods = S.base.produtos, locais = ['deposito', ...EST.perfis.map(p => 'carro:' + p.id)], sal = {}, agora = Date.now();
  prods.forEach(p => { sal[p.id] = {}; locais.forEach(l => sal[p.id][l] = 0); });
  let primeiro = agora; const saiu = {}, ultCusto = {};
  EST.movs.forEach(m => { const t = new Date(m.em).getTime(); if (t < primeiro) primeiro = t; if (!sal[m.produto_id]) return; sal[m.produto_id][m.local] = (sal[m.produto_id][m.local] || 0) + +m.qtd;
    if (['venda', 'bonificacao', 'troca'].includes(m.tipo) && t > agora - 56 * DIA) saiu[m.produto_id] = (saiu[m.produto_id] || 0) - +m.qtd;
    if (m.tipo === 'compra' && m.custo_unit && (!ultCusto[m.produto_id] || t > ultCusto[m.produto_id].t)) ultCusto[m.produto_id] = { t, v: +m.custo_unit }; });
  const semanas = Math.max(1, Math.min(8, (agora - primeiro) / (7 * DIA))), min = S.base.regras.estoque_min || {};
  const linhas = prods.map(p => { const tot = Object.values(sal[p.id]).reduce((a, b) => a + b, 0), sem = (saiu[p.id] || 0) / semanas, cob = sem > 0 ? tot / (sem / 7) : null;
    const mn = min[p.id] != null ? +min[p.id] : Math.ceil(sem * 2), custo = ultCusto[p.id]?.v ?? +p.custo ?? 0;
    return { p, sal: sal[p.id], tot, sem, cob, mn, custo, st: tot <= 0 ? 'zerado' : tot < mn ? 'comprar' : 'ok' }; });
  const hoje0 = hojeISO(), em15 = isoDe(new Date(agora + 15 * DIA));
  const lotes = EST.movs.filter(m => m.tipo === 'compra' && m.validade && m.validade <= em15 && sal[m.produto_id] && Object.values(sal[m.produto_id]).reduce((a, b) => a + b, 0) > 0).sort((a, b) => a.validade < b.validade ? -1 : 1);
  return { locais, linhas, lotes, hoje0 };
}
const nomeLocal = l => l === 'deposito' ? 'Depósito' : 'Carro ' + ((EST.perfis.find(p => 'carro:' + p.id === l)?.nome || '?').split(' ')[0]);
function desenharEstoque() {
  const C = calcEstoque(), L = C.linhas, tot = L.reduce((a, x) => a + Math.max(0, x.tot), 0), val = L.reduce((a, x) => a + Math.max(0, x.tot) * x.custo, 0);
  const semT = L.reduce((a, x) => a + x.sem, 0), cobT = semT > 0 ? tot / (semT / 7) : null, f = EST.f || {};
  const sinal = v => v > 0 ? 'var(--t-ok)' : v < 0 ? 'var(--t-bad)' : 'var(--mute)';
  const hist = EST.movs.filter(m => (!f.tipo || m.tipo === f.tipo) && (!f.local || m.local === f.local)).slice(0, 200), prod = Object.fromEntries(S.base.produtos.map(p => [p.id, p]));
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl">
   <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn pri" data-em="compra">+ Entrada (compra)</button><button class="btn" data-em="carga">🚚 Carregar carro</button><button class="btn" data-em="retorno">↩ Devolver do carro</button><button class="btn" data-em="perda">Perda / vencido</button><button class="btn" data-em="ajuste">📋 Inventário</button></div>
   <div class="kpis"><div class="kpi"><small>Unidades em estoque</small><b>${fmt(Math.round(tot))}</b><small class="sub">depósito + carros</small></div><div class="kpi"><small>Valor a custo</small><b>${brl(val)}</b><small class="sub">pelo último custo de compra</small></div>
    <div class="kpi"><small>Cobertura</small><b>${cobT == null ? '—' : Math.round(cobT) + ' dias'}</b><small class="sub">no ritmo de saída das últimas semanas</small></div>
    <div class="kpi"><small>Para comprar</small><b style="color:${L.some(x => x.st !== 'ok') ? 'var(--t-bad)' : 'inherit'}">${L.filter(x => x.st !== 'ok').length}</b><small class="sub">sabores abaixo do mínimo</small></div></div>
   ${C.lotes.length ? `<div class="esteira" style="margin:0"><b>⏳ Lotes vencendo em até 15 dias</b><p style="margin:4px 0 0">${C.lotes.slice(0, 8).map(m => `${esc(nomeProd(prod[m.produto_id] || {}))}${m.lote ? ' · lote ' + esc(m.lote) : ''} vence ${dstr(m.validade + 'T12:00')}${m.validade < C.hoje0 ? ' (vencido)' : ''}`).join(' · ')}</p></div>` : ''}
   <div class="panel" style="overflow-x:auto"><h3>Saldo por produto</h3><p class="psub">Saída/semana = vendido + bonificado + trocado (média das últimas semanas). Mínimo: toque para mudar (padrão: 2 semanas de saída).</p>
    <table class="dped"><tr><th>Produto</th>${C.locais.map(l => `<th>${esc(nomeLocal(l))}</th>`).join('')}<th>Total</th><th>Saída/sem.</th><th>Cobertura</th><th>Mínimo</th><th></th></tr>
    ${LINHAS.map(li => { const ls = L.filter(x => x.p.linha === li.k || (x.p.linha || '').startsWith(li.k)); return ls.length ? `<tr><td colspan="${C.locais.length + 6}" style="background:var(--sand);font-weight:600;font-size:12px">${esc(li.n)}</td></tr>` + ls.map(x => `<tr><td>${esc(x.p.sabor)}</td>${C.locais.map(l => `<td style="color:${x.sal[l] < 0 ? 'var(--t-bad)' : 'inherit'}">${fmt(x.sal[l] || 0)}</td>`).join('')}<td><b>${fmt(x.tot)}</b></td><td>${x.sem ? dec(x.sem) : '—'}</td><td>${x.cob == null ? '—' : Math.round(x.cob) + ' d'}</td>
      <td><input type="number" min="0" class="estmin" data-p="${x.p.id}" value="${x.mn}" style="width:64px"></td><td>${x.st === 'ok' ? '<span class="badge" style="background:var(--bg-ok)">ok</span>' : `<span class="badge" style="background:${x.st === 'zerado' ? '#DC2626' : '#F5A524'};color:#fff">${x.st === 'zerado' ? 'zerado' : 'comprar ' + Math.max(0, Math.ceil(x.mn * 2 - x.tot))}</span>`}</td></tr>`).join('') : ''; }).join('')}
    ${(() => { const resto = L.filter(x => !LINHAS.some(li => x.p.linha === li.k || (x.p.linha || '').startsWith(li.k))); return resto.map(x => `<tr><td>${esc(nomeProd(x.p))}</td>${C.locais.map(l => `<td>${fmt(x.sal[l] || 0)}</td>`).join('')}<td><b>${fmt(x.tot)}</b></td><td>${x.sem ? dec(x.sem) : '—'}</td><td>${x.cob == null ? '—' : Math.round(x.cob) + ' d'}</td><td><input type="number" min="0" class="estmin" data-p="${x.p.id}" value="${x.mn}" style="width:64px"></td><td></td></tr>`).join(''); })()}</table></div>
   <div class="panel" style="overflow-x:auto"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><h3 style="margin:0">Movimentações</h3>
    <div class="row" style="gap:6px"><select id="esTipo"><option value="">Todos os tipos</option>${Object.entries(TIPOS_EST).map(([k, n]) => `<option value="${k}" ${f.tipo === k ? 'selected' : ''}>${n}</option>`).join('')}</select><select id="esLocal"><option value="">Todos os locais</option>${C.locais.map(l => `<option value="${l}" ${f.local === l ? 'selected' : ''}>${esc(nomeLocal(l))}</option>`).join('')}</select></div></div>
    ${hist.length ? `<table class="dped" style="margin-top:8px"><tr><th>Quando</th><th>Produto</th><th>Local</th><th>Tipo</th><th>Qtd.</th><th>Por</th><th>Obs.</th><th></th></tr>${hist.map(m => `<tr><td>${new Date(m.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td><td>${esc(nomeProd(prod[m.produto_id] || { sabor: '#' + m.produto_id }))}</td><td>${esc(nomeLocal(m.local))}</td><td>${TIPOS_EST[m.tipo] || m.tipo}</td><td style="color:${sinal(+m.qtd)};font-weight:600">${+m.qtd > 0 ? '+' : ''}${fmt(+m.qtd)}</td><td>${esc(m.perfis?.nome || '')}</td><td><small>${esc([m.obs, m.lote ? 'lote ' + m.lote : '', m.validade ? 'val. ' + dstr(m.validade + 'T12:00') : '', m.ref ? 'automático (reposição/venda)' : ''].filter(Boolean).join(' · '))}</small></td><td>${m.ref ? '' : `<button class="mini" data-apaga="${m.id}" title="Apagar este lançamento">✕</button>`}</td></tr>`).join('')}</table>` : '<p class="empty">Nenhuma movimentação ainda. Comece com "+ Entrada (compra)" ou "📋 Inventário" para lançar o que tem hoje.</p>'}</div>
  </div></section>`;
  document.querySelectorAll('[data-em]').forEach(b => b.onclick = () => modalEstoque(b.dataset.em, C));
  $('#esTipo').onchange = e => { EST.f = { ...f, tipo: e.target.value }; desenharEstoque(); }; $('#esLocal').onchange = e => { EST.f = { ...f, local: e.target.value }; desenharEstoque(); };
  document.querySelectorAll('.estmin').forEach(i => i.onchange = async () => { const m = { ...(S.base.regras.estoque_min || {}), [i.dataset.p]: Math.max(0, +i.value || 0) }; try { await db.salvarRegra('estoque_min', m); S.base.regras.estoque_min = m; desenharEstoque(); } catch (e) { erro(e); } });
  document.querySelectorAll('[data-apaga]').forEach(b => b.onclick = async () => { if (!confirm('Apagar este lançamento do estoque?')) return; try { await db.apagarMovEstoque(b.dataset.apaga); EST.movs = EST.movs.filter(m => String(m.id) !== b.dataset.apaga); desenharEstoque(); toast('Lançamento apagado'); } catch (e) { erro(e); } });
}
// lançamentos: compra, carga, devolução, perda e inventário (grade de produtos + caixas)
async function modalEstoque(tipo, C) {
  const prods = S.base.produtos, carros = C.locais.filter(l => l !== 'deposito'), meu = 'carro:' + S.eu.id;
  const tit = { compra: 'Entrada de compra', carga: 'Carregar o carro', retorno: 'Devolver do carro para o depósito', perda: 'Perda / vencido', ajuste: 'Inventário (contagem do estoque)' }[tipo];
  const selLocal = (id, ls, v) => `<select id="${id}">${ls.map(l => `<option value="${l}" ${l === v ? 'selected' : ''}>${esc(nomeLocal(l))}</option>`).join('')}</select>`;
  const topo = tipo === 'compra' ? `<div class="row" style="gap:10px;flex-wrap:wrap"><div><label>Entra em</label>${selLocal('emLoc', C.locais, 'deposito')}</div><div><label>Fornecedor</label><input id="emForn" placeholder="Baccaro, Monkey…"></div><div><label>Lote</label><input id="emLote" style="width:110px"></div><div><label>Validade</label><input type="date" id="emVal"></div></div>`
    : tipo === 'carga' || tipo === 'retorno' ? `<div><label>Carro</label>${selLocal('emLoc', carros, carros.includes(meu) ? meu : carros[0])}</div>`
    : `<div><label>Local</label>${selLocal('emLoc', C.locais, tipo === 'perda' ? (carros.includes(meu) ? meu : 'deposito') : 'deposito')}</div>`;
  const colQ = tipo === 'ajuste' ? 'Contado' : 'Qtd.';
  modal(`<h3>${tit}</h3>${topo}
   ${tipo === 'compra' || tipo === 'carga' ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin:10px 0 4px"><small style="color:var(--mute)">Caixas:</small>${KITS.map((k, i) => `<button type="button" class="mini cxbtn" data-kit="${i}">+1 ${esc(k.n)}</button>`).join('')}${tipo === 'carga' ? '<button type="button" class="mini" id="emRota">usar a carga da rota de hoje</button>' : ''}</div>` : ''}
   <div style="max-height:46vh;overflow:auto;margin-top:6px"><table class="dped"><tr><th>Produto</th><th id="emSaldoH">Saldo</th><th>${colQ}</th>${tipo === 'compra' ? '<th>Custo un.</th>' : ''}</tr>
   ${prods.map(p => `<tr><td>${esc(nomeProd(p))}</td><td class="emS" data-p="${p.id}"></td><td><input type="number" min="0" class="emQ" data-p="${p.id}" data-cod="${esc(p.codigo || p.bling_codigo || '')}" style="width:74px"></td>${tipo === 'compra' ? `<td><input type="number" step="0.01" min="0" class="emC" data-p="${p.id}" value="${p.custo ?? ''}" style="width:80px"></td>` : ''}</tr>`).join('')}</table></div>
   <label>Observação</label><input id="emObs" style="width:100%" placeholder="${tipo === 'perda' ? 'Motivo: vencido, quebrado…' : ''}">
   <div class="row" style="margin-top:14px;justify-content:space-between;align-items:center"><small id="emTot" style="color:var(--mute)"></small><span><button class="btn" onclick="fecharModal()">Cancelar</button> <button class="btn pri" id="emOk">Lançar</button></span></div>`);
  const pintaSaldo = () => { const l = $('#emLoc').value; document.querySelectorAll('.emS').forEach(td => td.textContent = fmt(C.linhas.find(x => String(x.p.id) === td.dataset.p)?.sal[l] || 0));
    $('#emSaldoH').textContent = 'Saldo ' + nomeLocal(l).toLowerCase(); if (tipo === 'ajuste' || tipo === 'retorno') document.querySelectorAll('.emQ').forEach(i => { const v = C.linhas.find(x => String(x.p.id) === i.dataset.p)?.sal[l] || 0; i.value = tipo === 'ajuste' ? Math.max(0, v) : (v > 0 ? v : ''); }); soma(); };
  const soma = () => { $('#emTot').textContent = [...document.querySelectorAll('.emQ')].reduce((a, i) => a + (+i.value || 0), 0) + ' unidades'; };
  $('#emLoc').onchange = pintaSaldo; document.querySelectorAll('.emQ').forEach(i => i.oninput = soma); pintaSaldo();
  const byCod = c => document.querySelector(`.emQ[data-p="${S.base.produtos.find(p => p.codigo === c || p.bling_codigo === c)?.id}"]`);
  document.querySelectorAll('[data-kit]').forEach(b => b.onclick = () => { Object.entries(KITS[+b.dataset.kit].q).forEach(([cod, q]) => { const i = byCod(cod); if (i) i.value = (+i.value || 0) + q; }); soma(); });
  if ($('#emRota')) $('#emRota').onclick = async () => { const mot = $('#emLoc').value.split(':')[1]; try { const r = await db.obterRota(hojeISO(), mot); const cg = r?.carga; if (!cg || !Object.keys(cg).length) return toast('A rota de hoje desse carro não tem carga ajustada salva');
    document.querySelectorAll('.emQ').forEach(i => i.value = cg[i.dataset.p] || ''); soma(); } catch (e) { erro(e); } };
  $('#emOk').onclick = async () => {
    const loc = $('#emLoc').value, obs = $('#emObs').value.trim() || null, rows = [], base = { usuario_id: S.eu.id, obs };
    document.querySelectorAll('.emQ').forEach(i => { const pid = +i.dataset.p, q = +i.value; if (i.value === '' || (tipo !== 'ajuste' && !(q > 0))) return;
      if (tipo === 'compra') rows.push({ ...base, produto_id: pid, local: loc, qtd: q, tipo, custo_unit: +document.querySelector(`.emC[data-p="${pid}"]`).value || null, lote: $('#emLote').value.trim() || null, validade: $('#emVal').value || null, obs: [$('#emForn').value.trim(), obs].filter(Boolean).join(' · ') || null });
      else if (tipo === 'carga') { rows.push({ ...base, produto_id: pid, local: 'deposito', qtd: -q, tipo }); rows.push({ ...base, produto_id: pid, local: loc, qtd: q, tipo }); }
      else if (tipo === 'retorno') { rows.push({ ...base, produto_id: pid, local: loc, qtd: -q, tipo }); rows.push({ ...base, produto_id: pid, local: 'deposito', qtd: q, tipo }); }
      else if (tipo === 'perda') rows.push({ ...base, produto_id: pid, local: loc, qtd: -q, tipo });
      else if (tipo === 'ajuste') { const atual = C.linhas.find(x => x.p.id === pid)?.sal[loc] || 0, dif = q - atual; if (dif) rows.push({ ...base, produto_id: pid, local: loc, qtd: dif, tipo, obs: obs || `contado ${q}, sistema ${atual}` }); } });
    if (!rows.length) return toast(tipo === 'ajuste' ? 'Nada mudou: o contado é igual ao saldo' : 'Coloque as quantidades');
    $('#emOk').disabled = true;
    try { await db.lancarEstoque(rows); fecharModal(); toast(`${tit}: lançado`); telaEstoqueApp(); } catch (e) { $('#emOk').disabled = false; erro(e); }
  };
}

/* =================== contatos =================== */
function telaContatos() {
  $('#main').innerHTML = `<section class="view on"><div class="tablewrap"><div class="toolbar"><input id="kq" placeholder="Buscar contato…" style="width:240px"><button class="btn pri" id="kNovo">+ Novo contato</button><span id="kN" style="color:var(--mute)"></span></div><table id="ktbl"></table></div></section>`;
  const neg = id => S.pdvs.filter(p => p.contato_id === id);
  const draw = () => { const q = norm($('#kq').value); const ds = S.contatos.filter(c => !q || norm(c.nome + ' ' + (c.empresa || '') + ' ' + (c.telefone || '')).includes(q));
    $('#kN').textContent = ds.length + ' contatos';
    $('#ktbl').innerHTML = `<tr><th>Nome</th><th>Empresa</th><th>Cargo</th><th>Telefone</th><th>E-mail</th><th>Negócios</th></tr>` + ds.map(c => `<tr data-id="${c.id}" style="cursor:pointer"><td><b>${esc(c.nome)}</b>${c.comprador ? ' 🛒' : ''}</td><td>${esc(c.empresa || '')}</td><td>${esc(c.cargo || '')}</td><td>${esc(c.telefone || '')}</td><td>${esc(c.email || '')}</td><td>${neg(c.id).map(p => esc(p.nome)).join(', ') || '—'}</td></tr>`).join('');
    $('#ktbl').querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => abrirContato(tr.dataset.id)); };
  manter('contatos', ['kq']);
  $('#kq').oninput = draw; draw();
  $('#kNovo').onclick = () => formContato(null);
}
function formContato(c) {
  modal(`<h3>${c ? 'Editar contato' : 'Novo contato'}</h3><label>Nome</label><input id="fNome" value="${esc(c?.nome || '')}">
  <div class="row"><div style="flex:1"><label>Empresa</label><input id="fEmp" value="${esc(c?.empresa || '')}"></div><div style="flex:1"><label>Cargo</label><select id="fCargo"><option value="">—</option>${CARGOS.map(x => `<option ${x === c?.cargo ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
  <div class="row"><div style="flex:1"><label>Telefone</label><input id="fTel" value="${esc(c?.telefone || '')}"></div><div style="flex:1"><label>WhatsApp</label><input id="fWpp" value="${esc(c?.whatsapp || '')}"></div></div>
  <label>E-mail</label><input id="fEmail" value="${esc(c?.email || '')}">
  <label class="chkcomp"><input type="checkbox" id="fComp" ${c?.comprador ? 'checked' : ''}> 🛒 É o comprador <small>(vira o contato principal dos negócios dele)</small></label>
  <label>Observação</label><textarea id="fObs" rows="2">${esc(c?.observacao || '')}</textarea>
  <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="fOk">Salvar</button></div>`);
  $('#fOk').onclick = async () => { const o = { nome: $('#fNome').value.trim(), empresa: $('#fEmp').value.trim() || null, cargo: $('#fCargo').value || null, telefone: $('#fTel').value.trim() || null, whatsapp: $('#fWpp').value.trim() || null, email: $('#fEmail').value.trim() || null, observacao: $('#fObs').value.trim() || null, ...($('#fComp').checked !== !!c?.comprador ? { comprador: $('#fComp').checked } : {}) }; // só manda o campo quando muda (funciona mesmo antes do SQL 024)
    if (!o.nome) return toast('Coloque o nome');
    if (o.observacao && /sem pessoa de contato/.test(o.observacao) && norm(o.nome) !== norm(o.empresa || '')) o.observacao = o.observacao.replace(/ ?· ?sem pessoa de contato/, '').trim() || null;
    const ja = acharContato(o, c?.id); if (ja) return toast(`Já existe o contato ${ja.nome} com esse nome, telefone ou e-mail.`);
    try { let salvo; if (c) { salvo = await db.atualizarContato(c.id, o); Object.assign(c, salvo); } else { salvo = await db.criarContato({ ...o, criado_por: S.eu.id }); S.contatos.push(salvo); }
      if (o.comprador && c) await virarPrincipal(salvo.id);
      if (c && (o.nome !== undefined || o.cargo !== undefined)) contatoParaBling(salvo.id);
      if (o.comprador === true && !c) { /* contato novo ainda não tem negócio */ }
      fecharModal(); toast('Contato salvo'); S.aba === 'contato' ? telaContato() : telaContatos(); } catch (e) { erro(/comprador/.test(e.message) ? new Error('Rode o 024_contato_comprador.sql no Supabase para marcar o comprador') : e); } };
}
async function telaContato() {
  const c = S.contatos.find(x => x.id === S.contatoId); if (!c) return irPara('contatos');
  let tars = [], secDe = []; try { [tars, secDe] = await Promise.all([db.tarefasDoContato(c.id), db.vinculosDoContato(c.id).catch(() => [])]); } catch (e) { }
  const negs = S.pdvs.filter(p => p.contato_id === c.id || secDe.includes(p.id)), w = linkWpp(c.whatsapp || c.telefone);
  $('#main').innerHTML = `<section class="view on"><div class="dash" style=""><div class="row"><button class="btn" id="cVoltar">← ${esc(rotuloVoltar('Contatos'))}</button></div>
  <div class="panel"><small style="color:var(--mute)">Contato</small><h2 style="font-family:var(--fh);margin:4px 0">${esc(c.nome)} ${c.comprador ? '<span class="badge comp" style="font-family:inherit;font-size:13px;vertical-align:middle">🛒 Comprador</span>' : ''}</h2><div style="color:var(--soft)">${esc([c.cargo, c.empresa].filter(Boolean).join(' · '))}</div>
   <div class="kv"><div><small>Telefone</small><b>${esc(c.telefone || '—')}</b></div><div><small>WhatsApp</small><b>${esc(c.whatsapp || '—')}</b></div><div style="grid-column:1/-1"><small>E-mail</small><b style="font-size:14px">${esc(c.email || '—')}</b></div></div>
   ${c.observacao ? `<p style="color:var(--soft)">${esc(c.observacao)}</p>` : ''}
   <div class="row">${w ? `<a class="btn car" style="text-decoration:none" target="_blank" rel="noopener" href="${w}">WhatsApp ↗</a>` : ''}<button class="btn" id="cEditar">Editar</button><button class="btn" id="cExcluir" style="color:var(--t-bad)">Excluir contato</button></div></div>
  <div class="panel"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Tarefas</h3><button class="btn pri" id="cNovaTar" style="padding:5px 10px">+ Nova</button></div><div style="margin-top:8px">${listaTarefas(tars, 'Nenhuma tarefa com este contato.')}</div></div>
  <div class="panel"><h3>Negócios deste contato</h3>${negs.map(p => `<div class="stop" data-id="${p.id}" style="cursor:pointer"><div class="info"><b>${esc(p.nome)}</b>${p.contato_id === c.id ? '' : ' <span class="badge">secundário</span>'}<br><small style="color:var(--mute)">${esc(p.canal || '')} · ${esc(p.cidade || '')}</small></div><span class="badge st" style="background:${etapa(p.etapa).c}">${etapa(p.etapa).n}</span></div>`).join('') || '<p class="empty">Nenhum negócio vinculado.</p>'}</div></div></section>`;
  $('#cVoltar').onclick = () => voltar('contatos'); $('#cEditar').onclick = () => formContato(c);
  $('#cExcluir').onclick = () => { modal(`<h3>Excluir ${esc(c.nome)}?</h3><p style="color:var(--soft)">Apaga só o contato.${negs.length ? ` ${negs.length === 1 ? 'O negócio vinculado continua' : `Os ${negs.length} negócios vinculados continuam`} cadastrado${negs.length > 1 ? 's' : ''}, sem contato.` : ''}${tars.length ? ' As tarefas dele ficam sem contato.' : ''} Não dá para desfazer.</p><div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="cxOk" style="background:#7A2414;border-color:var(--t-bad)">Excluir</button></div>`);
    $('#cxOk').onclick = async () => { try { await db.excluirContato(c.id); fecharModal(); S.contatos = S.contatos.filter(x => x.id !== c.id); S.pdvs.forEach(x => { if (x.contato_id === c.id) x.contato_id = null; }); toast('Contato excluído'); irPara('contatos'); } catch (e) { fecharModal(); erro(e); } }; };
  $('#cNovaTar').onclick = () => modalTarefa({ data: hojeISO(), contato_id: c.id }, telaContato);
  document.querySelectorAll('[data-tid]').forEach(el => el.onclick = () => modalTarefa(tars.find(t => t.id === el.dataset.tid), telaContato));
  document.querySelectorAll('.stop[data-id]').forEach(d => d.onclick = () => abrirPerfil(d.dataset.id));
}

/* =================== uploads (CSV) =================== */
function lerCSV(txt) {
  txt = txt.replace(/^﻿/, '');
  const primeira = txt.split(/\r?\n/)[0] || '';
  const sep = (primeira.match(/;/g) || []).length >= (primeira.match(/,/g) || []).length ? ';' : ',';
  const linhas = []; let campo = '', linha = [], aspas = false;
  for (let i = 0; i < txt.length; i++) { const ch = txt[i];
    if (aspas) { if (ch === '"') { if (txt[i + 1] === '"') { campo += '"'; i++; } else aspas = false; } else campo += ch; }
    else if (ch === '"') aspas = true; else if (ch === sep) { linha.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && txt[i + 1] === '\n') i++; linha.push(campo); campo = ''; if (linha.some(x => x.trim())) linhas.push(linha); linha = []; }
    else campo += ch; }
  linha.push(campo); if (linha.some(x => x.trim())) linhas.push(linha);
  const cab = (linhas.shift() || []).map(h => norm(h).replace(/ /g, '_'));
  return linhas.map(l => Object.fromEntries(cab.map((h, i) => [h, (l[i] || '').trim()])));
}
// "RUA JOAO WOBETO, 350 - MATO GRANDE - Canoas/RS - 92320-160"
function partesEndereco(s) {
  const p = String(s).split(/\s+-\s+/).map(x => x.trim()).filter(Boolean);
  const cep = (s.match(/\d{5}-?\d{3}/) || [''])[0];
  const cidUf = p.find(x => /\/\s*[A-Z]{2}$/i.test(x)) || '';
  const [cidade, uf] = cidUf ? cidUf.split('/').map(x => x.trim()) : ['', ''];
  const ruaNum = p[0] || ''; const m = ruaNum.match(/^(.*?),\s*(\d+[A-Za-z]?)/);
  const bairro = p.find((x, i) => i > 0 && x !== cidUf && !/^\d{5}-?\d{3}$/.test(x)) || '';
  return { rua: m ? m[1] : ruaNum, numero: m ? m[2] : '', bairro, cidade, uf: uf || 'RS', cep };
}
const esperar = ms => new Promise(r => setTimeout(r, ms));
async function nominatim(params) {
  const u = 'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&countrycodes=br&accept-language=pt-BR&' + new URLSearchParams(params);
  let r; try { r = await fetch(u); } catch { throw new Error('LIMITE'); }
  if (r.status === 429 || r.status === 403 || r.status >= 500) throw new Error('LIMITE');
  return (await r.json())[0];
}
// expande abreviações comuns de endereço e tira complementos (loja, fundos…)
function limparRua(s) {
  return String(s || '').replace(/^(R|Rua)\.?\s+/i, 'Rua ').replace(/^(Av|Avda|Avenida)\.?\s+/i, 'Avenida ').replace(/^(Tv|Trav)\.?\s+/i, 'Travessa ').replace(/^(Al)\.?\s+/i, 'Alameda ').replace(/^(Est)\.?\s+/i, 'Estrada ')
    .replace(/\bDr\.?\s/gi, 'Doutor ').replace(/\bCel\.?\s/gi, 'Coronel ').replace(/\bDes\.?\s/gi, 'Desembargador ').replace(/\bPres\.?\s/gi, 'Presidente ').replace(/\bGal\.?\s/gi, 'General ').replace(/\bSto\.?\s/gi, 'Santo ').replace(/\bN\.?\s?Sra\.?\s/gi, 'Nossa Senhora ')
    .replace(/,\s*(\d{1,3})\.(\d{3})\b/, ', $1$2').replace(/,\s*(\d+)[^,]*$/, ', $1').trim();
}
// devolve { lat, lng, precisao: 'exata' | 'rua' | 'cidade', ... } ou null
async function geocodificar(endereco) {
  const e = partesEndereco(endereco); e.rua = limparRua(e.rua + (e.numero ? ', ' + e.numero : '')).replace(/,\s*\d+$/, '');
  const tentativas = [
    e.numero ? { street: `${e.numero} ${e.rua}`, city: e.cidade, state: e.uf, ...(e.cep ? { postalcode: e.cep } : {}) } : null,
    e.numero ? { street: `${e.numero} ${e.rua}`, city: e.cidade, state: e.uf } : null,
    { q: [e.rua + (e.numero ? ', ' + e.numero : ''), e.bairro, e.cidade, e.uf].filter(Boolean).join(', ') },
    { street: e.rua, city: e.cidade, state: e.uf },
  ].filter(Boolean);
  for (const t of tentativas) {
    let r; try { r = await nominatim(t); } catch (er) { await esperar(30000); try { r = await nominatim(t); } catch { throw new Error('LIMITE'); } } await esperar(1500);
    if (!r) continue;
    const a = r.address || {};
    const precisao = (a.house_number && e.numero && soDig(a.house_number) === soDig(e.numero)) || ['house', 'building'].includes(r.type) || r.category === 'building' ? 'exata' : (a.road ? 'rua' : 'cidade');
    return { lat: +r.lat, lng: +r.lon, precisao, cidade: a.city || a.town || a.village || a.municipality || e.cidade, bairro: a.suburb || a.neighbourhood || e.bairro, rua: [a.road || e.rua, a.house_number || e.numero].filter(Boolean).join(', ') };
  }
  return null;
}
const MODELOS = {
  contatos: { titulo: 'Contatos', desc: 'Pessoas: dono, gerente, funcionário. Não entram contatos repetidos (mesmo nome, telefone ou e-mail).', cols: ['nome', 'empresa', 'cargo', 'telefone', 'whatsapp', 'email', 'observacao'], ex: ['Maria Souza', 'Padaria Pão Quente', 'Dono', '(51) 99999-0000', '(51) 99999-0000', 'maria@email.com', 'Prefere visita de manhã'] },
  negocios: { titulo: 'Negócios', desc: 'Clientes e negócios já em andamento, em qualquer etapa do funil. "nome" é o nome fantasia. A localização é buscada pelo endereço.', cols: ['nome', 'razao_social', 'cnpj', 'canal', 'etapa', 'localizacao', 'contato_nome', 'contato_cargo', 'contato_telefone', 'classe', 'potencial', 'expositor', 'condicao', 'observacao'], ex: ['Mercado Bom Dia', 'Mercado Bom Dia Ltda', '00.000.000/0001-00', 'Minimercado', 'Ativo', 'RUA JOAO WOBETO, 350 - MATO GRANDE - Canoas/RS - 92320-160', 'João', 'Dono', '(51) 98888-0000', 'A', '5', '3 andares', 'À vista · Pix', ''] },
  prospectos: { titulo: 'Prospectos', desc: 'Lista de alvos. "nome" é o nome fantasia. Cada endereço é localizado; os encontrados no número exato entram como Mapeado, os aproximados ficam para você confirmar. Canal fora da lista entra com o texto que você escrever.', cols: ['nome', 'razao_social', 'cnpj', 'canal', 'localizacao', 'contato_nome', 'contato_cargo', 'contato_telefone', 'potencial', 'observacao'], ex: ['Padaria Exemplo', '', '', 'Padaria', 'RUA JOAO WOBETO, 350 - MATO GRANDE - Canoas/RS - 92320-160', '', '', '', '3', ''] } };
function baixarModelo(k) {
  const m = MODELOS[k], q = v => /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  const csv = '﻿' + m.cols.join(';') + '\n' + m.ex.map(q).join(';') + '\n';
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = `modelo_${k}.csv`; document.body.appendChild(a); a.click(); a.remove();
}

/* ---- importação direta do Google Maps (arquivo do Outscraper) ---- */
// nomes de categoria do Google em português e em inglês (o Outscraper pode devolver nos dois)
const GMAPS_CANAL = [[/padaria|panificadora|bakery/, 'Padaria'], [/confeitaria|doceria|loja de doces|bolo|confection|dessert|pastry shop|chocolate/, 'Confeitaria'], [/cafeteria|cafe|coffee/, 'Cafeteria'],
  [/auto ?atendimento|autosservico|self service|mercado autonomo|minimercado autonomo|honest market/, 'Minimercado de autoatendimento'],
  [/minimercado|mercearia|supermercado|mercado|armazem|emporio|atacad|grocery|mini ?market|supermarket|general store|health food|imported food|produtos naturais|importados/, 'Minimercado'], [/hortifruti|fruteira|quitanda|sacolao|produce/, 'Fruteira'],
  [/conveniencia|posto de (gasolina|combustivel)|convenience|gas station/, 'Conveniência'], [/cantina|canteen|praca de alimentacao|food court/, 'Cantina'],
  [/escola|colegio|faculdade|universidade|curso|cursinho|ensino|educa|university|language school|test preparation|student housing|moradia estudantil/, 'Escola / faculdade'],
  [/lanchonete|lancheria|hamburgueria|pastelaria|pastel|cachorro|lanche|acai|sorvet|sucos|snack|hot dog|hamburger|ice cream|juice/, 'Lancheria'],
  [/restaurante|buffet|pizzaria|churrascaria|comida|restaurant|pizza/, 'Restaurante'], [/bar\b|choperia|cervejaria|pub|boteco|brewpub|sinuca|pool hall/, 'Bar'],
  [/academia|crossfit|pilates|fitness|ginastica|danca|clube/, 'Academia / clube'], [/farmacia|drogaria|pharmacy|drug ?store/, 'Farmácia'],
  [/barbearia|salao|cabeleireir|estetica|manicure|barber|beauty salon/, 'Barbearia / salão'], [/lava|oficina|borracharia|auto ?center|mecanic/, 'Serviços automotivos'],
  [/pet/, 'Pet shop'], [/hospital|clinica|laboratorio/, 'Saúde'], [/hotel|hostel|pousada/, 'Hotel'], [/distribuidora de bebidas|bebidas|adega|tabacaria|beverage|tobacco/, 'Bebidas / tabacaria'],
  [/banca|loterica|papelaria|copiadora|grafica rapida|livraria|newsstand|stationery|copy shop|book ?store/, 'Banca / lotérica / papelaria'], [/presentes|gift/, 'Loja de presentes']];
function canalGoogle(cat) { const n = norm(cat); const m = GMAPS_CANAL.find(([re]) => re.test(n)); return m ? m[1] : (cat || 'Outro'); }
const campo = (l, ...ks) => { for (const k of ks) if (l[k]) return l[k]; return ''; };
let gmaps = null;
function prepararGoogle(linhas, el) {
  const vistos = new Set(); let fechados = 0, fora = 0, repetidos = 0, jaTem = 0, semCoord = 0; const ok = [];
  for (const l of linhas) {
    const lat = parseFloat(String(campo(l, 'latitude', 'lat')).replace(',', '.')), lng = parseFloat(String(campo(l, 'longitude', 'lng', 'lon')).replace(',', '.')), nome = campo(l, 'name', 'nome', 'title');
    if (!nome || !isFinite(lat) || !isFinite(lng)) { semCoord++; continue; }
    if (/closed/i.test(campo(l, 'business_status'))) { fechados++; continue; }
    const cid = campo(l, 'city', 'cidade') || 'Porto Alegre';
    const id = campo(l, 'google_id', 'place_id', 'cid') || norm(nome) + lat.toFixed(4) + lng.toFixed(4); if (vistos.has(id)) { repetidos++; continue; } vistos.add(id);
    if (S.pdvs.some(p => p.lat && norm(p.nome) === norm(nome) && distM(p, { lat, lng }) < 150)) { jaTem++; continue; }
    const cat = campo(l, 'category', 'type', 'categoria') || (campo(l, 'subtypes').split(',')[0] || '').trim();
    ok.push({ l, nome, lat, lng, cat, cid, canal: canalGoogle(cat + ' ' + campo(l, 'subtypes')) });
  }
  const porCanal = {}; ok.forEach(x => { (porCanal[x.canal] = porCanal[x.canal] || { n: 0, cats: {} }).n++; porCanal[x.canal].cats[x.cat] = (porCanal[x.canal].cats[x.cat] || 0) + 1; });
  gmaps = { ok, porCanal };
  el.innerHTML = `<p style="margin:6px 0"><b>${ok.length} pontos novos</b> no arquivo · ${repetidos} repetidos no arquivo · ${jaTem} já estão no sistema · ${fechados} fechados${(() => { const cs = [...new Set(ok.map(x => x.cid))]; return cs.length > 1 || (cs[0] && cs[0] !== 'Porto Alegre') ? ' · cidades: ' + esc(cs.join(', ')) : ''; })()}${semCoord ? ` · ${semCoord} sem coordenada` : ''}</p>
   <p style="color:var(--soft);margin:4px 0 8px">Desmarque o que não quer importar. O canal é sugerido a partir da categoria do Google.</p>
   <table><tr><th></th><th>Canal</th><th>Categorias do Google</th><th style="text-align:right">Pontos</th></tr>${Object.entries(porCanal).sort((a, b) => b[1].n - a[1].n).map(([c, v]) => `<tr><td><input type="checkbox" data-gc="${esc(c)}" checked style="width:auto"></td><td><b>${esc(c)}</b></td><td><small>${Object.entries(v.cats).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${esc(k || '—')} (${n})`).join(' · ')}</small></td><td style="text-align:right">${v.n}</td></tr>`).join('')}</table>
   <div class="row" style="margin-top:10px;justify-content:flex-end"><button class="btn pri" id="gImp">Importar selecionados</button></div><div id="gRes"></div>`;
  const atual = () => { const sel = new Set([...el.querySelectorAll('[data-gc]:checked')].map(c => c.dataset.gc)); return ok.filter(x => sel.has(x.canal)); };
  el.querySelectorAll('[data-gc]').forEach(c => c.onchange = () => { $('#gImp').textContent = `Importar ${atual().length} selecionados`; });
  $('#gImp').textContent = `Importar ${ok.length} selecionados`;
  $('#gImp').onclick = async () => {
    const lista = atual(); if (!lista.length) return toast('Nada selecionado'); $('#gImp').disabled = true;
    try {
      const regs = []; for (const x of lista) regs.push(await garantirRegiao(x.lng, x.lat, x.cid));
      const linhasDb = lista.map((x, i) => { const l = x.l, tel = campo(l, 'phone', 'telefone'), nota = campo(l, 'rating'), av = campo(l, 'reviews'), site = campo(l, 'site', 'website');
        return { nome: x.nome, canal: x.canal, endereco: campo(l, 'street', 'endereco') || (campo(l, 'full_address', 'address').split(' - ')[0]) || null, bairro: campo(l, 'borough', 'bairro', 'neighborhood') || null, cidade: x.cid, lat: x.lat, lng: x.lng, geo_precisao: 'exata', potencial: 3,
          link_maps: (() => { const ll = campo(l, 'location_link', 'link', 'url'), gid = campo(l, 'google_id'); return /^https?:\/\//.test(ll) ? ll : /^0x[0-9a-f]+:0x[0-9a-f]+$/i.test(gid) ? `https://www.google.com/maps/place/data=!4m2!3m1!1s${gid}` : null; })(),
          observacao: ['Google: ' + (x.cat || '—'), tel ? 'Tel ' + tel : null, nota ? `★ ${nota}${av ? ' (' + av + ')' : ''}` : null, site || null].filter(Boolean).join(' · '), etapa: 'mapeado', origem: 'google_maps', regiao: regs[i], criado_por: S.eu.id }; });
      $('#gRes').innerHTML = '<small>Gravando…</small>';
      await db.criarPdvs(linhasDb); await recarregar();
      $('#gRes').innerHTML = `<p><b>${linhasDb.length} prospects importados como Mapeado.</b> Já aparecem no mapa e nos blocos do modo prospecção.</p>`; toast(`${linhasDb.length} prospects importados`);
    } catch (e) { erro(e); $('#gImp').disabled = false; }
  };
}
// busca usada no Outscraper para achar um negócio já cadastrado: nome + endereço + bairro + cidade
function buscaGoogle(p) {
  if (!p.endereco && !p.cidade) return null;
  const cep = ((p.observacao || '').match(/\d{5}-?\d{3}/) || [null])[0];
  return [p.nome, p.endereco ? limparRua(p.endereco) : null, p.bairro, (p.cidade || '') + ' RS', cep].filter(Boolean).join(', ').replace(/\s+/g, ' ').trim();
}
async function localizarPeloOutscraper(linhas, el) {
  const porBusca = new Map(S.pdvs.filter(x => !x.lat).map(p => [norm(buscaGoogle(p) || ''), p]));
  let ok = 0; const longe = [], semPar = [], usados = new Set();
  for (const l of linhas) {
    const lat = parseFloat(String(l.latitude).replace(',', '.')), lng = parseFloat(String(l.longitude).replace(',', '.'));
    const p = porBusca.get(norm(l.query || l.original_query || '')) || S.pdvs.find(x => !x.lat && !usados.has(x.id) && norm(x.nome) === norm(l.name || ''));
    if (!p) { semPar.push(l.query || l.name || '—'); continue; }
    if (usados.has(p.id) || !isFinite(lat) || !isFinite(lng)) continue; usados.add(p.id);
    const nomeG = l.name || '', tel = l.phone || '';
    const patch = { lat, lng, geo_precisao: 'exata', regiao: p.regiao || await garantirRegiao(lng, lat, p.cidade || l.city), ...(p.telefone || !tel ? {} : { telefone: tel }), ...(l.location_link ? { link_maps: l.location_link } : {}), ...(!p.endereco && l.street ? { endereco: l.street, cidade: p.cidade || l.city || null } : {}), ...(l.place_id ? { place_id: l.place_id } : {}) };
    try { await db.atualizarPdv(p.id, patch); ok++; const ng = norm(nomeG).replace(/[^a-z0-9 ]/g, ''), np = norm(p.nome + ' ' + (p.razao_social || '')).replace(/[^a-z0-9 ]/g, ''); if (ng && !np.includes(ng) && !ng.includes(norm(p.nome).replace(/[^a-z0-9 ]/g, '')) && !ng.split(' ').some(w => w.length >= 3 && np.includes(w))) longe.push([p, nomeG]); } catch (e) { semPar.push(p.nome + ': ' + e.message); }
  }
  await recarregar();
  const falta = S.pdvs.filter(x => !x.lat);
  el.innerHTML = `<p><b>${ok} negócios localizados pelo Google.</b>${falta.length ? ` Ainda faltam ${falta.length}.` : ' Todos no mapa!'}</p>
   ${longe.length ? `<div class="panel"><h3>Confira (o Google achou um nome diferente)</h3><table><tr><th>Negócio</th><th>Google achou</th><th></th></tr>${longe.map(([p, g]) => `<tr><td>${esc(p.nome)}</td><td>${esc(g)}</td><td><button class="mini" data-gper="${p.id}">abrir</button></td></tr>`).join('')}</table></div>` : ''}
   ${falta.length ? `<div class="panel"><h3>Sem localização</h3><table>${falta.map(p => `<tr><td>${esc(p.nome)}</td><td>${esc([p.endereco, p.bairro, p.cidade].filter(Boolean).join(' · ') || 'sem endereço')}</td><td><button class="mini" data-gper="${p.id}">abrir</button></td></tr>`).join('')}</table></div>` : ''}`;
  el.querySelectorAll('[data-gper]').forEach(b => b.onclick = () => abrirPerfil(b.dataset.gper));
}
async function localizarSemCoord(el, bt) {
  bt.disabled = true; const sem = S.pdvs.filter(x => !x.lat); let ok = 0, parou = false; const aprox = [], falha = [];
  for (let i = 0; i < sem.length; i++) { const p = sem[i];
    el.innerHTML = `<div class="prog" style="height:12px"><i style="width:${i / sem.length * 100}%;background:var(--car)"></i></div><small>${i} de ${sem.length} · ${ok} localizados · ${p.nome}</small>`;
    if (!p.endereco || !p.cidade) { falha.push([p, 'sem endereço']); continue; }
    const cep = ((p.observacao || '').match(/\d{5}-?\d{3}/) || [''])[0];
    try { const g = await geocodificar(`${p.endereco}${p.bairro ? ' - ' + p.bairro : ''} - ${p.cidade}/RS${cep ? ' - ' + cep : ''}`);
      if (!g || g.precisao === 'cidade') { falha.push([p, 'endereço não encontrado']); continue; }
      await db.atualizarPdv(p.id, { lat: g.lat, lng: g.lng, geo_precisao: g.precisao, regiao: p.regiao || await garantirRegiao(g.lng, g.lat, p.cidade) }); ok++; if (g.precisao !== 'exata') aprox.push(p);
    } catch (e) { if (e.message === 'LIMITE') { parou = true; break; } falha.push([p, e.message]); } }
  await recarregar(); bt.disabled = false;
  if (parou) { el.innerHTML = `<p><b>${ok} localizados.</b> O serviço de mapas gratuito pediu uma pausa. Espere uns 10 minutos e clique de novo: ele continua só com os que faltam.</p>`; return; }
  el.innerHTML = `<p><b>${ok} localizados</b>${aprox.length ? ` · ${aprox.length} só pela rua (confira o pino)` : ''}${falha.length ? ` · <b style="color:var(--t-bad)">${falha.length} sem localização</b>` : ''}</p>
   ${aprox.length || falha.length ? `<table><tr><th>Negócio</th><th>Endereço</th><th>Situação</th><th></th></tr>${[...aprox.map(p => [p, 'aproximado pela rua']), ...falha].map(([p, m]) => `<tr><td>${esc(p.nome)}</td><td>${esc([p.endereco, p.bairro, p.cidade].filter(Boolean).join(' · ') || '—')}</td><td>${esc(m)}</td><td><button class="mini" data-gper="${p.id}">abrir</button></td></tr>`).join('')}</table>` : ''}`;
  el.querySelectorAll('[data-gper]').forEach(b => b.onclick = () => abrirPerfil(b.dataset.gper));
}
const etapaDe = t => { const n = norm(t); return (ETAPAS.find(e => norm(e.n) === n || e.k === n.replace(/ /g, '')) || ETAPAS.find(e => n && norm(e.n).startsWith(n)) || {}).k; };
const expoDe = t => { const n = norm(t); return (S.base.expositores.find(e => norm(e.nome) === n || String(e.capacidade) === soDig(t)) || {}).id || null; };
const canalDe = t => CANAIS.find(c => norm(c) === norm(t)) || (t ? t.trim() : null);
const cargoDe = t => CARGOS.find(c => norm(c) === norm(t)) || (t ? t.trim() : null);
let pendentes = [];
function telaUploads() {
  $('#main').innerHTML = `<section class="view on"><div class="dash" style="">
  <div class="panel"><h3>Como funciona</h3><p style="color:var(--soft);margin:0">Baixe o modelo, preencha no Excel ou Google Planilhas e salve como <b>CSV</b>. Pode ser separado por ponto e vírgula (padrão do Excel no Brasil) ou por vírgula. A coluna <b>localizacao</b> segue o padrão <i>RUA JOAO WOBETO, 350 - MATO GRANDE - Canoas/RS - 92320-160</i>. A busca de endereço faz cerca de 1 por segundo, então 100 linhas levam uns 2 a 4 minutos.</p></div>
  ${(() => { const sem = S.pdvs.filter(x => !x.lat); return sem.length ? `<div class="panel"><div class="row" style="justify-content:space-between;flex-wrap:wrap"><h3 style="margin:0">Negócios sem localização no mapa (${sem.length})</h3></div>
   <p style="color:var(--soft)"><b>Pelo Outscraper (recomendado):</b> 1) baixe a lista de buscas; 2) cole no Outscraper (Google Maps Scraper) com <b>limite de 1 resultado por busca</b> e exporte em CSV; 3) suba o CSV aqui. Cada linha volta para o negócio certo com a posição exata do Google.</p>
   <div class="row" style="flex-wrap:wrap"><button class="btn" id="gBaixa">1. Baixar lista de buscas</button><input type="file" accept=".csv,text/csv" id="gLocArq"><button class="btn pri" id="gLocSobe">3. Subir resultado</button></div>
   <p style="color:var(--mute);font-size:12px;margin-top:10px">Ou, sem Outscraper: <button class="mini" id="gLoc">localizar pelo mapa gratuito</button> (mais lento e menos preciso).</p><div id="gLocRes"></div></div>` : ''; })()}
  <div class="panel"><h3 style="margin:0">Google Maps (arquivo do Outscraper)</h3><p style="color:var(--soft)">Suba o CSV exportado do Outscraper como veio, sem editar. Os pontos já têm coordenada, então entram na hora como <b>Mapeado</b>. Repetidos, fechados, fora de Porto Alegre e os que já estão no sistema ficam de fora.</p>
   <div class="row" style="flex-wrap:wrap"><input type="file" accept=".csv,text/csv" id="gArq"><button class="btn pri" id="gLer">Ler arquivo</button></div><div id="gOut" style="margin-top:10px"></div></div>
  ${Object.entries(MODELOS).map(([k, m]) => `<div class="panel"><div class="row" style="justify-content:space-between;flex-wrap:wrap"><h3 style="margin:0">${m.titulo}</h3><button class="btn" data-mod="${k}">Baixar modelo</button></div>
   <p style="color:var(--soft)">${m.desc}</p><p style="font-size:12px;color:var(--mute)">Colunas: ${m.cols.join(' · ')}</p>
   <div class="row" style="flex-wrap:wrap"><input type="file" accept=".csv,text/csv" data-arq="${k}"><button class="btn pri" data-imp="${k}">Importar</button></div><div id="res-${k}" style="margin-top:10px"></div></div>`).join('')}</div></section>`;
  document.querySelectorAll('[data-mod]').forEach(b => b.onclick = () => baixarModelo(b.dataset.mod));
  if ($('#gLoc')) $('#gLoc').onclick = () => localizarSemCoord($('#gLocRes'), $('#gLoc'));
  if ($('#gBaixa')) $('#gBaixa').onclick = () => { const l = S.pdvs.filter(x => !x.lat).map(buscaGoogle).filter(Boolean);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([l.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' })); a.download = 'buscas_localizacao_clientes.txt'; document.body.appendChild(a); a.click(); a.remove();
    toast(`${l.length} buscas na lista${S.pdvs.filter(x => !x.lat).length - l.length ? ` · ${S.pdvs.filter(x => !x.lat).length - l.length} sem endereço nem cidade ficaram de fora` : ''}`); };
  if ($('#gLocSobe')) $('#gLocSobe').onclick = async () => { const f = $('#gLocArq').files[0]; if (!f) return toast('Escolha o CSV do Outscraper'); const linhas = lerCSV(await f.text());
    if (!linhas.length || !('latitude' in linhas[0])) return toast('Não achei a coluna latitude. Exporte em CSV pelo Outscraper.'); await localizarPeloOutscraper(linhas, $('#gLocRes')); };
  $('#gLer').onclick = async () => { const f = $('#gArq').files[0]; if (!f) return toast('Escolha o arquivo CSV do Outscraper'); const linhas = lerCSV(await f.text()); if (!linhas.length) return toast('Arquivo vazio');
    if (!('latitude' in linhas[0] || 'lat' in linhas[0])) return toast('Não achei a coluna latitude. Exporte em CSV pelo Outscraper.'); prepararGoogle(linhas, $('#gOut')); };
  document.querySelectorAll('[data-imp]').forEach(b => b.onclick = async () => {
    const k = b.dataset.imp, f = document.querySelector(`[data-arq="${k}"]`).files[0];
    if (!f) return toast('Escolha o arquivo CSV');
    const linhas = lerCSV(await f.text()); if (!linhas.length) return toast('O arquivo está vazio ou sem cabeçalho');
    if (!('nome' in linhas[0]) && k !== 'contatos') return toast('Falta a coluna "nome". Use o modelo.');
    b.disabled = true; try { await importar(k, linhas, $('#res-' + k)); } catch (e) { erro(e); } b.disabled = false;
  });
}
async function importar(k, linhas, el) {
  let feitos = 0, ignorados = 0; const falhas = []; pendentes = [];
  const prog = i => el.innerHTML = `<div class="prog" style="height:12px"><i style="width:${i / linhas.length * 100}%;background:var(--car)"></i></div><small>${i} de ${linhas.length} · ${feitos} importados · ${ignorados} já existiam · ${falhas.length + pendentes.length} para revisar</small>`;
  for (let i = 0; i < linhas.length; i++) { prog(i); const l = linhas[i];
    try {
      if (k === 'contatos') {
        if (!l.nome) { falhas.push({ l, motivo: 'sem nome' }); continue; }
        if (acharContato(l)) { ignorados++; continue; }
        await obterContato({ ...l, cargo: cargoDe(l.cargo) }); feitos++; continue;
      }
      if (!l.nome) { falhas.push({ l, motivo: 'sem nome' }); continue; }
      if (S.pdvs.some(p => norm(p.nome) === norm(l.nome))) { ignorados++; continue; }
      if (!l.localizacao) { falhas.push({ l, motivo: 'sem localização' }); continue; }
      const g = await geocodificar(l.localizacao);
      if (!g) { falhas.push({ l, motivo: 'endereço não encontrado' }); continue; }
      const base = { nome: l.nome, razao_social: l.razao_social || null, cnpj: soDig(l.cnpj) || null, canal: canalDe(l.canal), endereco: g.rua || null, bairro: g.bairro || null, cidade: g.cidade || null, lat: g.lat, lng: g.lng, geo_precisao: g.precisao, potencial: +l.potencial || 3, observacao: l.observacao || null, criado_por: S.eu.id };
      if (k === 'prospectos' && g.precisao !== 'exata') { pendentes.push({ l, g, base }); continue; }
      await gravarImportado(k, l, g, base); feitos++;
    } catch (e) { falhas.push({ l, motivo: e.message }); }
  }
  prog(linhas.length);
  el.innerHTML += `<div style="margin-top:10px"><b>${feitos} importados</b> · ${ignorados} já existiam${falhas.length ? ` · <b style="color:var(--t-bad)">${falhas.length} com problema</b>` : ''}${pendentes.length ? ` · <b style="color:var(--car-d)">${pendentes.length} com localização aproximada</b>` : ''}</div>
   ${pendentes.length ? `<div class="panel" style="margin-top:10px"><h3>Confirme a localização</h3><p style="color:var(--soft);margin-top:0">O endereço foi achado só no nível da rua ou da cidade. Aceite a posição aproximada (dá para ajustar depois no perfil, em "Ajustar localização") ou deixe de fora.</p><table><tr><th>Nome</th><th>Endereço informado</th><th>Encontrado</th><th></th></tr>${pendentes.map((x, i) => `<tr id="pend-${i}"><td>${esc(x.l.nome)}</td><td>${esc(x.l.localizacao)}</td><td>${esc(x.g.rua || '')}, ${esc(x.g.cidade || '')} <small>(${x.g.precisao})</small></td><td><button class="btn" data-acc="${i}">Aceitar</button></td></tr>`).join('')}</table><div class="row" style="margin-top:8px;justify-content:flex-end"><button class="btn car" id="accTodos">Aceitar todos</button></div></div>` : ''}
   ${falhas.length ? `<div class="panel" style="margin-top:10px"><h3>Não importados</h3><table><tr><th>Nome</th><th>Localização</th><th>Motivo</th></tr>${falhas.map(f => `<tr><td>${esc(f.l.nome || '—')}</td><td>${esc(f.l.localizacao || '')}</td><td>${esc(f.motivo)}</td></tr>`).join('')}</table></div>` : ''}`;
  const aceitar = async i => { const x = pendentes[i]; if (!x) return; pendentes[i] = null; try { await gravarImportado(k, x.l, x.g, x.base); const tr = document.getElementById('pend-' + i); if (tr) tr.style.opacity = .4; } catch (e) { erro(e); } };
  el.querySelectorAll('[data-acc]').forEach(b => b.onclick = async () => { b.disabled = true; await aceitar(+b.dataset.acc); toast('Prospecto adicionado'); });
  if ($('#accTodos')) $('#accTodos').onclick = async () => { for (let i = 0; i < pendentes.length; i++) await aceitar(i); toast('Prospectos adicionados como Mapeado'); };
  await recarregar();
}
async function gravarImportado(k, l, g, base) {
  const contato_id = (l.contato_nome || l.contato_telefone) ? await obterContato({ nome: l.contato_nome, cargo: cargoDe(l.contato_cargo), telefone: l.contato_telefone, whatsapp: l.contato_telefone, empresa: l.nome }) : null;
  const extra = k === 'negocios' ? { etapa: etapaDe(l.etapa) || 'mapeado', classe: ['A', 'B', 'C', 'D'].includes((l.classe || '').toUpperCase()) ? l.classe.toUpperCase() : null, expositor_id: expoDe(l.expositor), condicao: l.condicao || null, origem: 'importacao' } : { etapa: 'mapeado', origem: 'importacao' };
  const n = await db.criarPdv({ ...base, ...extra, contato_id, regiao: await garantirRegiao(g.lng, g.lat, g.cidade) });
  S.pdvs.push({ ...n }); return n;
}

/* =================== modo prospecção do mapa =================== */
const PROSP_ETAPAS = ['mapeado', 'visitado', 'negociacao'];
const RESULTADOS = {
  fechou: { n: 'Fechou', ic: '✓', c: '#2F7D4E' }, pensar: { n: 'Vai pensar', ic: '…', c: '#D08A3C' },
  nao_estava: { n: 'Não estava', ic: '⌂', c: '#3F6FA8' }, fornecedor: { n: 'Já tem fornecedor', ic: '⇄', c: '#6B4FA0' },
  sem_interesse: { n: 'Sem interesse', ic: '✕', c: '#8C7E74' } };
const PZ = { plano: [], dia: null, visHoje: {}, canal: '', ativos: false, editando: false, aberto: null, carregado: false };
const distM = (a, b) => { const R = 6371000, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lng - a.lng) * r;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const centro = l => ({ lat: l.reduce((s, p) => s + p.lat, 0) / l.length, lng: l.reduce((s, p) => s + p.lng, 0) / l.length });
const daqui = dias => isoDe(new Date(Date.now() + dias * DIA));
const pdvsPlano = () => PZ.plano.map(id => S.pdvs.find(p => p.id === id)).filter(p => p && p.lat);
// quem pode entrar no plano: prospects e negócios com tarefa até hoje
const candidatos = () => S.pdvs.filter(p => p.lat && (PROSP_ETAPAS.includes(p.etapa) || (p.acao_data && ymd(p.acao_data) <= PZ.dia && p.etapa !== 'perdido')));
function prioridade(p) { return (p.acao_data && ymd(p.acao_data) <= PZ.dia ? 100 : 0) + ({ negociacao: 30, visitado: 20, mapeado: 10 }[p.etapa] || 0) + (p.potencial || 0) * 3; }

// ordem da rota: vizinho mais próximo + melhoria 2-opt
function ordenarRota(lista, inicio) {
  if (lista.length < 2) return lista.slice();
  let rest = lista.slice(), atual = inicio || rest.reduce((a, b) => (b.lat > a.lat ? b : a)), ord = [];
  if (!inicio) { ord.push(atual); rest = rest.filter(p => p !== atual); }
  while (rest.length) { let m = rest[0]; for (const p of rest) if (distM(atual, p) < distM(atual, m)) m = p; ord.push(m); rest = rest.filter(p => p !== m); atual = m; }
  const tot = o => o.reduce((s, p, i) => s + (i ? distM(o[i - 1], p) : (inicio ? distM(inicio, p) : 0)), 0);
  for (let melhorou = true, voltas = 0; melhorou && voltas < 50; voltas++) { melhorou = false;
    for (let i = 0; i < ord.length - 1; i++) for (let k = i + 1; k < ord.length; k++) { const n = [...ord.slice(0, i), ...ord.slice(i, k + 1).reverse(), ...ord.slice(k + 1)]; if (tot(n) + 1 < tot(ord)) { ord = n; melhorou = true; } } }
  return ord;
}
// paradas de carro: pontos seguidos a até 300 m do primeiro do grupo, no máximo 6
function paradasDeCarro(ord) {
  const g = []; for (const p of ord) { const ult = g[g.length - 1]; if (ult && ult.length < 6 && distM(ult[0], p) <= 300) ult.push(p); else g.push([p]); }
  return g.map(l => ({ pts: l, c: centro(l) }));
}
// blocos: agrupa prospects por proximidade em grupos que cabem num turno
function blocos() {
  let rest = S.pdvs.filter(p => p.lat && PROSP_ETAPAS.includes(p.etapa) && (!PZ.canal || p.canal === PZ.canal)); const out = [];
  while (rest.length && out.length < 12) {
    let semente = rest[0], bn = -1; for (const p of rest) { const n = rest.filter(q => distM(p, q) < 1500).length; if (n > bn) { bn = n; semente = p; } }
    const grupo = rest.slice().sort((a, b) => distM(semente, a) - distM(semente, b)).filter(q => distM(semente, q) < 3000).slice(0, 18);
    rest = rest.filter(q => !grupo.includes(q));
    const cont = {}; grupo.forEach(p => { const b = p.bairro || p.cidade || regNome(p.regiao); cont[b] = (cont[b] || 0) + 1; });
    out.push({ pts: grupo, nome: Object.entries(cont).sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]).join(' e '), reg: semente.regiao });
  }
  return out.sort((a, b) => b.pts.length - a.pts.length);
}
async function carregarProsp() {
  PZ.dia = hojeISO();
  try { const [pl, vs] = await Promise.all([db.obterPlano(S.eu.id, PZ.dia), db.visitasDoDia(PZ.dia)]);
    PZ.plano = (pl?.paradas || []).filter(id => S.pdvs.some(p => p.id === id));
    PZ.visHoje = {}; vs.filter(v => v.tipo === 'prospeccao' || v.tipo === 'abertura').sort((a, b) => new Date(a.em) - new Date(b.em)).forEach(v => PZ.visHoje[v.pdv_id] = v.tipo === 'abertura' ? 'fechou' : (v.resultado || 'visitado'));
  } catch (e) { erro(e); }
  PZ.carregado = true; if (!PZ.plano.length) PZ.editando = true;
}
async function salvarPlanoAtual() { try { await db.salvarPlano(S.eu.id, PZ.dia, PZ.plano); } catch (e) { erro(e); } }
function pinoNum(cor, num, feito, alerta) {
  const w = 32, h = 42;
  return L.divIcon({ className: '', iconSize: [w, h], iconAnchor: [w / 2, h], tooltipAnchor: [0, -h * .8],
    html: `<div style="position:relative"><svg width="${w}" height="${h}" viewBox="0 0 30 40" style="filter:drop-shadow(0 2px 2px rgba(0,0,0,.35));opacity:${feito ? .75 : 1}"><path d="M15 1C7.3 1 1 7.2 1 14.9 1 25.3 15 39 15 39s14-13.7 14-24.1C29 7.2 22.7 1 15 1z" fill="${cor}" stroke="rgba(0,0,0,.25)"/><circle cx="15" cy="14.5" r="9" fill="var(--card)"/></svg>
    <b style="position:absolute;left:0;right:0;top:7px;text-align:center;font:700 12px 'DM Sans',sans-serif;color:${cor}">${feito || num}</b>${alerta ? '<i style="position:absolute;right:-3px;top:-3px;width:12px;height:12px;border-radius:50%;background:#B8402A;border:2px solid var(--card)"></i>' : ''}</div>` });
}

async function telaProspeccao() {
  if (!PZ.carregado || PZ.dia !== hojeISO()) await carregarProsp();
  const canais = [...new Set(S.pdvs.filter(p => PROSP_ETAPAS.includes(p.etapa)).map(p => p.canal).filter(Boolean))].sort();
  $('#main').innerHTML = `<section class="view on" style="display:flex;height:100%"><div id="mapa" class="modo-prosp"><div id="lmap"></div>
   <div class="maptools"><button class="btn" id="zSair">← Sair do modo prospecção</button><button class="btn ${PZ.editando ? 'car' : ''}" id="zEditar">${PZ.editando ? 'Montando o plano…' : 'Editar plano'}</button>
   <button class="btn" id="bLoc">📍</button>
   <select id="zCanal"><option value="">Todos os canais</option>${canais.map(c => `<option ${PZ.canal === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
   <label class="regchk"><input type="checkbox" id="zAtivos" ${PZ.ativos ? 'checked' : ''}> Clientes ativos</label></div>
   <div class="prosp-tag">MODO PROSPECÇÃO</div></div><aside id="side" class="open"></aside></section>`;
  if (mapa) { mapa.remove(); mapa = null; }
  mapa = L.map('lmap', { zoomControl: false }).setView([-29.98, -51.18], 12);
  L.control.zoom({ position: 'bottomright' }).addTo(mapa);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mapa);
  camada = L.layerGroup().addTo(mapa);
  $('#zSair').onclick = () => { S.prosp = false; telaMapa(); };
  $('#zEditar').onclick = () => { PZ.editando = !PZ.editando; PZ.aberto = null; telaProspeccao(); };
  $('#zCanal').onchange = e => { PZ.canal = e.target.value; desenharProsp(); painelProsp(); };
  $('#zAtivos').onchange = e => { PZ.ativos = e.target.checked; desenharProsp(); };
  $('#bLoc').onclick = () => alternarLocalizacao();
  if (S.rastreando) { mostrarEu(false); $('#bLoc').classList.add('pri'); }
  desenharProsp(true); painelProsp();
}
function desenharProsp(enquadrar) {
  camada.clearLayers();
  const h = PZ.dia, filtroC = p => !PZ.canal || p.canal === PZ.canal;
  if (PZ.ativos) S.pdvs.filter(p => p.lat && CART.includes(p.etapa)).forEach(p => L.circleMarker([p.lat, p.lng], { radius: 4, color: '#9A8F86', weight: 1, fillColor: '#BDB3A8', fillOpacity: .8 }).bindTooltip(esc(p.nome) + ' · cliente').addTo(camada));
  const pl = pdvsPlano();
  if (PZ.editando) {
    candidatos().filter(filtroC).filter(p => !PZ.plano.includes(p.id)).forEach(p => L.marker([p.lat, p.lng], { icon: pino(etapa(p.etapa).c, .75, true), opacity: .9 }).bindTooltip(esc(p.nome) + ' · toque para incluir').on('click', () => { PZ.plano.push(p.id); salvarPlanoAtual(); desenharProsp(); painelProsp(); }).addTo(camada));
  } else {
    paradasDeCarro(pl).forEach((g, i) => { if (g.pts.length > 1) L.circle([g.c.lat, g.c.lng], { radius: 300, color: '#18181B', weight: 1, dashArray: '4 6', fillOpacity: .03, interactive: false }).addTo(camada);
      L.marker([g.c.lat, g.c.lng], { icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: `<div class="pcarro">P${i + 1}</div>` }), zIndexOffset: -500 }).bindTooltip(`Parada de carro ${i + 1} · ${g.pts.length} visita${g.pts.length > 1 ? 's' : ''} a pé`).addTo(camada); });
  }
  pl.forEach((p, i) => { if (!filtroC(p)) return; const r = PZ.visHoje[p.id], res = RESULTADOS[r];
    const m = L.marker([p.lat, p.lng], { icon: pinoNum(res ? res.c : etapa(p.etapa).c, i + 1, res ? res.ic : (r ? '•' : null), p.acao_data && ymd(p.acao_data) <= h), zIndexOffset: PZ.aberto === p.id ? 1000 : 0 });
    m.bindTooltip(`${i + 1}. ${esc(p.nome)}`); m.on('click', () => { if (PZ.editando) { PZ.plano = PZ.plano.filter(x => x !== p.id); salvarPlanoAtual(); desenharProsp(); painelProsp(); } else { PZ.aberto = p.id; painelProsp(); desenharProsp(); } }); m.addTo(camada); });
  const pts = (pl.length ? pl : PZ.editando ? candidatos() : []).filter(filtroC);
  if (enquadrar && pts.length) mapa.fitBounds(L.latLngBounds(pts.map(p => [p.lat, p.lng])).pad(.15));
}
function painelProsp() {
  const s = $('#side'); if (!s) return;
  if (PZ.editando) return painelPlano(s);
  if (PZ.aberto) return painelParada(s);
  const pl = pdvsPlano(), feitos = pl.filter(p => PZ.visHoje[p.id]).length, grupos = paradasDeCarro(pl), M = metas();
  const fechou = pl.filter(p => PZ.visHoje[p.id] === 'fechou').length;
  const carro = grupos.length ? `https://www.google.com/maps/dir/?api=1${S.minhaPos ? `&origin=${S.minhaPos.lat},${S.minhaPos.lng}` : ''}&destination=${grupos[grupos.length - 1].c.lat.toFixed(5)},${grupos[grupos.length - 1].c.lng.toFixed(5)}&waypoints=${grupos.slice(0, -1).slice(0, 9).map(g => `${g.c.lat.toFixed(5)},${g.c.lng.toFixed(5)}`).join('%7C')}&travelmode=driving` : null;
  const ape = g => `https://www.google.com/maps/dir/?api=1&origin=${g.c.lat.toFixed(5)},${g.c.lng.toFixed(5)}&destination=${g.c.lat.toFixed(5)},${g.c.lng.toFixed(5)}&waypoints=${g.pts.map(p => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('%7C')}&travelmode=walking`;
  let n = 0;
  s.innerHTML = `<h2>Plano de hoje</h2>
  <div class="kv" style="margin:6px 0 10px"><div><small>Visitas feitas</small><b>${feitos} / ${pl.length}</b><small>meta ${M.visitas_dia}/dia</small></div><div><small>Fechamentos</small><b>${fechou} / ${M.vendas_dia}</b><small>meta do dia</small></div></div>
  ${barra(feitos, pl.length || 1)}
  <div class="actions" style="margin:12px 0"><button class="btn pri" id="zOtim">Otimizar rota ${S.minhaPos ? 'a partir de onde estou' : ''}</button>${carro ? `<a class="btn car" href="${carro}" target="_blank" rel="noopener">Rota de carro no Google Maps ↗</a>` : ''}</div>
  ${grupos.map((g, i) => `<div class="grupo"><div class="row" style="justify-content:space-between"><b>P${i + 1} · parada de carro</b>${g.pts.length > 1 ? `<a href="${ape(g)}" target="_blank" rel="noopener" style="font-size:12px">circuito a pé ↗</a>` : ''}</div>
   ${g.pts.map(p => { n++; const r = PZ.visHoje[p.id], res = RESULTADOS[r]; return `<div class="parada ${r ? 'feita' : ''}" data-par="${p.id}"><span class="num" style="background:${res ? res.c : etapa(p.etapa).c}">${res ? res.ic : n}</span><div style="flex:1"><b>${esc(p.nome)}</b><br><small>${esc(p.canal || '')} · ${etapa(p.etapa).n}${res ? ' · ' + res.n : ''}</small>${p.acao_data && ymd(p.acao_data) <= PZ.dia ? `<br><small style="color:#B8402A">tarefa: ${esc(p.acao_titulo)}</small>` : ''}</div></div>`; }).join('')}</div>`).join('') || '<p class="empty">Plano vazio. Toque em "Editar plano" para montar.</p>'}`;
  $('#zOtim').onclick = () => { const ord = ordenarRota(pl, S.minhaPos || null); PZ.plano = ord.map(p => p.id).concat(PZ.plano.filter(id => !ord.some(p => p.id === id))); salvarPlanoAtual(); desenharProsp(true); painelProsp(); toast(S.minhaPos ? 'Rota otimizada a partir da sua posição' : 'Rota otimizada. Ligue o 📍 para partir de onde você está.'); };
  s.querySelectorAll('[data-par]').forEach(d => d.onclick = () => { PZ.aberto = d.dataset.par; const p = S.pdvs.find(x => x.id === PZ.aberto); painelProsp(); desenharProsp(); mapa.setView([p.lat, p.lng], 17); });
}
function painelPlano(s) {
  const pl = pdvsPlano(), bl = blocos(), regs = S.base.regioes.filter(r => candidatos().some(p => p.regiao === r.codigo));
  s.innerHTML = `<h2>Montar plano do dia</h2><p style="color:var(--soft);margin-top:0">Escolha um bloco pronto, uma região ou toque nos pinos tracejados para incluir. Toque numa parada numerada para tirar.</p>
  <div class="sect"><h3>Blocos sugeridos (por proximidade)</h3>${bl.slice(0, 6).map((b, i) => `<div class="stop" style="padding:8px 10px;cursor:pointer" data-bl="${i}"><div class="info"><b>${esc(b.nome || 'Bloco ' + (i + 1))}</b><br><small style="color:var(--mute)">${b.pts.length} prospects · ${b.reg || ''}</small></div><span class="badge">usar</span></div>`).join('') || '<p class="empty">Sem prospects mapeados. Cadastre pontos ou importe em Uploads.</p>'}</div>
  <div class="sect"><h3>Ou por região</h3><div class="row"><select id="zReg" style="flex:1">${regs.map(r => `<option value="${r.codigo}">${r.codigo} · ${esc(r.nome)} (${candidatos().filter(p => p.regiao === r.codigo).length})</option>`).join('')}</select><button class="btn" id="zRegOk">Usar</button></div></div>
  <div class="sect"><h3>Paradas do plano (${pl.length})</h3>${pl.map((p, i) => `<div class="parada"><span class="num" style="background:${etapa(p.etapa).c}">${i + 1}</span><div style="flex:1"><b>${esc(p.nome)}</b><br><small>${esc(p.canal || '')} · ${etapa(p.etapa).n}</small></div><button class="mini" data-tira="${p.id}">tirar</button></div>`).join('') || '<p class="empty" style="padding:4px 0">Nenhuma parada ainda.</p>'}</div>
  <div class="actions"><button class="btn pri" id="zPronto" ${pl.length ? '' : 'disabled'}>Pronto: otimizar rota e sair</button>${pl.length ? '<button class="btn" id="zLimpar">Limpar plano</button>' : ''}</div>`;
  const usar = lista => { const extra = candidatos().filter(p => p.acao_data && ymd(p.acao_data) <= PZ.dia && !lista.includes(p) && lista.some(q => distM(p, q) < 1500));
    PZ.plano = ordenarRota([...lista, ...extra].slice(0, 20), S.minhaPos || null).map(p => p.id); salvarPlanoAtual(); desenharProsp(true); painelProsp(); toast(`${PZ.plano.length} paradas no plano`); };
  s.querySelectorAll('[data-bl]').forEach(d => d.onclick = () => usar(bl[+d.dataset.bl].pts));
  if ($('#zRegOk')) $('#zRegOk').onclick = () => usar(candidatos().filter(p => p.regiao === $('#zReg').value && (!PZ.canal || p.canal === PZ.canal)).sort((a, b) => prioridade(b) - prioridade(a)).slice(0, 18));
  s.querySelectorAll('[data-tira]').forEach(b => b.onclick = () => { PZ.plano = PZ.plano.filter(x => x !== b.dataset.tira); salvarPlanoAtual(); desenharProsp(); painelProsp(); });
  $('#zPronto').onclick = () => { PZ.plano = ordenarRota(pdvsPlano(), S.minhaPos || null).map(p => p.id); salvarPlanoAtual(); PZ.editando = false; telaProspeccao(); };
  if ($('#zLimpar')) $('#zLimpar').onclick = () => { PZ.plano = []; salvarPlanoAtual(); desenharProsp(); painelProsp(); };
}
function painelParada(s) {
  const p = S.pdvs.find(x => x.id === PZ.aberto); if (!p) { PZ.aberto = null; return painelProsp(); }
  const i = PZ.plano.indexOf(p.id), r = PZ.visHoje[p.id], c = S.contatos.find(x => x.id === p.contato_id);
  s.innerHTML = `<button class="btn" id="zVolta" style="padding:4px 10px">← Plano</button>
  <small style="display:block;color:var(--mute);margin-top:10px">Parada ${i + 1} · ${esc(p.canal || '')} · ${etapa(p.etapa).n}</small><h2>${esc(p.nome)}</h2>
  <p style="color:var(--soft);margin:4px 0">${esc([p.endereco, p.bairro].filter(Boolean).join(' · '))}</p>
  ${c ? `<p style="margin:4px 0">Contato: <b>${esc(c.nome)}</b>${c.cargo ? ' (' + esc(c.cargo) + ')' : ''}${c.telefone ? ' · ' + esc(c.telefone) : ''}</p>` : ''}
  ${janelaTxt(p) || p.melhor_horario ? `<p style="margin:4px 0">🕘 <b>${esc([janelaTxt(p), p.melhor_horario].filter(Boolean).join(' · '))}</b></p>` : ''}${p.fornecedor_atual ? `<p style="margin:4px 0">Fornecedor atual: <b>${esc(p.fornecedor_atual)}</b></p>` : ''}
  ${p.observacao ? `<p style="margin:4px 0;font-size:13px;color:var(--soft)">${esc(p.observacao)}</p>` : ''}
  ${p.acao_data ? `<p style="margin:4px 0">${chipAcao(p)}</p>` : ''}
  ${r ? `<div class="esteira" style="background:var(--bg-ok);border-color:#BFD9C6"><b>Visitado hoje:</b> ${RESULTADOS[r]?.n || 'visita registrada'}</div>` : ''}
  <div class="sect"><h3>Como foi a visita?</h3><div class="resultados">${Object.entries(RESULTADOS).map(([k, v]) => `<button data-res="${k}" style="--c:${v.c}"><span>${v.ic}</span>${v.n}</button>`).join('')}</div></div>
  <div class="actions"><button class="btn" id="zPerfil">Abrir perfil</button>${p.lat ? `<a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=walking">Ir a pé até aqui ↗</a>` : ''}<button class="btn" id="zTirar">Tirar do plano</button>${p.etapa === 'mapeado' ? `<button class="btn" id="zExMapa" style="color:#B8402A">Excluir do mapa</button>` : ''}</div>`;
  $('#zVolta').onclick = () => { PZ.aberto = null; painelProsp(); desenharProsp(); };
  $('#zPerfil').onclick = () => abrirPerfil(p.id);
  $('#zTirar').onclick = () => { PZ.plano = PZ.plano.filter(x => x !== p.id); PZ.aberto = null; salvarPlanoAtual(); painelProsp(); desenharProsp(); };
  if ($('#zExMapa')) $('#zExMapa').onclick = () => excluirDoMapa(p, () => { PZ.plano = PZ.plano.filter(x => x !== p.id); PZ.aberto = null; salvarPlanoAtual(); painelProsp(); desenharProsp(); });
  s.querySelectorAll('[data-res]').forEach(b => b.onclick = () => resultadoVisita(p, b.dataset.res));
}
async function concluirParada(p, res, toastTxt) {
  PZ.visHoje[p.id] = res; await atualizarUm(p.id);
  const prox = pdvsPlano().find(x => !PZ.visHoje[x.id]);
  PZ.aberto = null; if (S.aba === 'mapa' && S.prosp) { painelProsp(); desenharProsp(); }
  toast(toastTxt + (prox ? ` Próxima: ${prox.nome}.` : ' Plano do dia concluído!'));
}
const avancar = (p, para) => (p.etapa === 'mapeado' || (para === 'negociacao' && p.etapa === 'visitado')) ? db.atualizarPdv(p.id, { etapa: para }) : null;
function resultadoVisita(p, res) {
  const nomeT = `<b>${esc(p.nome)}</b>`;
  if (res === 'fechou') { (async () => { try { await db.registrarVisita(p.id, 'prospeccao', null, S.eu.id, 'fechou'); await avancar(p, 'negociacao'); PZ.visHoje[p.id] = 'fechou'; await atualizarUm(p.id); S.abPdv = p.id; irPara('abertura'); toast('Fechou! Lance a venda e volte ao mapa para a próxima parada.'); } catch (e) { erro(e); } })(); return; }
  if (res === 'sem_interesse') { (async () => { try { await db.registrarVisita(p.id, 'prospeccao', null, S.eu.id, 'sem_interesse'); PZ.visHoje[p.id] = 'sem_interesse'; mudarEtapa(p.id, 'perdido', () => concluirParada(p, 'sem_interesse', 'Registrado como perdido.')); setTimeout(() => { if ($('#mMot')) $('#mMot').value = 'Sem interesse'; }, 0); } catch (e) { erro(e); } })(); return; }
  const tarefaHtml = (titulo, dias, tipo, marcado = true) => `<div class="esteira" style="background:var(--bg-info);border-color:#C9D7EA"><label style="display:flex;gap:8px;align-items:center;margin:0;font-weight:700"><input type="checkbox" id="rTar" ${marcado ? 'checked' : ''} style="width:auto"> Criar tarefa</label>
    <input id="rTit" value="${esc(titulo)}" style="width:100%;margin-top:6px"><div class="row" style="margin-top:6px"><input id="rData" type="date" value="${daqui(dias)}" style="flex:1"><input id="rHora" type="time" style="flex:1"><select id="rTipo" style="flex:1">${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}" ${k === tipo ? 'selected' : ''}>${v.n}</option>`).join('')}</select></div></div>`;
  const criarTar = async () => { if (!$('#rTar')?.checked) return; await db.criarTarefa({ titulo: $('#rTit').value.trim() || 'Retorno', tipo: $('#rTipo').value, data: $('#rData').value, hora: $('#rHora').value || null, pdv_id: p.id, contato_id: p.contato_id || null, dono: S.eu.id }); };
  if (res === 'pensar') {
    modal(`<h3>Vai pensar · ${esc(p.nome)}</h3><label>Retorno por</label><div class="pay" id="rCanal"><label><input type="radio" name="rc" value="whatsapp" checked> WhatsApp</label><label><input type="radio" name="rc" value="visita"> Visita</label><label><input type="radio" name="rc" value="ligacao"> Ligação</label></div>
    <label>Anotação</label><textarea id="rObs" rows="2" placeholder="O que ficou de pensar, objeções…"></textarea>${tarefaHtml('Retorno: ' + p.nome + ' (vai pensar)', 2, 'whatsapp')}
    <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="rOk">Salvar</button></div>`);
    $('#rCanal').onchange = () => { $('#rTipo').value = document.querySelector('input[name=rc]:checked').value; };
    $('#rOk').onclick = async () => { try { await db.registrarVisita(p.id, 'prospeccao', $('#rObs').value.trim() || null, S.eu.id, 'pensar'); await avancar(p, 'negociacao'); await criarTar(); fecharModal(); completarCadastro(p, () => concluirParada(p, 'pensar', 'Anotado: vai pensar.')); } catch (e) { erro(e); } };
    return;
  }
  if (res === 'nao_estava') {
    modal(`<h3>Não estava · ${esc(p.nome)}</h3>
    <div class="row"><div style="flex:1"><label>Nome do dono</label><input id="rDono" placeholder="se souber"></div><div style="flex:1"><label>Telefone do dono</label><input id="rTel" inputmode="tel"></div></div>
    <label>Melhor dia e horário para encontrar</label><input id="rHor" value="${esc(p.melhor_horario || '')}" placeholder="Ex.: terça e quinta, 9h às 11h">
    <div class="row"><div style="flex:1"><label>Com quem falou</label><input id="rQuem" placeholder="Nome"></div><div style="flex:1"><label>Cargo</label><select id="rCargo">${CARGOS.map(c => `<option ${c === 'Funcionário' ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
    ${tarefaHtml('Voltar em ' + p.nome + ' (falar com o dono)', 1, 'visita')}
    <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="rOk">Salvar</button></div>`);
    $('#rOk').onclick = async () => {
      try {
        const tel = $('#rTel').value.trim(), dono = $('#rDono').value.trim(), hor = $('#rHor').value.trim(), quem = $('#rQuem').value.trim();
        let contato_id = p.contato_id || null;
        if (tel || dono) contato_id = await obterContato({ nome: dono || 'Dono · ' + p.nome, telefone: tel, whatsapp: tel, cargo: 'Dono', empresa: p.nome });
        const obs = [quem ? `Falou com ${quem} (${$('#rCargo').value})` : null, hor ? `Melhor horário: ${hor}` : null].filter(Boolean).join(' · ') || null;
        await db.registrarVisita(p.id, 'prospeccao', obs, S.eu.id, 'nao_estava');
        await db.atualizarPdv(p.id, { melhor_horario: hor || p.melhor_horario || null, contato_id, ...(p.etapa === 'mapeado' ? { etapa: 'visitado' } : {}) });
        if ($('#rTar').checked) await db.criarTarefa({ titulo: $('#rTit').value.trim() || 'Voltar', tipo: $('#rTipo').value, data: $('#rData').value, hora: $('#rHora').value || null, pdv_id: p.id, contato_id, descricao: hor ? 'Melhor horário: ' + hor : null, dono: S.eu.id });
        fecharModal(); completarCadastro(S.pdvs.find(x => x.id === p.id) || p, () => concluirParada(p, 'nao_estava', 'Anotado: não estava.'), true);
      } catch (e) { erro(e); } };
    return;
  }
  if (res === 'fornecedor') {
    modal(`<h3>Já tem fornecedor · ${esc(p.nome)}</h3><label>Qual fornecedor?</label><input id="rForn" value="${esc(p.fornecedor_atual || '')}" placeholder="Marca ou distribuidor">
    <label>Anotação</label><textarea id="rObs" rows="2" placeholder="Preço que paga, giro, o que gostaria de melhorar…"></textarea>${tarefaHtml('Voltar em ' + p.nome + ' (tem fornecedor)', 60, 'visita')}
    <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="rOk">Salvar</button></div>`);
    $('#rOk').onclick = async () => { try { const f = $('#rForn').value.trim(); await db.registrarVisita(p.id, 'prospeccao', [f ? 'Fornecedor: ' + f : null, $('#rObs').value.trim() || null].filter(Boolean).join(' · ') || null, S.eu.id, 'fornecedor');
      await db.atualizarPdv(p.id, { fornecedor_atual: f || null, ...(p.etapa === 'mapeado' ? { etapa: 'visitado' } : {}) }); await criarTar(); fecharModal(); completarCadastro(p, () => concluirParada(p, 'fornecedor', 'Anotado: já tem fornecedor.')); } catch (e) { erro(e); } };
  }
}
// alertas de prospecção para o painel: visitados sem próxima ação
function alertasProsp() {
  return S.pdvs.filter(p => PROSP_ETAPAS.includes(p.etapa) && p.ultima_prospeccao && !p.acao_data)
    .sort((a, b) => (b.ultimo_resultado === 'nao_estava') - (a.ultimo_resultado === 'nao_estava') || new Date(b.ultima_prospeccao) - new Date(a.ultima_prospeccao));
}


/* =================== integração Bling =================== */
const quandoB = d => d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
const resumoSync = r => r ? `${r.lidos ?? 0} pedidos lidos · ${r.novos ?? 0} novos · ${r.atualizados ?? 0} atualizados${r.cancelados ? ` · ${r.cancelados} cancelados removidos` : ''}${r.sem_cliente ? ` · ${r.sem_cliente} sem cliente no app` : ''}${r.status_mudou ? ` · ${r.status_mudou} mudaram de ativo/inativo` : ''}${r.removidos ? ` · ${r.removidos} excluídos no Bling removidos do app` : ''}${r.contatos_atualizados ? ` · ${r.contatos_atualizados} contatos atualizados do Bling` : ''}${r.contatos_erro ? ` · contatos: ${r.contatos_erro}` : ''}` : '';
async function painelBling() {
  const el = $('#blingPanel'); if (!el) return;
  let s; try { s = await db.bling('status'); } catch (e) { el.innerHTML = `<h3>Integração com o Bling</h3><p style="color:var(--soft)">A função do Bling ainda não está instalada no Supabase.</p><small style="color:var(--mute)">${esc(e.message)}</small>`; return; }
  el.innerHTML = `<h3>Integração com o Bling</h3>
   ${!s.configurado ? '<p style="color:var(--t-bad)">Falta cadastrar BLING_CLIENT_ID e BLING_CLIENT_SECRET nos segredos do Supabase.</p>' : ''}
   <div class="kv" style="margin:6px 0 10px"><div><small>Situação</small><b>${s.conectado ? 'Conectado' : 'Não conectado'}</b><small>${s.conectado ? 'desde ' + quandoB(s.conectado_em) : ''}</small></div><div><small>Última sincronização</small><b>${quandoB(s.ultima_sync)}</b><small>${esc(resumoSync(s.ultimo_resultado))}</small></div></div>
   ${s.ultimo_erro ? `<p style="color:var(--t-bad);font-size:13px">Último erro: ${esc(s.ultimo_erro)}</p>` : ''}
   <p style="color:var(--soft);margin-top:0">Os pedidos do Bling entram sozinhos ao abrir o app (no máximo a cada 15 minutos). Clientes ficam Ativos ou Inativos pela regra dos 90 dias.</p>
   <div class="row" style="flex-wrap:wrap">${s.conectado ? '<button class="btn pri" id="bSync">Sincronizar agora</button><button class="btn" id="bCont">Puxar contatos do Bling</button><button class="btn" id="bItens">Puxar itens dos pedidos</button><button class="btn" id="bCon">Reconectar</button>' : `<button class="btn pri" id="bCon" ${s.configurado ? '' : 'disabled'}>Conectar ao Bling</button>`}</div><div id="bRes" style="margin-top:8px"></div>`;
  $('#bCon').onclick = async () => { try { const r = await db.bling('conectar'); location.href = r.url; } catch (e) { erro(e); } };
  if ($('#bItens')) $('#bItens').onclick = async () => { const b = $('#bItens'); b.disabled = true; let feitos = 0, erros = 0;
    try { for (let volta = 0; volta < 40; volta++) { const r = await db.bling('itens'); feitos += r.feitos; erros += r.erros; $('#bRes').innerHTML = `<small>Lendo os itens dos pedidos no Bling… ${feitos} pedidos lidos, faltam ${r.faltam}</small>`; if (r.fim || !r.feitos) break; }
      $('#bRes').innerHTML = `<b>Itens de ${feitos} pedidos gravados${erros ? ` · ${erros} com erro (tente de novo)` : ''}.</b> Agora dá para analisar a saída por produto e sabor.`; toast('Itens dos pedidos atualizados');
    } catch (e) { $('#bRes').innerHTML = `<span style="color:var(--t-bad)">${esc(e.message)}</span>`; } b.disabled = false; };
  if ($('#bCont')) $('#bCont').onclick = async () => { const b = $('#bCont'); b.disabled = true; let ini = 0, tot = { criados: 0, completados: 0, sem_dados: 0, nao_achados: 0 };
    try { for (let volta = 0; volta < 40; volta++) { $('#bRes').innerHTML = `<small>Lendo contatos no Bling… ${ini} clientes</small>`;
        const r = await db.bling('contatos', { inicio: ini }); ['criados', 'completados', 'sem_dados', 'nao_achados'].forEach(k => tot[k] += r[k] || 0); ini = r.feitos;
        $('#bRes').innerHTML = `<small>Lendo contatos no Bling… ${r.feitos} de ${r.total} clientes</small>`; if (r.fim) break; }
      await recarregar(); const falta = S.pdvs.filter(p => faltaContato(p).length).length;
      $('#bRes').innerHTML = `<b>${tot.criados} contatos criados · ${tot.completados} completados · ${tot.sem_dados} sem dados no Bling${tot.nao_achados ? ` · ${tot.nao_achados} não achados no Bling` : ''}.</b><br><small>${falta} clientes ainda com ⚠️ dados faltando (filtro em Negócios).</small>`; toast('Contatos atualizados');
    } catch (e) { $('#bRes').innerHTML = `<span style="color:var(--t-bad)">${esc(e.message)}</span>`; } b.disabled = false; };
  if ($('#bSync')) $('#bSync').onclick = async () => { const b = $('#bSync'); b.disabled = true; $('#bRes').innerHTML = '<small>Lendo pedidos do Bling…</small>'; try { const r = await db.bling('sincronizar'); S.blingSync = Date.now(); await recarregar(); toast('Bling sincronizado'); $('#bRes').innerHTML = `<b>${esc(resumoSync(r))}</b>`; setTimeout(painelBling, 1500); } catch (e) { $('#bRes').innerHTML = `<span style="color:var(--t-bad)">${esc(e.message)}</span>`; b.disabled = false; } };
}
// o Pedidook foi descontinuado: tira o "Pedidook cód. N" que veio na importação da carteira
async function limparPedidook() {
  const sujos = S.pdvs.filter(p => /Pedidook cód\./.test(p.observacao || ''));
  for (const p of sujos) {
    const obs = (p.observacao || '').replace(/Pedidook cód\.\s*\S+(\s*·\s*)?/g, '').replace(/^[\s·]+|[\s·]+$/g, '') || null;
    try { await db.atualizarPdv(p.id, { observacao: obs }); p.observacao = obs; } catch (e) { console.warn(e); return; }
  }
  if (sujos.length && S.aba === 'perfil') telaPerfil();
}
const dataLonga = d => new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
// pequena análise do fluxo de pedidos de um cliente
// produtos que mais saem num cliente: soma os itens de todos os pedidos (app e Bling)
function maisSaem(it, peds) {
  const porCod = {}; S.base.produtos.forEach(p => { if (p.bling_codigo) porCod[p.bling_codigo] = p; });
  const prodId = Object.fromEntries(S.base.produtos.map(p => [p.id, p])), comItensApp = new Set(it.pitens.map(i => i.pedido_id)), t = {};
  const soma = (pr, nome, q, v) => { const k = pr ? pr.id : nome; t[k] = t[k] || { n: pr ? pr.sabor : nome, l: pr ? pr.linha : '', cod: pr?.bling_codigo || '', q: 0, v: 0 }; t[k].q += q; t[k].v += v; };
  it.pitens.forEach(i => soma(prodId[i.produto_id], 'Produto ' + i.produto_id, +i.quantidade, +i.quantidade * +i.preco_unit));
  it.bitens.filter(i => !comItensApp.has(i.pedido_id)).forEach(i => soma(porCod[i.codigo], i.codigo, +i.quantidade, +i.quantidade * +i.valor - (+i.desconto || 0)));
  const l = Object.values(t).sort((a, b) => b.q - a.q); if (!l.length) return '';
  const tot = l.reduce((a, x) => a + x.q, 0), mx = l[0].q, nPed = new Set([...it.pitens.map(i => i.pedido_id), ...it.bitens.map(i => i.pedido_id)]).size || peds.length;
  const cor = c => c.startsWith('C') ? '#eb6834' : c.startsWith('P') ? '#1baf7a' : '#2a78d6';
  const linhas = {}; l.forEach(x => { const k = (x.l || 'Outros').split(' ')[0]; linhas[k] = (linhas[k] || 0) + x.q; });
  return `<div class="panel"><h3>Produtos que mais saem</h3><div class="mslinhas">${Object.entries(linhas).sort((a, b) => b[1] - a[1]).map(([k, q]) => `<span><b>${Math.round(q / tot * 100)}%</b> ${esc(k)}</span>`).join('')}</div>
   <div class="bars">${l.map(x => `<div class="bar" style="grid-template-columns:minmax(0,1.4fr) 1fr 64px"><span>${esc(x.n)} <small style="color:var(--mute)">· ${esc((x.l || '').split(' ')[0])}</small></span><div class="tr"><div class="fl" style="width:${x.q / mx * 100}%;background:${cor(x.cod)}"></div></div><b style="text-align:right">${fmt(x.q)} <small style="font-weight:400;color:var(--mute)">${Math.round(x.q / tot * 100)}%</small></b></div>`).join('')}</div>
   <small style="color:var(--mute);display:block;margin-top:8px">${fmt(tot)} unidades em ${nPed} pedidos · média de ${dec(tot / Math.max(1, nPed))} un. por pedido</small></div>`;
}
function fluxoPedidos(peds, lateral) {
  if (!peds.length) return '';
  const ds = peds.map(o => new Date(o.criado_em)).sort((a, b) => a - b), vals = peds.map(o => Number(o.valor) || 0);
  const total = vals.reduce((a, b) => a + b, 0), ticket = total / peds.length;
  const gaps = ds.slice(1).map((d, i) => (d - ds[i]) / DIA).filter(g => g > 0.5);
  const inter = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
  const ult = ds[ds.length - 1], semPedido = Math.floor((Date.now() - ult) / DIA);
  // meses (últimos 12)
  const hoje = new Date(), meses = [];
  for (let i = 11; i >= 0; i--) { const m = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1); meses.push({ k: m.getFullYear() + '-' + m.getMonth(), n: m.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''), v: 0, q: 0 }); }
  peds.forEach(o => { const d = new Date(o.criado_em), m = meses.find(x => x.k === d.getFullYear() + '-' + d.getMonth()); if (m) { m.v += Number(o.valor) || 0; m.q++; } });
  const max = Math.max(...meses.map(m => m.v), 1);
  // leitura
  let leitura, cor;
  if (peds.length === 1) { leitura = `Fez só 1 pedido, há ${semPedido} dias. Ainda não tem ritmo de compra.`; cor = semPedido > 45 ? '#B8402A' : '#8C7E74'; }
  else {
    const atraso = semPedido / inter;
    if (atraso <= 1.3) { leitura = `No ritmo: compra a cada ${Math.round(inter)} dias em média e o último pedido foi há ${semPedido} dias.`; cor = '#2F7D4E'; }
    else if (atraso <= 2.5) { leitura = `Atrasado: comprava a cada ${Math.round(inter)} dias e está há ${semPedido} dias sem pedido. Vale um contato.`; cor = '#D08A3C'; }
    else { leitura = `Parou de comprar: o ritmo era a cada ${Math.round(inter)} dias e já são ${semPedido} dias sem pedido (${atraso.toFixed(1).replace('.', ',')}× o normal).`; cor = '#B8402A'; }
    const meio = Math.floor(vals.length / 2), a1 = vals.slice(0, meio), a2 = vals.slice(meio);
    if (a1.length >= 2 && a2.length >= 2) { const m1 = a1.reduce((a, b) => a + b, 0) / a1.length, m2 = a2.reduce((a, b) => a + b, 0) / a2.length, var_ = (m2 - m1) / m1;
      if (Math.abs(var_) >= .15) leitura += ` O valor por pedido ${var_ > 0 ? 'subiu' : 'caiu'} ${Math.round(Math.abs(var_) * 100)}% na segunda metade do histórico.`; }
  }
  return `<div class="${lateral ? 'sect' : 'panel'}">${lateral ? '<h3>Métricas</h3>' : '<div class="row" style="justify-content:space-between;margin-bottom:10px"><h3 style="margin:0">Fluxo de pedidos</h3><button class="btn" id="pDetPed">Detalhes →</button></div>'}
   <div class="kv" style="margin:0 0 10px">${lateral ? `<div><small>Total comprado</small><b>${brl(total)}</b><small>${peds.length} pedido${peds.length === 1 ? '' : 's'} desde ${dataLonga(ds[0])}</small></div>` : ''}<div><small>Ticket médio</small><b>${brl(ticket)}</b></div><div><small>Compra a cada</small><b>${inter ? Math.round(inter) + ' dias' : '—'}</b></div><div><small>Último pedido</small><b>${dataLonga(ult)}</b><small>há ${semPedido} dias</small></div><div><small>Próximo esperado</small><b>${inter ? dataLonga(new Date(+ult + inter * DIA)) : '—'}</b></div></div>
   <div class="fluxo">${meses.map(m => `<div title="${m.n}: ${m.q} pedido${m.q === 1 ? '' : 's'} · ${brl(m.v)}"><i style="height:${Math.round(m.v / max * 100)}%"></i><small>${m.n}</small></div>`).join('')}</div>
   <p style="margin:10px 0 0;font-size:13px;border-left:3px solid ${cor};padding-left:8px">${leitura}</p>${lateral ? checarRegras(peds, inter, semPedido) : ''}</div>`;
}
// confere o histórico de pedidos com as regras de Regras e metas (esteira de avaliação)
function checarRegras(peds, inter, semPedido) {
  const ra = regraAval(), cad = cadPadrao().avaliacao || 7;
  const uns = peds.map(o => Number(o.unidades) > 0 ? Number(o.unidades) : Math.round((Number(o.valor) || 0) / 4.6)), mediaUn = uns.reduce((a, b) => a + b, 0) / uns.length;
  const itens = [
    [inter != null && inter <= cad * 2, `Frequência: ${inter == null ? 'só 1 pedido, sem ritmo ainda' : `compra a cada ${Math.round(inter)} dias`} · regra: reposição a cada ${cad} dias (aceita até ${cad * 2})`],
    [mediaUn >= ra.meta_minima_sellout, `Volume: cerca de ${Math.round(mediaUn)} un. por pedido · regra: mínimo ${ra.meta_minima_sellout} un. por reposição`],
    [semPedido <= 90, `Recência: último pedido há ${semPedido} dias · regra: até 90 dias`]];
  const ok = itens.every(i => i[0]);
  return `<div class="regcheck ${ok ? 'ok' : 'nao'}"><b>${ok ? '✓ Dentro das regras para a avaliação' : '✕ Fora das regras para a avaliação'}</b>${itens.map(([b, t]) => `<div>${b ? '✓' : '✕'} ${t}</div>`).join('')}</div>`;
}
/* =================== pedido em PDF com a marca =================== */
const EMPRESA_PADRAO = { nome: "Jaeger's Doces", razao: 'Moisés Machado de Menezes', fone: '(51) 99954-0937', end: 'Rua Joaquim Nabuco, 1189', cidade: 'Canoas · RS · 92200-720', cnpj: '53.945.016/0001-33', ie: '800/1839263' };
let _h2p = null;
const carregarH2P = () => _h2p || (_h2p = new Promise((ok, falha) => { if (window.html2pdf) return ok(window.html2pdf); const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/html2pdf.js@0.10.2/dist/html2pdf.bundle.min.js'; sc.onload = () => ok(window.html2pdf); sc.onerror = () => { _h2p = null; falha(new Error('Não consegui carregar o gerador de PDF')); }; document.head.appendChild(sc); }));
const fmtDoc = d => { const x = String(d || '').replace(/\D/g, ''); return x.length === 14 ? x.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : x.length === 11 ? x.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : d || ''; };
const fmtFone = f => { const x = String(f || '').replace(/\D/g, ''); return x.length === 11 ? x.replace(/^(\d{2})(\d{5})(\d{4})$/, '($1) $2-$3') : x.length === 10 ? x.replace(/^(\d{2})(\d{4})(\d{4})$/, '($1) $2-$3') : f || ''; };
const fmtCep = c => { const x = String(c || '').replace(/\D/g, ''); return x.length === 8 ? x.replace(/^(\d{5})(\d{3})$/, '$1-$2') : c || ''; };
const dBR = d => d && !/^0000/.test(d) ? new Date(String(d).slice(0, 10) + 'T12:00').toLocaleDateString('pt-BR') : '—';
// junta os dados do pedido: do Bling quando ele já está lá; senão, do app
async function dadosPedidoPDF(id, p) {
  // itens, valores e pagamento vêm SEMPRE do app (é onde o pedido é editado); do Bling só o cadastro do cliente, o número e o vendedor
  const d = await db.detalhePedido(id), o = d.pedido, pdv = S.pdvs.find(x => x.id === (o.pdv_id || p?.id)) || p || {}, ct = S.contatos?.find(c => c.id === pdv.contato_id);
  const E = { ...EMPRESA_PADRAO, ...(S.base.regras.empresa || {}) }, F = pedFin(o.id), pr = Object.fromEntries(S.base.produtos.map(x => [x.id, x]));
  const itens = d.itens.filter(i => +i.quantidade > 0).map(i => { const x = pr[i.produto_id] || {}; return { desc: x.nome || nomeProd(x), cod: x.bling_codigo || '', un: 'UN', q: +i.quantidade, u: +i.preco_unit, tot: +i.quantidade * +i.preco_unit }; });
  const bon = d.itens.filter(i => +i.bonificado > 0).map(i => { const x = pr[i.produto_id] || {}; return { desc: (x.nome || nomeProd(x)) + ' (bonificação)', cod: x.bling_codigo || '', un: 'UN', q: +i.bonificado, u: 0, tot: 0 }; });
  const sub = itens.reduce((a, i) => a + i.tot, 0), frete = o.frete && o.frete_cobrado ? +o.frete : 0;
  const pags = Array.isArray(o.pagamentos) && o.pagamentos.length ? o.pagamentos : [{ forma: o.condicao, valor: +o.valor, vencimento: o.vencimento }];
  let cli = { fantasia: pdv.nome, razao: pdv.razao_social || '', doc: fmtDoc(pdv.cnpj || pdv.cpf || ''), ie: '', end: [pdv.endereco, pdv.bairro].filter(Boolean).join(' · '), cidade: [pdv.cidade, pdv.uf].filter(Boolean).join(' · '), fone: fmtFone(ct?.whatsapp || ct?.telefone || '') };
  let numero = o.bling_pedido_id || o.numero, vendedor = d.visita?.perfis?.nome || '', data = o.criado_em;
  if (o.bling_id) {
    try {
      const ler = c => db.bling('ler', { caminho: c }).then(r => r?.data ?? r);
      const b = await ler('/pedidos/vendas/' + o.bling_id);
      const [c, ven] = await Promise.all([b.contato?.id ? ler('/contatos/' + b.contato.id).catch(() => ({})) : {}, b.vendedor?.id ? ler('/vendedores/' + b.vendedor.id).catch(() => ({})) : {}]);
      const g = c.endereco?.geral || {};
      cli = { fantasia: c.fantasia || pdv.nome || b.contato?.nome, razao: c.nome || b.contato?.nome, doc: fmtDoc(c.numeroDocumento || b.contato?.numeroDocumento), ie: c.ie || '', end: [g.endereco, g.numero].filter(Boolean).join(', ') + (g.bairro ? ' · ' + g.bairro : ''), cidade: [g.municipio, g.uf].filter(Boolean).join(' · ') + (g.cep ? ' · ' + fmtCep(g.cep) : ''), fone: fmtFone(c.celular || c.telefone) || cli.fone };
      numero = b.numero || numero; data = b.data || data; vendedor = ven?.contato?.nome || vendedor;
      if (Math.abs((+b.total || 0) - (+o.valor || 0)) > 0.009) toast(`Atenção: no Bling este pedido está com ${brl(+b.total || 0)}, no app ${brl(+o.valor || 0)}. O PDF saiu com o valor do app; atualize o pedido no Bling.`);
    } catch (e) { console.warn('PDF: dados do Bling', e); }
  }
  vendedor = S.base.regras.pdf_vendedor || 'Gustavo'; // PDF do pedido sai sempre com o nome do Gustavo como vendedor (o vendedor do Bling pode ser outro)
  return { E, numero, data, prevista: data, vendedor, cli, itens: [...itens, ...bon], sub, desc: Math.max(0, sub + frete - +o.valor), frete, total: +o.valor,
    parcelas: pags.map(x => ({ venc: x.vencimento, forma: String(x.forma || '').replace(/\s*-\s*Bling Conta/i, ''), valor: +x.valor, obs: '' })), obs: o.observacao || '', pago: !!F.pago, nfe: F.nfe };
}
function htmlPedidoPDF(P) {
  const R = v => (Math.round((+v || 0) * 100) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), q = v => (+v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  const un = P.itens.reduce((a, i) => a + i.q, 0), ouro = '#C9A46A', tinta = '#151312', creme = '#F7F2EA';
  return `<div id="pdfPed" style="width:794px;min-height:1122px;background:#fff;color:${tinta};font-family:'Open Sans',Arial,sans-serif;font-size:12px;position:relative;box-sizing:border-box">
   <div style="background:${tinta};padding:30px 44px 26px;display:flex;justify-content:space-between;align-items:center">
    <img src="logo-branca.png" style="height:40px" crossorigin="anonymous">
    <div style="text-align:right;color:#CFC7BB;font-size:10.5px;line-height:1.6"><b style="color:#fff;font-size:11.5px">${esc(P.E.razao)}</b><br>${esc(P.E.fone)} · ${esc(P.E.end)}<br>${esc(P.E.cidade)}<br>CNPJ ${esc(P.E.cnpj)} · IE ${esc(P.E.ie)}</div></div>
   <div style="height:4px;background:${ouro}"></div>
   <div style="padding:30px 44px 0;display:flex;justify-content:space-between;align-items:flex-end">
    <div><div style="font-size:10.5px;letter-spacing:3px;text-transform:uppercase;color:${ouro};font-weight:700">Pedido de venda</div><div style="font-size:38px;font-weight:700;line-height:1.05;margin-top:4px">Nº ${esc(P.numero || '')}</div></div>
    <div style="display:flex;gap:8px">${[['Data', dBR(P.data)], ['Entrega', dBR(P.prevista)], ...(P.vendedor ? [['Vendedor', P.vendedor.split(' ').slice(0, 2).join(' ')]] : [])].map(([k, v]) => `<div style="border:1px solid #E4DCCF;border-radius:10px;padding:8px 14px;min-width:92px"><div style="font-size:9.5px;color:#8A8178;text-transform:uppercase;letter-spacing:1px">${k}</div><div style="font-weight:700;font-size:13px;margin-top:2px">${esc(v)}</div></div>`).join('')}</div></div>
   <div style="margin:22px 44px 0;background:${creme};border-radius:14px;padding:18px 22px;display:flex;justify-content:space-between;gap:20px">
    <div><div style="font-size:9.5px;color:#8A8178;text-transform:uppercase;letter-spacing:1.5px;font-weight:700">Cliente</div><div style="font-size:18px;font-weight:700;margin-top:4px">${esc(P.cli.fantasia || P.cli.razao || '')}</div>${P.cli.razao && P.cli.razao !== P.cli.fantasia ? `<div style="color:#5E5750;margin-top:2px">${esc(P.cli.razao)}</div>` : ''}
     <div style="color:#5E5750;margin-top:8px;line-height:1.6">${[P.cli.doc && (P.cli.doc.length > 14 ? 'CNPJ ' : 'CPF ') + esc(P.cli.doc), P.cli.ie && 'IE ' + esc(P.cli.ie)].filter(Boolean).join(' · ')}${P.cli.end ? '<br>' + esc(P.cli.end) : ''}${P.cli.cidade ? '<br>' + esc(P.cli.cidade) : ''}</div></div>
    ${P.cli.fone ? `<div style="text-align:right;align-self:flex-end;color:#5E5750">${esc(P.cli.fone)}</div>` : ''}</div>
   <div style="margin:24px 44px 0;border-radius:14px;overflow:hidden;border:1px solid #E4DCCF"><table class="pdft" style="width:100%;border-collapse:collapse"><style>.pdft td,.pdft th{border:0!important;border-bottom:1px solid #EFE8DD!important}.pdft tr:last-child td{border-bottom:0!important}</style>
    <tr style="background:${tinta};color:#fff;font-size:10px;text-transform:uppercase;letter-spacing:1px"><th style="text-align:left;padding:11px 16px">Produto</th><th style="text-align:left;padding:11px 8px">Código</th><th style="text-align:right;padding:11px 8px">Qtd.</th><th style="text-align:right;padding:11px 8px">Unitário</th><th style="text-align:right;padding:11px 16px">Total</th></tr>
    ${P.itens.map((i, k) => `<tr style="background:${k % 2 ? '#FBF8F3' : '#fff'}"><td style="padding:10px 16px;font-weight:600">${esc(i.desc || '')}</td><td style="padding:10px 8px;color:#8A8178">${esc(i.cod || '')}</td><td style="padding:10px 8px;text-align:right">${q(i.q)} ${esc(String(i.un).toLowerCase())}</td><td style="padding:10px 8px;text-align:right">R$ ${R(i.u)}</td><td style="padding:10px 16px;text-align:right;font-weight:700">R$ ${R(i.tot)}</td></tr>`).join('')}</table></div>
   <div style="margin:18px 44px 0;display:flex;justify-content:space-between;gap:24px;align-items:flex-start">
    <div style="flex:1">${P.parcelas.length ? `<div style="font-size:9.5px;color:#8A8178;text-transform:uppercase;letter-spacing:1.5px;font-weight:700;margin-bottom:8px">Pagamento</div>
     ${P.parcelas.map(x => `<div style="display:flex;justify-content:space-between;border-bottom:1px solid #EFE8DD;padding:7px 0"><span><b>${esc(x.forma || '—')}</b> <span style="color:#8A8178">· vence ${dBR(x.venc)}</span></span><b>R$ ${R(x.valor)}</b></div>`).join('')}
     ${P.pago ? `<div style="margin-top:10px;display:inline-block;background:#E4F2E7;color:#1F6B35;border-radius:999px;padding:4px 12px;font-weight:700;font-size:11px">✓ Pago</div>` : ''}` : ''}
     ${P.nfe?.numero ? `<div style="margin-top:12px;color:#5E5750">NF-e nº ${esc(P.nfe.numero)}</div>` : ''}</div>
    <div style="width:270px;border-radius:14px;overflow:hidden;border:1px solid #E4DCCF">
     ${[['Itens', P.itens.length], ['Unidades', q(un)], ['Subtotal', 'R$ ' + R(P.sub)], ...(P.desc > 0.004 ? [['Desconto', '− R$ ' + R(P.desc)]] : []), ...(P.frete > 0 ? [['Entrega', 'R$ ' + R(P.frete)]] : [])].map(([k, v]) => `<div style="display:flex;justify-content:space-between;padding:8px 16px;border-bottom:1px solid #EFE8DD"><span style="color:#8A8178">${k}</span><b>${v}</b></div>`).join('')}
     <div style="background:${tinta};color:#fff;padding:14px 16px;display:flex;justify-content:space-between;align-items:center"><span style="font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#CFC7BB">Total</span><b style="font-size:22px;color:${ouro}">R$ ${R(P.total)}</b></div></div></div>
   ${P.obs ? `<div style="margin:20px 44px 0;background:${creme};border-radius:12px;padding:12px 16px;color:#5E5750"><b style="color:${tinta}">Observações</b><br>${esc(P.obs)}</div>` : ''}
   <div style="position:absolute;left:0;right:0;bottom:0;background:${tinta};color:#CFC7BB;padding:16px 44px;display:flex;justify-content:space-between;align-items:center;font-size:10.5px">
    <span style="color:#fff;font-weight:600">Obrigado pela parceria!</span><span>${esc(P.E.nome)} · ${esc(P.E.fone)}</span></div></div>`;
}
async function baixarPedidoPDF(id, p, btn) {
  const t0 = btn?.textContent; if (btn) { btn.disabled = true; btn.textContent = 'Gerando PDF…'; }
  try {
    const [P, h2p] = await Promise.all([dadosPedidoPDF(id, p), carregarH2P()]);
    const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:-10000px;top:0;z-index:-1'; box.innerHTML = htmlPedidoPDF(P); document.body.appendChild(box);
    await Promise.all([...box.querySelectorAll('img')].map(im => im.complete ? 1 : new Promise(r => { im.onload = im.onerror = r; })));
    const nome = `Pedido ${P.numero || ''} - ${(P.cli.fantasia || 'cliente').replace(/[\\/:*?"<>|]/g, '')}.pdf`;
    await h2p().set({ margin: 0, filename: nome, image: { type: 'jpeg', quality: 0.96 }, html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' }, jsPDF: { unit: 'px', format: [794, 1122], hotfixes: ['px_scaling'] } }).from(box.firstElementChild).save();
    box.remove(); toast('PDF baixado');
  } catch (e) { erro(e); }
  if (btn) { btn.disabled = false; btn.textContent = t0; }
}

// ---------- financeiro do pedido (nota fiscal, boleto, pagamento) ----------
const NFE_SIT = { 1: 'Pendente', 2: 'Cancelada', 3: 'Aguardando recibo', 4: 'Rejeitada', 5: 'Autorizada', 6: 'Autorizada', 7: 'Registrada', 8: 'Aguardando protocolo', 9: 'Denegada', 10: 'Em consulta', 11: 'Bloqueada' };
const nfeOk = n => [5, 6, 7].includes(+n?.situacao);
const pedFin = id => (S.base.regras.pedidos_fin || {})[id] || {};
async function salvarPedFin(id, patch) { const t = { ...(S.base.regras.pedidos_fin || {}) }; t[id] = { ...(t[id] || {}), ...patch, em: new Date().toISOString() }; S.base.regras.pedidos_fin = t; await db.salvarRegra('pedidos_fin', t).catch(() => { }); }
const msgBling = e => /ação desconhecida/.test(e.message) ? 'publique a função bling-oauth nova (Supabase → Edge Functions)' : e.message;
// quando o app deu baixa numa conta: { idDaConta: data e hora }
async function marcarBaixa(ids) { const t = { ...(S.base.regras.baixas_app || {}) }, h = new Date().toISOString(); ids.filter(Boolean).forEach(i => t[i] = h); S.base.regras.baixas_app = t; await db.salvarRegra('baixas_app', t).catch(() => { }); }
/* ---------- conta financeira onde o pagamento caiu (pedido marcado como pago) ---------- */
// padrão: a conta da forma em Regras e metas (Pix → PagBank, Dinheiro → Caixa…); dá para trocar na hora
const contaPadraoForma = forma => { const pt = S.base.regras.fin_portadores || {}, k = Object.keys(pt).find(x => semAcento(String(forma || '')).toLowerCase().startsWith(semAcento(x).toLowerCase())); return k ? String(pt[k] || '') : ''; };
async function contasFinLista() { if (!FIN.contas?.length) { try { await finCadastros(); } catch (e) { } } return (FIN.contas || []).filter(c => !/^\s*$/.test(c.descricao || '')); }
// liga um <select> de conta a um checkbox "Pago": aparece quando marca, com a conta da forma já escolhida
function ligarContaPago(chk, sel, formaAtual) {
  let mexeu = false; sel.onchange = () => { mexeu = true; };
  const preencher = async () => { const ls = await contasFinLista(), atual = mexeu ? sel.value : contaPadraoForma(formaAtual());
    sel.innerHTML = '<option value="">— conta da forma —</option>' + ls.map(c => `<option value="${c.id}" ${String(c.id) === String(atual) ? 'selected' : ''}>${esc(c.descricao)}</option>`).join(''); };
  const mostra = () => { sel.hidden = !chk.checked; if (chk.checked) preencher(); };
  chk.addEventListener('change', mostra); mostra();
  return { forma: () => { if (!mexeu && chk.checked) preencher(); }, valor: () => chk.checked ? (sel.value || contaPadraoForma(formaAtual()) || null) : null };
}
// "Marcar como pago" depois: pergunta onde caiu
function perguntarContaPago(forma) {
  return new Promise(async resolve => {
    modal('<div class="loading">Carregando contas…</div>'); const ls = await contasFinLista(), pad = contaPadraoForma(forma);
    modal(`<h3>Onde caiu o pagamento?</h3><p style="color:var(--soft);margin-top:0">Forma do pedido: <b>${esc(forma || '—')}</b>. A baixa vai para esta conta e aparece em Caixas e bancos.</p>
      <label>Conta financeira</label><select id="cpC">${ls.map(c => `<option value="${c.id}" ${String(c.id) === pad ? 'selected' : ''}>${esc(c.descricao)}</option>`).join('')}</select>
      <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" id="cpN">Cancelar</button><button class="btn pri" id="cpOk">Dar baixa</button></div>`);
    $('#cpN').onclick = () => { fecharModal(); resolve(null); }; $('#cpOk').onclick = () => { const v = $('#cpC').value; fecharModal(); resolve(v || null); };
  });
}
async function baixarNoBling(pedidoId, portador = null) {
  const r = await db.bling('baixar_pedido', { pedido_id: pedidoId, ...(portador ? { portador_id: portador } : {}) }), cs = r.contas || [], falha = cs.filter(c => !c.ok), bol = cs.filter(c => c.boleto), auto = cs.filter(c => c.automatico);
  await salvarPedFin(pedidoId, { pago_hora: new Date().toISOString(), pago: !falha.length && cs.some(c => !c.boleto), pago_auto: auto.length > 0, pix: auto.map(c => c.linkPix).filter(Boolean)[0] || null, pago_erro: falha.length ? falha.map(c => c.erro).join(' · ').slice(0, 400) : null, pago_em: hojeISO() });
  await marcarBaixa(cs.filter(c => c.ok && !c.boleto && !c.ja).map(c => c.id));
  return { r, falha, bol, auto };
}
// WhatsApp do cliente com a mensagem da nota pronta (sem número cadastrado, abre para escolher o contato)
function linkWhatsNF(o, n) {
  const p = S.pdvs.find(x => x.id === o.pdv_id) || {}, ct = S.contatos?.find(c => c.id === p.contato_id) || {};
  let f = String(ct.whatsapp || ct.telefone || p.telefone || '').replace(/\D/g, ''); if (f.startsWith('0')) f = f.replace(/^0+/, ''); if (f.length === 10 || f.length === 11) f = '55' + f; else if (!(f.startsWith('55') && f.length >= 12)) f = '';
  const nome = (ct.nome || '').split(' ')[0], txt = `Olá${nome ? ', ' + nome : ''}! Aqui é da Jaeger's Doces. Segue a nota fiscal nº ${n.numero || ''} do seu pedido nº ${o.bling_pedido_id || o.numero || ''} (${brl(+o.valor || 0)}):\n${n.linkDanfe || n.linkPDF}\n\nObrigado pela parceria!`;
  return `https://wa.me/${f}?text=${encodeURIComponent(txt)}`;
}
// mensagens prontas para copiar e colar no WhatsApp
const valorBR = v => (+v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function msgNF(o, n) { return `Segue a nota fiscal nº ${parseInt(n.numero, 10) || n.numero || ''} do pedido nº ${o.bling_pedido_id || o.numero || ''} da Jaeger's Doces, no valor de R$ ${valorBR(n.valor || o.valor)}.\n\nObrigado! 🐶🍫`; }
function msgBoleto(o, c) {
  const p = S.pdvs.find(x => x.id === o.pdv_id) || {}, ct = S.contatos?.find(x => x.id === p.contato_id) || {}, nome = (ct.nome || '').trim().split(/\s+/)[0] || p.nome || '';
  return `Olá, ${nome}! Tudo bem? 😊\n\nAqui é da Jaeger's Doces (Brownie do Mankey). Segue o boleto do seu pedido:\n\n🧾 Pedido nº ${o.bling_pedido_id || o.numero || ''}\n💰 Valor: R$ ${valorBR(c.valor)}\n📅 Vencimento: ${c.vencimento ? dstr(c.vencimento + 'T12:00') : ''}\n\n${c.linkBoleto || ''}\n\nSe preferir pagar por Pix, é só avisar que mandamos a chave.\nQualquer dúvida, estamos por aqui!\n\nObrigado pela parceria! 🐶🍫\nEquipe Jaeger's Doces`;
}
async function copiarTexto(t, ok) { try { await navigator.clipboard.writeText(t); } catch { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove(); } toast(ok || 'Mensagem copiada ✓'); }
// cliente que pede nota fiscal: fica guardado e vem marcado em todo Repor e venda
const nfCliente = id => !!(S.base.regras.nf_clientes || {})[id];
async function setNfCliente(id, on) { if (!id || nfCliente(id) === !!on) return; const t = { ...(S.base.regras.nf_clientes || {}) }; if (on) t[id] = true; else delete t[id]; S.base.regras.nf_clientes = t; await db.salvarRegra('nf_clientes', t).catch(() => { }); }
const seloNF = id => { const F = pedFin(id); return F.pediu_nf && !nfeOk(F.nfe) ? ' <span class="badge" style="background:#F2C94C;color:#151312">pediu NF</span>' : ''; };
function blocoFinPedido(o) {
  if (!o.bling_id) return `<div class="pfin"><button class="btn" id="vpPdf">📄 Pedido em PDF</button></div>`;
  const F = pedFin(o.id), n0 = F.nfe, n = n0 && ![4, 2].includes(+n0.situacao) ? n0 : null, temBol = /boleto/i.test(o.condicao || ''), bols = (F.contas || []).filter(c => c.linkBoleto);
  return `<div class="pfin"><div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
    <button class="btn" id="vpPdf">📄 Pedido em PDF</button>
    ${n ? `<span class="fst" style="--c:${nfeOk(n) ? COR.bom : COR.aviso}">NF-e ${esc(n.numero || '')} · ${NFE_SIT[n.situacao] || 'enviada'}</span>${nfeOk(n) && (n.linkDanfe || n.linkPDF) ? `<a class="btn" href="${esc(n.linkDanfe || n.linkPDF)}" target="_blank" rel="noopener">📄 DANFE</a><button class="btn" id="vpCpNF">📋 Copiar mensagem da NF</button>` : ''}${!nfeOk(n) ? '<button class="btn" id="vpNfe">🧾 Emitir a nota de novo</button>' : ''}` : `<button class="btn" id="vpNfe">🧾 Gerar nota fiscal</button>${n0 ? `<small style="color:var(--mute)">tentativa anterior (nº ${esc(n0.numero || '')}) ${NFE_SIT[n0.situacao]?.toLowerCase() || ''}</small>` : ''}`}
    ${temBol ? (bols.length ? bols.map((c, i) => `<a class="btn" href="${esc(c.linkBoleto)}" target="_blank" rel="noopener">💳 Boleto${bols.length > 1 ? ' ' + (i + 1) : ''} · ${brl(c.valor)}</a><button class="btn" data-cpbol="${i}">📋 Copiar mensagem do boleto</button>`).join('') : '<button class="btn" id="vpBol">💳 Gerar boleto</button>') : ''}
    ${F.pago ? `<span class="fst" style="--c:${COR.bom}">Pago · baixado no Bling${F.pago_em ? ' em ' + dstr(F.pago_em + 'T12:00') : ''}</span>${F.pix ? `<a class="btn" href="${esc(F.pix)}" target="_blank" rel="noopener">QR Code Pix</a>` : ''}` : /^(pix|dinheiro|cart)/i.test(o.condicao || '') || (o.condicao || '').includes('+') ? '<button class="btn" id="vpPago">✅ Marcar como pago</button>' : ''}
    ${!F.pago && !(F.contas || []).length ? '<button class="btn" id="vpConta">📥 Lançar conta a receber</button>' : ''}
   </div>${F.conta_erro ? `<small style="color:var(--t-bad);display:block;margin-top:6px">${esc(F.conta_erro)}</small>` : ''}${F.pago_erro ? `<small style="color:var(--t-bad);display:block;margin-top:6px">Pagamento não baixado no Bling: ${esc(F.pago_erro)}</small>` : ''}${n?.erro ? `<small style="color:var(--t-bad);display:block;margin-top:6px">${esc(n.erro)}</small>` : ''}</div>`;
}
function ligarFinPedido(o, p) {
  const volta = () => verPedido(o.id, p);
  if ($('#vpPdf')) $('#vpPdf').onclick = e => baixarPedidoPDF(o.id, p, e.currentTarget);
  // enviar a NF: no celular compartilha o PDF da nota direto (escolhe o WhatsApp); no computador baixa o PDF e abre o WhatsApp com a mensagem
  if ($('#vpCpNF')) $('#vpCpNF').onclick = () => copiarTexto(msgNF(o, pedFin(o.id).nfe), 'Mensagem da nota copiada: cole no WhatsApp ✓');
  document.querySelectorAll('[data-cpbol]').forEach(b => b.onclick = () => { const c = (pedFin(o.id).contas || []).filter(x => x.linkBoleto)[+b.dataset.cpbol]; if (c) copiarTexto(msgBoleto(o, c), 'Mensagem do boleto copiada: cole no WhatsApp ✓'); });
  if ($('#vpWhats')) $('#vpWhats').onclick = async e => { const b = e.currentTarget, link = b.dataset.link, n = pedFin(o.id).nfe, txt = decodeURIComponent(link.split('text=')[1] || '').replace(/\n.*https?:\/\/\S+/, '');
    b.disabled = true; b.textContent = 'Preparando o PDF…';
    try { const r = await db.bling('nfe_pdf', { nfe_id: n.id }), bin = atob(r.base64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const arq = new File([u8], r.nome, { type: 'application/pdf' });
      if (navigator.canShare?.({ files: [arq] })) { try { await navigator.share({ files: [arq], text: txt }); } catch (er) { if (er.name !== 'AbortError') throw er; } }
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(arq); a.download = r.nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast('PDF da nota baixado: anexe na conversa do WhatsApp'); window.open(link.replace(/text=[^&]*/, 'text=' + encodeURIComponent(txt)), '_blank'); }
    } catch (er) { toast('Não consegui o PDF (' + msgBling(er) + '): mandando o link da nota'); window.open(link, '_blank'); }
    b.disabled = false; b.textContent = '📲 Enviar NF por WhatsApp'; };
  if ($('#vpNfe')) $('#vpNfe').onclick = async () => { const n = pedFin(o.id).nfe, reusa = n && !nfeOk(n) ? n.id : null;
    modal('<div class="loading">Buscando o número da próxima nota…</div>');
    let px = null; try { px = await db.bling('nfe_proximo', n?.serie != null ? { serie: n.serie } : {}); } catch (e) { }
    modal(`<h3>Emitir a nota fiscal deste pedido?</h3><p>${esc(p.nome)} · pedido ${esc(o.bling_pedido_id || o.numero || '')} · <b>${brl(o.valor)}</b></p>
     <label class="lb">Número da nota</label><div class="row" style="gap:8px;align-items:center"><input id="nfNum" type="number" min="1" value="${px?.numero || ''}" style="width:130px"><small style="color:var(--mute)">${px ? `última emitida: ${String(px.ultimo).padStart(6, '0')}${px.serie != null ? ' · série ' + px.serie : ''}` : 'não consegui ler a última nota: confira no Bling'}</small></div>
     <p style="color:var(--soft)">O Bling ${reusa ? 'reaproveita a nota rejeitada com este número' : 'cria a NF-e com os dados do pedido'} e transmite para a SEFAZ. Nota autorizada não se desfaz pelo app: só cancelando no Bling.</p>
     <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" id="nfNao">Voltar</button><button class="btn pri" id="nfSim">Emitir</button></div>`);
    $('#nfNao').onclick = volta;
    $('#nfSim').onclick = async () => { const num = +$('#nfNum').value; if (!(num > 0)) return toast('Informe o número da nota'); $('#nfSim').disabled = true; $('#nfSim').textContent = 'Falando com o Bling…';
      try { const r = await db.bling('gerar_nfe', { pedido_id: o.id, numero: num, ...(reusa ? { nfe_id: reusa } : {}) }); await salvarPedFin(o.id, { nfe: r }); toast(nfeOk(r) ? `NF-e ${r.numero} autorizada` : `Nota ${r.numero || ''}: ${NFE_SIT[r.situacao] || 'confira no Bling'}`); }
      catch (e) { toast('Nota não emitida: ' + msgBling(e)); await salvarPedFin(o.id, { nfe: { ...(n || {}), erro: msgBling(e).slice(0, 400) } }); }
      volta(); }; };
  if ($('#vpBol')) $('#vpBol').onclick = async () => { $('#vpBol').disabled = true; $('#vpBol').textContent = 'Gerando…';
    try { const r = await db.bling('contas_pedido', { pedido_id: o.id }); await salvarPedFin(o.id, { contas: r.contas }); const b = (r.contas || []).filter(c => c.linkBoleto);
      toast(b.length ? `Boleto${b.length > 1 ? 's' : ''} pronto${b.length > 1 ? 's' : ''}` : 'Conta lançada no Bling, mas sem boleto: confira se a forma do pedido é "Boleto - Bling Conta"'); }
    catch (e) { if (erroDeCliente(msgBling(e)) && await corrigirClienteETentar(o.pdv_id, msgBling(e), () => $('#vpBol')?.click() ?? db.bling('contas_pedido', { pedido_id: o.id }).then(r => { salvarPedFin(o.id, { contas: r.contas }); toast('Boleto pronto'); }))) return; toast('Boleto não gerado: ' + msgBling(e)); } volta(); };
  if ($('#vpConta')) $('#vpConta').onclick = async () => { $('#vpConta').disabled = true; $('#vpConta').textContent = 'Lançando…';
    try { const r = await db.bling('contas_pedido', { pedido_id: o.id }); await salvarPedFin(o.id, { contas: r.contas, conta_erro: null }); toast(r.contas?.length ? 'Conta a receber lançada no Bling' : 'O Bling diz que as contas já estão lançadas, mas não aparecem em Contas a receber: confira em Caixas e bancos no Bling'); if (!r.contas?.length) await salvarPedFin(o.id, { conta_erro: 'O Bling diz que as contas deste pedido já foram lançadas, mas elas não aparecem em Contas a receber. Com a forma Dinheiro, o Bling pode lançar direto no caixa (já recebido): confira em Financeiro → Caixas e bancos.' }); }
    catch (e) { if (erroDeCliente(msgBling(e)) && await corrigirClienteETentar(o.pdv_id, msgBling(e), () => db.bling('contas_pedido', { pedido_id: o.id }).then(r => { salvarPedFin(o.id, { contas: r.contas, conta_erro: null }); toast('Conta a receber lançada no Bling'); }))) return; await salvarPedFin(o.id, { conta_erro: msgBling(e).slice(0, 500) }); toast('Conta não lançada: ' + msgBling(e)); } volta(); };
  if ($('#vpPago')) $('#vpPago').onclick = async () => { const port = await perguntarContaPago(o.condicao); if (!port) return volta(); $('#vpPago').disabled = true; $('#vpPago').textContent = 'Dando baixa…';
    try { const { r, falha } = await baixarNoBling(o.id, port), feita = (r.contas || []).some(c => c.ok && !c.boleto); toast(falha.length ? 'O Bling não aceitou a baixa: veja o aviso no pedido' : feita ? 'Pagamento baixado no Bling ✓ (aparece em Caixas e bancos)' : 'Nenhuma conta foi baixada: tente Marcar como pago de novo'); } catch (e) { await salvarPedFin(o.id, { pago_erro: msgBling(e).slice(0, 400) }); toast('Baixa não feita: ' + msgBling(e)); } volta(); };
  document.querySelectorAll('[data-cpy]').forEach(b => b.onclick = () => { navigator.clipboard?.writeText(b.dataset.cpy).then(() => toast('Link copiado')).catch(() => prompt('Copie o link', b.dataset.cpy)); });
}
// estoque no Bling: 'lancar' baixa a venda no depósito de venda; 'relancar' refaz a baixa depois de editar (só se já tinha baixado)
function estoqueBling(pedidoId, modo = 'lancar') { return db.bling('estoque_pedido', { pedido_id: pedidoId, metodo: modo }).catch(er => { console.warn('estoque', er); toast('Estoque não baixado no Bling: ' + msgBling(er)); }); }
async function enviarAoBling(pedidoId, nome, pago, estoque = true, portador = null) {
  toast('Criando o pedido no Bling…');
  try { const r = await db.bling('enviar_pedido', { pedido_id: pedidoId });
    if (estoque) estoqueBling(pedidoId, 'lancar');
    let pagoTxt = ''; if (!pago) db.bling('contas_pedido', { pedido_id: pedidoId }).then(c => salvarPedFin(pedidoId, { contas: c.contas })).catch(er => console.warn('contas a receber', er));
    if (pago) { try { const { falha, bol, auto } = await baixarNoBling(pedidoId, portador); pagoTxt = falha.length ? `<p style="color:var(--t-bad)">⚠️ Pagamento não baixado no Bling: ${esc(falha[0].erro || '')}. Dá para tentar de novo nos detalhes do pedido.</p>` : `<p style="color:var(--t-ok)">✅ Pagamento registrado: conta a receber lançada no Bling e baixada${bol.length ? ' (o boleto ficou em aberto)' : ''}.</p>`; } catch (e) { await salvarPedFin(pedidoId, { pago_erro: msgBling(e).slice(0, 400) }); pagoTxt = `<p style="color:var(--t-bad)">⚠️ Pagamento não baixado no Bling: ${esc(msgBling(e))}</p>`; } }
    modal(`<h3>Pedido criado no Bling ✓</h3><p>${esc(nome)} · <b>pedido nº ${esc(r.numero || r.bling_id)}</b>, situação Em aberto.</p>${pagoTxt}<p style="color:var(--soft)">O Moisés já encontra o pedido no Bling para conferir e emitir a nota.</p>${r.frete?.criada ? `<p style="color:var(--t-ok)">🚚 Conta a pagar do frete (${brl(r.frete.valor)}) lançada no Bling.</p>` : r.frete?.aviso ? `<p style="color:var(--car-d);font-size:13px">🚚 ${esc(r.frete.aviso)}</p>` : ''}${(r.alertas || []).length ? `<p style="color:var(--car-d);font-size:13px">Avisos do Bling: ${esc(JSON.stringify(r.alertas))}</p>` : ''}<div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn pri" onclick="fecharModal()">Ok</button></div>`);
  } catch (e) { modal(`<h3>O Bling não aceitou o pedido</h3><p style="color:var(--soft)">A venda ficou salva no app. Corrija o que o Bling pediu e reenvie pelo perfil do cliente.</p><p style="font-size:13px;color:var(--t-bad)">${esc(e.message)}</p><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn pri" onclick="fecharModal()">Ok</button></div>`); }
}
async function syncBlingAuto() {
  try { if (S.blingSync && Date.now() - S.blingSync < 15 * 60000) return;
    const s = await db.bling('status'); if (!s.conectado) return;
    if (s.ultima_sync && Date.now() - new Date(s.ultima_sync) < 15 * 60000) { S.blingSync = new Date(s.ultima_sync).getTime(); return; }
    S.blingSync = Date.now(); const r = await db.bling('sincronizar');
    if (r.novos) db.bling('itens').catch(() => { });
    if (r.novos || r.cancelados || r.status_mudou || r.removidos) { await recarregar(); if (S.aba === 'mapa' && !S.prosp) { desenhar(); } toast(`Bling: ${r.novos} pedido${r.novos === 1 ? '' : 's'} novo${r.novos === 1 ? '' : 's'}`); }
  } catch (e) { console.warn('Bling', e); }
}
/* =================== início =================== */
// popup só fecha no X ou quando a ação termina (clicar fora não fecha)
iniciar();

/* =================== ditado por voz nos campos de observação =================== */
// botão 🎤 ao lado de toda caixa de observação/motivo: fala e o texto entra no campo (reconhecimento de voz do navegador, em português)
(() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SR) return;
  const ALVO = el => !/hor|tel|mail|cnpj|cep|num|link|busca/i.test(el.id || '') && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && (!el.type || el.type === 'text') && /obs|txt|mot|hist|EntO|^ncH$|^lxH$|^bxH$|nota|coment|desc/i.test((el.id || '') + ' ' + (el.className || '') + ' ' + (el.placeholder || ''))));
  let rec = null, ativo = null;
  const parar = () => { try { rec && rec.stop(); } catch (e) { } };
  const ouvir = (campo, btn) => {
    if (ativo === btn) return parar();
    parar(); rec = new SR(); rec.lang = 'pt-BR'; rec.continuous = true; rec.interimResults = true;
    const base = campo.value ? campo.value.replace(/\s*$/, ' ') : ''; let final = '';
    rec.onresult = e => { let parcial = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) final += t; else parcial += t; }
      const txt = (final + parcial).trim(); campo.value = base + (txt ? txt.charAt(0).toUpperCase() + txt.slice(1) : ''); campo.dispatchEvent(new Event('input', { bubbles: true })); };
    rec.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('Permita o microfone para este site no navegador'); else if (e.error !== 'aborted' && e.error !== 'no-speech') toast('Não consegui ouvir: ' + e.error); };
    rec.onend = () => { btn.classList.remove('ouvindo'); btn.title = 'Falar (ditado)'; if (ativo === btn) ativo = null; campo.dispatchEvent(new Event('change', { bubbles: true })); };
    try { rec.start(); ativo = btn; btn.classList.add('ouvindo'); btn.title = 'Ouvindo… toque para parar'; campo.focus(); } catch (e) { toast('Microfone indisponível'); }
  };
  const decorar = el => { if (el.dataset.voz || !ALVO(el) || el.closest('.calfx')) return; el.dataset.voz = 1;
    const w = document.createElement('span'); w.className = 'vozbox'; el.parentNode.insertBefore(w, el); w.appendChild(el);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'vozbtn'; b.title = 'Falar (ditado)'; b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
    b.onclick = e => { e.preventDefault(); e.stopPropagation(); ouvir(el, b); }; w.appendChild(b); };
  const varrer = raiz => { if (!raiz.querySelectorAll) return; if (raiz.matches?.('textarea,input')) decorar(raiz); raiz.querySelectorAll('textarea,input').forEach(decorar); };
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(varrer))).observe(document.body, { childList: true, subtree: true });
  varrer(document.body);
})();

// ====================== ESTOQUE (direto no Bling) ======================
// Saldos, depósitos, lançamentos, pedidos de compra, fornecedores, produção, sugestão de compras e conferência.
const EB = { tab: 'painel' };
// unidade no Bling e conversão da ficha técnica (g/ml/un) para a unidade do Bling
const INS_BLING = { 'INS-001': ['farinha_de_trigo', 'G', 1], 'INS-002': ['sal', 'G', 1], 'INS-003': ['propionato_de_calcio', 'G', 1], 'INS-004': ['sorbato_de_potassio', 'G', 1],
  'INS-005': ['agua', 'UN', 1 / 5000], 'INS-006': ['ovo_em_po', 'G', 1], 'INS-007': ['sorbitol', 'G', 1], 'INS-008': ['acucar', 'G', 1], 'INS-009': ['oleo', 'UN', 1 / 900],
  'INS-010': ['cacau', 'G', 1], 'INS-011': ['cobertura', 'G', 1], 'INS-012': ['mm_s', 'G', 1], 'INS-013': ['stikadinho', 'UN', 1], 'INS-014': ['creme_culinario', 'UN', 1 / 200],
  'INS-015': ['benzoato_de_sodio', 'G', 1], 'INS-016': ['leite_em_po', 'G', 1], 'INS-017': ['acucar_invertido', 'G', 1], 'INS-018': ['leite_condensado', 'G', 1],
  'INS-019': ['xarope_de_glucose', 'G', 1], 'INS-020': ['acido_citrico', 'G', 1], 'INS-021': ['acido_sorbico', 'G', 1], 'INS-022': ['__recheio', 'G', 1] };
// recheio de beijinho: é produzido à parte e vira o insumo INS-022 (em gramas); o brownie de beijinho gasta o recheio pronto
// rótulo de cada sabor (depósito Materiais)
const ROTULO_SABOR = { B1: 'MAT-004', B2: 'MAT-008', B3: 'MAT-009', B4: 'MAT-010' };
const COD_RECHEIO = 'INS-022', REC_RECHEIO = 'rec:recheio';
const custoGRecheio = () => { const c = custosCfg(), r = recDe(c, 'recheio'); return r && +r.rend ? custoReceita(c, 'recheio') / +r.rend : 0; };
const UN_EXTRA = { 'LIM-003': 'PCT', 'LIM-006': 'PCT' };
const grupoCod = c => /^INS/.test(c) ? 'Insumos' : /^MAT/.test(c) ? 'Materiais' : /^LIM/.test(c) ? 'Limpeza e higiene' : 'Produtos para venda';
const unidCod = c => INS_BLING[c]?.[1] || UN_EXTRA[c] || 'UN';
const fq3 = v => (Math.round(v * 1000) / 1000).toLocaleString('pt-BR');
async function carregarEB(forca) {
  if (EB.ts && !forca && Date.now() - EB.ts < 3 * 60e3) return EB;
  const [prods, deps] = await Promise.all([finLer('/produtos?criterio=2&tipo=P', 5), finLer('/depositos', 1)]);
  EB.prods = prods.filter(p => p.situacao !== 'I').map(p => ({ id: p.id, cod: p.codigo || '', nome: p.nome, custoBling: +p.precoCusto || 0 })).sort((a, b) => a.cod.localeCompare(b.cod));
  EB.deps = deps.filter(d => +d.situacao !== 0).map(d => ({ id: d.id, nome: d.descricao, padrao: d.padrao }));
  EB.saldo = {};
  for (let i = 0; i < EB.prods.length; i += 40) { const ids = EB.prods.slice(i, i + 40).map(p => 'idsProdutos[]=' + p.id).join('&'); const r = await finUm('/estoques/saldos?' + ids);
    (Array.isArray(r) ? r : r?.data || []).forEach(x => { EB.saldo[x.produto.id] = Object.fromEntries((x.depositos || []).map(d => [d.id, +d.saldoFisico || 0])); }); }
  EB.ts = Date.now(); return EB;
}
const depNome = id => EB.deps?.find(d => String(d.id) === String(id))?.nome || '—';
const depDe = nome => EB.deps?.find(d => norm(d.nome) === norm(nome))?.id;
const depPadraoDe = p => depDe(grupoCod(p.cod)) || EB.deps?.find(d => d.padrao)?.id;
const saldoTot = p => Object.values(EB.saldo[p.id] || {}).reduce((a, b) => a + b, 0);
// custo por unidade do Bling: o do cadastro; senão, o da ficha técnica (insumos) ou o custo do produto no app
function custoEB(p) { if (p.cod === COD_RECHEIO) return custoGRecheio(); if (p.custoBling) return p.custoBling; const m = INS_BLING[p.cod];
  if (m) { const i = insDe(custosCfg(), m[0]); return i ? custoUnIns(i) / m[2] : 0; }
  const ap = S.base.produtos.find(x => x.bling_codigo === p.cod); return ap ? custoAtual(ap) : 0; }
const minimoDe = p => +(S.base.regras.est_minimo || {})[p.cod] || 0;
// lança no Bling e guarda o histórico no app
async function lancarEB(movs, motivo) {
  const r = await db.bling('lancar_estoque', { itens: movs.map(m => ({ id: m.p.id, deposito: m.dep, quantidade: Math.round(m.qtd * 1000) / 1000, operacao: m.op, custo: m.custo, obs: (motivo ? motivo + ' · ' : '') + (m.obs || 'pelo app') })) });
  const falhas = (r?.itens || []).filter(x => !x.ok);
  const log = [...movs.filter((m, i) => r?.itens?.[i]?.ok).map(m => ({ em: new Date().toISOString(), quem: S.eu?.nome || '', cod: m.p.cod, nome: m.p.nome, dep: depNome(m.dep), op: m.op, qtd: m.qtd, motivo: motivo || '', obs: m.obs || '' })), ...(S.base.regras.est_log || [])].slice(0, 500);
  await db.salvarRegra('est_log', log).catch(() => { }); S.base.regras.est_log = log; EB.ts = 0;
  if (falhas.length) throw new Error(`${falhas.length} lançamento(s) não foram: ${falhas[0].erro}`);
}
async function telaEstoque() {
  $('#main').innerHTML = '<section class="view on"><div class="dash pnl"><div class="loading">Lendo o estoque no Bling…</div></div></section>';
  try { await carregarEB(); } catch (e) { return $('#main .dash').innerHTML = `<div class="panel"><h3>Não deu para ler o estoque do Bling</h3><p style="color:var(--t-bad);font-size:13px">${esc(e.message)}</p></div>`; }
  desenharEB();
}
const ABAS_EB = [['painel', 'Painel'], ['saldos', 'Saldos'], ['lanc', 'Lançamentos'], ['compras', 'Pedidos de compra'], ['forn', 'Fornecedores'], ['prod', 'Produção'], ['sug', 'Sugestão de compras'], ['conf', 'Conferência']];
function desenharEB() {
  $('#main').innerHTML = `<section class="view on"><div class="dash pnl">
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><div class="fseg" style="flex-wrap:wrap">${ABAS_EB.map(([k, n]) => `<button data-ebt="${k}" class="${EB.tab === k ? 'on' : ''}">${n}</button>`).join('')}</div>
     <button class="btn" id="ebRec" title="Ler de novo no Bling" style="margin-left:auto">↻</button></div>
    <div id="ebCorpo" style="margin-top:12px"></div>
    <small style="color:var(--mute)">Estoque lido do Bling. O que você lança aqui vai direto para o Bling. <a href="#" id="ebAntigo">Estoque antigo do app (carros)</a></small></div></section>`;
  document.querySelectorAll('[data-ebt]').forEach(b => b.onclick = () => { EB.tab = b.dataset.ebt; desenharEB(); });
  $('#ebRec').onclick = async () => { EB.ts = 0; await telaEstoque(); };
  $('#ebAntigo').onclick = e => { e.preventDefault(); telaEstoqueApp(); };
  ({ painel: ebPainel, saldos: ebSaldos, lanc: ebLanc, compras: ebCompras, forn: ebForn, prod: ebProd, sug: ebSug, conf: ebConf })[EB.tab]();
}
// ---------- Painel ----------
// estoque de cada lote: o saldo de cada sabor em Produtos para venda é distribuído do lote mais novo para o mais antigo (o mais antigo sai primeiro)
function estoquePorLote() {
  const dV = depDe('Produtos para venda'), ops = opsLista().filter(o => o.tipo !== 'recheio').sort((a, b) => String(b.em).localeCompare(String(a.em)));
  const cods = Object.keys(ROTULO_SABOR).filter(c => EB.prods.some(p => p.cod === c)), res = ops.map(o => ({ o, q: {}, cap: 0 })), semLote = {};
  cods.forEach(cod => { const p = EB.prods.find(x => x.cod === cod); let rest = Math.max(0, p ? EB.saldo[p.id]?.[dV] || 0 : 0);
    res.forEach(r => { const it = r.o.itens?.[cod]; if (!it) return; const perdeu = [...perdasDaOP(r.o.id).filter(x => x.origem !== 'produção'), ...(S.base.regras.bonificacoes || []).filter(x => x.op === r.o.id)].reduce((a, x) => a + (x.itens || []).filter(i => i.cod === cod).reduce((b, i) => b + (+i.qtd || 0), 0), 0);
      const q = Math.min(Math.max(0, (+it.bons || 0) - perdeu), rest); r.q[cod] = q; r.cap += +it.bons || 0; rest -= q; });
    if (rest > 0) semLote[cod] = rest; });
  return { cods, res, semLote };
}
const diasAte = v => v ? Math.round((new Date(v + 'T12:00') - new Date(hojeISO() + 'T12:00')) / 864e5) : null;
function lotesHtml() {
  const { cods, res, semLote } = estoquePorLote(), nomeC = c => (EB.prods.find(p => p.cod === c)?.nome || c).replace(/^Brownie /, '');
  const vivos = res.filter(r => cods.some(c => r.q[c] > 0)), semT = Object.values(semLote).reduce((a, b) => a + b, 0);
  if (!vivos.length && !semT) return `<div class="panel"><h3>Estoque por lote</h3><p class="empty">Sem brownies em estoque${res.length ? '' : ' e nenhuma ordem de produção'}.</p></div>`;
  const cor = d => d == null ? 'inherit' : d < 0 ? 'var(--t-bad)' : d <= 15 ? 'var(--car-d)' : 'var(--t-ok)';
  return `<div class="panel" style="overflow-x:auto"><h3>Estoque por lote</h3><p class="psub">Saldo de Produtos para venda distribuído por lote, considerando que o lote mais antigo sai primeiro. Perdas lançadas no lote já descontadas.</p>
   <div class="row" style="gap:10px;flex-wrap:wrap;margin-bottom:10px">${vivos.map(r => { const t = cods.reduce((a, c) => a + (r.q[c] || 0), 0), d = diasAte(r.o.validade);
     return `<div class="kpi" style="min-width:190px;flex:1;border-left:4px solid ${cor(d)}"><small>${esc(r.o.lote || 'sem lote')} · ${r.o.num ? 'OP ' + r.o.num : ''}</small><b>${t} <small style="font-size:13px;font-weight:400">brownies</small></b>
      <small class="sub">produzido ${dstr(r.o.em)} · ${r.o.validade ? `vence ${dstr(r.o.validade + 'T12:00')} <b style="color:${cor(d)}">${d < 0 ? 'vencido' : `(${d} dias)`}</b>` : 'sem validade'}</small>
      <small class="sub">${r.cap ? Math.floor(t / r.cap * 100) + '% do lote ainda em estoque' : ''}</small></div>`; }).join('')}</div>
   <table class="dped"><tr><th>Lote</th><th>Produção</th><th>Validade</th>${cods.map(c => `<th style="text-align:right">${esc(nomeC(c))}</th>`).join('')}<th style="text-align:right">Total</th></tr>
    ${vivos.map(r => { const d = diasAte(r.o.validade); return `<tr><td><b>${esc(r.o.lote || '—')}</b></td><td>${dstr(r.o.em)}</td><td style="color:${cor(d)}">${r.o.validade ? dstr(r.o.validade + 'T12:00') + ` · ${d < 0 ? 'vencido' : d + 'd'}` : '—'}</td>${cods.map(c => `<td style="text-align:right">${r.q[c] || '·'}</td>`).join('')}<td style="text-align:right"><b>${cods.reduce((a, c) => a + (r.q[c] || 0), 0)}</b></td></tr>`; }).join('')}
    ${semT ? `<tr style="color:var(--mute)"><td>Sem lote</td><td colspan="2"><small>estoque anterior às ordens de produção</small></td>${cods.map(c => `<td style="text-align:right">${semLote[c] || '·'}</td>`).join('')}<td style="text-align:right">${semT}</td></tr>` : ''}</table></div>`;
}
// quantas formas de cada sabor dá para produzir só com o que tem no depósito Insumos (o recheio de beijinho pronto conta)
function capacidadeHtml() {
  const c = custosCfg(), rend = +c.receitas.find(r => r.id === 'massa')?.rend || 30, dIns = depDe('Insumos'), pRec = EB.prods.find(x => x.cod === COD_RECHEIO);
  const ls = EB.prods.filter(p => c.sabores[p.cod]).map(p => { const cons = consumoProducao({ [p.cod]: rend }, !!pRec); let min = Infinity, lim = '';
    Object.entries(cons).forEach(([cod, q]) => { const pi = EB.prods.find(x => x.cod === cod); if (!pi || !q) return; const f = Math.floor(Math.max(0, EB.saldo[pi.id]?.[dIns] || 0) / q + 1e-9); if (f < min) { min = f; lim = pi.nome; } });
    return { p, f: min === Infinity ? 0 : min, lim }; });
  return `<div class="panel"><h3>Dá para produzir agora</h3><p class="psub">Com os insumos do depósito Insumos, cada sabor sozinho (os sabores dividem a massa)</p><table class="dped"><tr><th>Sabor</th><th style="text-align:right">Formas</th><th style="text-align:right">Brownies</th><th>Acaba primeiro</th></tr>
   ${ls.map(x => `<tr><td>${esc(x.p.nome)}</td><td style="text-align:right"><b style="color:${x.f < 4 ? 'var(--t-bad)' : 'inherit'}">${x.f}</b></td><td style="text-align:right">${x.f * rend}</td><td><small>${esc(x.lim)}</small></td></tr>`).join('')}</table></div>`;
}
function ebPainel() {
  const ps = EB.prods, val = p => Math.max(0, saldoTot(p)) * custoEB(p), tot = ps.reduce((a, p) => a + val(p), 0);
  const porDep = EB.deps.map(d => ({ d, v: ps.reduce((a, p) => a + Math.max(0, EB.saldo[p.id]?.[d.id] || 0) * custoEB(p), 0), n: ps.filter(p => (EB.saldo[p.id]?.[d.id] || 0) > 0).length })).filter(x => x.n || x.v);
  const abaixo = ps.filter(p => minimoDe(p) > 0 && saldoTot(p) < minimoDe(p)), neg = ps.filter(p => saldoTot(p) < 0), zer = ps.filter(p => saldoTot(p) === 0);
  // vendas dos últimos 30 dias
  const vendas = {}; if (PV.dados) { const ini = new Date(Date.now() - 30 * DIA); PV.dados.pedidos.filter(o => o.data >= ini).forEach(o => (o.itens || []).forEach(i => vendas[i.cod] = (vendas[i.cod] || 0) + i.q)); }
  else db.painelDados().then(raw => { PV.dados = prepararPainel(raw); PV.t = Date.now(); if (EB.tab === 'painel' && $('#ebCorpo')) ebPainel(); }).catch(() => { });
  const venda = ps.filter(p => grupoCod(p.cod) === 'Produtos para venda' && (saldoTot(p) || vendas[p.cod]));
  const dV = depDe('Produtos para venda'), sabs = ps.filter(p => ROTULO_SABOR[p.cod]), prontos = sabs.reduce((a, p) => a + Math.max(0, EB.saldo[p.id]?.[dV] || 0), 0), vend30 = sabs.reduce((a, p) => a + (vendas[p.cod] || 0), 0), porDia = vend30 / 30;
  const ini = new Date(); ini.setDate(1); ini.setHours(0, 0, 0, 0); const opsMes = opsLista().filter(o => o.tipo !== 'recheio' && new Date(o.em) >= ini), prodMes = opsMes.reduce((a, o) => a + Object.values(o.itens || {}).reduce((b, i) => b + (+i.bons || 0), 0), 0);
  const { res } = estoquePorLote(), venc15 = res.filter(r => { const d = diasAte(r.o.validade); return d != null && d <= 15 && Object.values(r.q).some(q => q > 0); }), qVenc = venc15.reduce((a, r) => a + Object.values(r.q).reduce((b, q) => b + q, 0), 0);
  const vIns = porDep.find(x => /insumo/i.test(x.d.nome))?.v || 0, vVenda = porDep.find(x => /venda/i.test(x.d.nome))?.v || 0;
  const kpi = (t, v, sub, cor) => `<div class="kpi"><small>${t}</small><b${cor ? ` style="color:${cor}"` : ''}>${v}</b><small class="sub">${sub}</small></div>`;
  $('#ebCorpo').innerHTML = `<div class="kpis">${kpi('Brownies prontos', prontos, porDia ? `≈ ${Math.round(prontos / porDia)} dias de venda` : 'em Produtos para venda')}
     ${kpi('Vendidos em 30 dias', vend30, porDia ? porDia.toFixed(1).replace('.', ',') + ' por dia' : 'carregando vendas…')}
     ${kpi('Produzidos no mês', prodMes, `${opsMes.length} ordem${opsMes.length === 1 ? '' : 's'} de produção`)}
     ${kpi('Vencendo em 15 dias', qVenc, venc15.length ? venc15.map(r => r.o.lote).join(', ') : 'nenhum lote', qVenc ? 'var(--car-d)' : '')}</div>
    <div class="kpis">${kpi('Valor em estoque', brl(tot), `${ps.filter(p => saldoTot(p) > 0).length} produtos com saldo`)}${kpi('Em insumos', brl(vIns), `brownies prontos: ${brl(vVenda)}`)}
     ${kpi('Abaixo do mínimo', abaixo.length, ps.filter(p => minimoDe(p) > 0).length ? ps.filter(p => minimoDe(p) > 0).length + ' com mínimo definido' : 'defina o mínimo em Saldos', abaixo.length ? 'var(--t-bad)' : '')}
     ${kpi('Zerados / negativos', `${zer.length} / ${neg.length}`, neg.length ? 'saída sem entrada: confira' : `de ${ps.length} produtos`, neg.length ? 'var(--t-bad)' : '')}</div>
    ${lotesHtml()}
    <div class="pgrid"><div class="panel"><h3>Produtos de venda · cobertura</h3><p class="psub">Quantos dias o estoque dura pela venda dos últimos 30 dias</p><table class="dped"><tr><th>Produto</th><th style="text-align:right">Estoque</th><th style="text-align:right">Venda/dia</th><th style="text-align:right">Dura</th></tr>
      ${venda.map(p => { const vd = (vendas[p.cod] || 0) / 30, d = vd ? saldoTot(p) / vd : null; return `<tr><td>${esc(p.nome)}</td><td style="text-align:right">${fq3(saldoTot(p))}</td><td style="text-align:right">${vd ? vd.toFixed(1).replace('.', ',') : '—'}</td><td style="text-align:right"><b style="color:${d == null ? 'inherit' : d < 7 ? 'var(--t-bad)' : d < 14 ? 'var(--car-d)' : 'var(--t-ok)'}">${d == null ? '—' : Math.round(d) + ' dias'}</b></td></tr>`; }).join('')}</table></div>
     ${capacidadeHtml()}</div>
    <div class="pgrid">${perdasHtml()}${bonifHtml()}</div>
    <div class="pgrid"><div class="panel"><h3>Valor por depósito</h3>${porDep.map(x => `<div class="row" style="justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--line)"><span>${esc(x.d.nome)} <small style="color:var(--mute)">· ${x.n} produtos</small></span><b>${brl(x.v)}</b></div>`).join('') || '<p class="empty">Sem saldo.</p>'}</div>
     <div class="panel"><h3>Últimas produções</h3>${opsLista().sort((a, b) => String(b.em).localeCompare(String(a.em))).slice(0, 5).map(o => `<div class="row" style="justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--line)"><span>${o.num ? 'OP ' + o.num : ''} · ${dstr(o.em)} · ${o.tipo === 'recheio' ? 'recheio' : esc(o.lote || '')} <small style="color:var(--mute)">· ${esc(equipeTxt(o))}</small></span><b>${o.tipo === 'recheio' ? fq3(o.gramas || 0) + ' g' : Object.values(o.itens || {}).reduce((a, i) => a + (+i.bons || 0), 0) + ' un.'}</b></div>`).join('') || '<p class="empty">Nenhuma ainda.</p>'}</div></div>
    ${abaixo.length || neg.length ? `<div class="panel"><h3>Precisa de atenção</h3><table class="dped"><tr><th>Produto</th><th>Depósito</th><th style="text-align:right">Saldo</th><th style="text-align:right">Mínimo</th><th></th></tr>${[...neg, ...abaixo.filter(p => !neg.includes(p))].map(p => `<tr><td>${esc(p.nome)}</td><td>${esc(grupoCod(p.cod))}</td><td style="text-align:right;color:${saldoTot(p) < 0 ? 'var(--t-bad)' : 'inherit'}">${fq3(saldoTot(p))} ${unidCod(p.cod)}</td><td style="text-align:right">${minimoDe(p) ? fq3(minimoDe(p)) : '—'}</td><td><button class="mini" data-ebl="${p.id}">Lançar</button></td></tr>`).join('')}</table></div>` : ''}`;
  document.querySelectorAll('[data-ebl]').forEach(b => b.onclick = () => modalLancEB(EB.prods.find(p => String(p.id) === b.dataset.ebl)));
  if ($('#ebPerda')) $('#ebPerda').onclick = () => modalPerdaEB(null);
  if ($('#ebBon')) $('#ebBon').onclick = () => modalBonifEB();
}
// ---------- Saldos ----------
function ebSaldos() {
  EB.fg = EB.fg ?? ''; EB.fq = EB.fq ?? '';
  const deps = EB.deps.filter(d => EB.prods.some(p => (EB.saldo[p.id]?.[d.id] || 0) !== 0) || !/teste/i.test(d.nome));
  const ps = EB.prods.filter(p => (!EB.fg || grupoCod(p.cod) === EB.fg) && (!EB.fq || norm(p.nome + ' ' + p.cod).includes(norm(EB.fq))));
  $('#ebCorpo').innerHTML = `<div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end"><div><label class="lb">Grupo</label><select id="ebFg"><option value="">Todos</option>${['Insumos', 'Materiais', 'Limpeza e higiene', 'Produtos para venda'].map(g => `<option ${EB.fg === g ? 'selected' : ''}>${g}</option>`).join('')}</select></div>
     <div style="flex:1;min-width:180px;max-width:320px"><label class="lb">Pesquisar</label><input id="ebFq" value="${esc(EB.fq)}" placeholder="Nome ou código" style="width:100%"></div>
     <button class="btn" id="ebNovoL">+ Lançamento</button><button class="btn" id="ebTransf">⇄ Transferir entre depósitos</button></div>
   <div class="panel" style="overflow-x:auto;margin-top:10px"><table class="dped"><tr><th>Código</th><th>Produto</th><th>Un.</th>${deps.map(d => `<th style="text-align:right">${esc(d.nome)}</th>`).join('')}<th style="text-align:right">Total</th><th style="text-align:right" title="Estoque mínimo: abaixo disso o produto aparece no Painel e na Sugestão de compras">Mínimo</th><th style="text-align:right">Valor</th><th></th></tr>
    ${ps.map(p => { const t = saldoTot(p), mn = minimoDe(p); return `<tr><td><small>${esc(p.cod)}</small></td><td>${esc(p.nome)}</td><td><small>${unidCod(p.cod)}</small></td>${deps.map(d => { const v = EB.saldo[p.id]?.[d.id] || 0; return `<td style="text-align:right;${v < 0 ? 'color:var(--t-bad)' : v ? '' : 'color:var(--mute)'}">${v ? fq3(v) : '·'}</td>`; }).join('')}
      <td style="text-align:right"><b style="color:${t < 0 ? 'var(--t-bad)' : mn && t < mn ? 'var(--car-d)' : 'inherit'}">${fq3(t)}</b></td><td style="text-align:right"><input type="number" step="0.001" min="0" class="ebMin" data-c="${esc(p.cod)}" value="${mn || ''}" placeholder="—" style="width:70px;text-align:right"></td>
      <td style="text-align:right">${brl(Math.max(0, t) * custoEB(p))}</td><td><button class="mini" data-ebl="${p.id}">Lançar</button></td></tr>`; }).join('')}</table></div>`;
  $('#ebFg').onchange = e => { EB.fg = e.target.value; ebSaldos(); };
  let tq; $('#ebFq').oninput = e => { EB.fq = e.target.value; clearTimeout(tq); tq = setTimeout(() => { ebSaldos(); const i = $('#ebFq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); };
  $('#ebNovoL').onclick = () => modalLancEB(null); $('#ebTransf').onclick = () => modalTransfEB(null);
  document.querySelectorAll('[data-ebl]').forEach(b => b.onclick = () => modalLancEB(EB.prods.find(p => String(p.id) === b.dataset.ebl)));
  document.querySelectorAll('.ebMin').forEach(i => i.onchange = async () => { const o = { ...(S.base.regras.est_minimo || {}) }; if (+i.value > 0) o[i.dataset.c] = +i.value; else delete o[i.dataset.c]; try { await db.salvarRegra('est_minimo', o); S.base.regras.est_minimo = o; toast('Mínimo salvo'); } catch (e) { erro(e); } });
}
const optProds = sel => EB.prods.map(p => `<option value="${p.id}" ${String(sel) === String(p.id) ? 'selected' : ''}>${esc(p.cod + ' · ' + p.nome)}</option>`).join('');
const optDeps = sel => EB.deps.map(d => `<option value="${d.id}" ${String(sel) === String(d.id) ? 'selected' : ''}>${esc(d.nome)}</option>`).join('');
function modalLancEB(p) {
  const p0 = p || EB.prods[0];
  modal(`<h3 style="margin-top:0">Lançamento de estoque</h3>
   <label>Produto</label><select id="mlP">${optProds(p0?.id)}</select>
   <div class="row" style="gap:10px;flex-wrap:wrap"><div><label>Tipo</label><select id="mlO"><option value="E">Entrada</option><option value="S">Saída</option><option value="B">Balanço (fica com este saldo)</option></select></div>
    <div><label>Depósito</label><select id="mlD">${optDeps(p0 ? depPadraoDe(p0) : '')}</select></div><div><label>Quantidade <span id="mlU"></span></label><input type="number" step="1" min="0" id="mlQ" style="width:120px"></div>
    <div><label>Custo unit. (R$)</label><input type="number" step="0.01" min="0" id="mlC" style="width:110px"></div></div>
   <label>Observação</label><input id="mlObs" style="width:100%" placeholder="Ex.: perda, quebra, ajuste, compra sem pedido">
   <p id="mlInfo" style="font-size:13px;color:var(--soft)"></p>
   <div class="row" style="margin-top:10px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="mlOk">Lançar no Bling</button></div>`);
  const info = () => { const pp = EB.prods.find(x => String(x.id) === $('#mlP').value); $('#mlU').textContent = pp ? '(' + unidCod(pp.cod) + ')' : ''; if (pp) $('#mlQ').step = /^(UN|PCT|CX)$/.test(unidCod(pp.cod)) ? '1' : 'any'; $('#mlInfo').textContent = pp ? `Saldo hoje em ${depNome($('#mlD').value)}: ${fq3(EB.saldo[pp.id]?.[$('#mlD').value] || 0)} ${unidCod(pp.cod)}` : ''; if (pp && !$('#mlC').value) $('#mlC').placeholder = custoEB(pp) ? custoEB(pp).toFixed(2) : ''; };
  $('#mlP').onchange = () => { const pp = EB.prods.find(x => String(x.id) === $('#mlP').value); $('#mlD').value = depPadraoDe(pp) || $('#mlD').value; info(); }; $('#mlD').onchange = info; info();
  $('#mlOk').onclick = async () => { const pp = EB.prods.find(x => String(x.id) === $('#mlP').value), q = +$('#mlQ').value; if (!pp || !(q >= 0) || $('#mlQ').value === '') return toast('Preencha a quantidade');
    if (/^(UN|PCT|CX)$/.test(unidCod(pp.cod)) && q > 0 && q < 1 && !confirm(`${fq3(q)} ${unidCod(pp.cod)} de ${pp.nome}? É menos de 1 unidade. Confirma?`)) return;
    $('#mlOk').disabled = true; try { await lancarEB([{ p: pp, dep: +$('#mlD').value, op: $('#mlO').value, qtd: q, custo: +$('#mlC').value || undefined, obs: $('#mlObs').value.trim() }], 'Lançamento manual'); fecharModal(); toast('Lançado no Bling'); await telaEstoque(); }
    catch (e) { $('#mlOk').disabled = false; toast(e.message); } };
}
function modalTransfEB(p) {
  const p0 = p || EB.prods[0];
  modal(`<h3 style="margin-top:0">Transferir entre depósitos</h3><label>Produto</label><select id="mtP">${optProds(p0?.id)}</select>
   <div class="row" style="gap:10px;flex-wrap:wrap"><div><label>De</label><select id="mtDe">${optDeps(EB.deps.find(d => d.padrao)?.id)}</select></div><div><label>Para</label><select id="mtPara">${optDeps(p0 ? depPadraoDe(p0) : '')}</select></div><div><label>Quantidade</label><input type="number" step="any" min="0" id="mtQ" style="width:120px"></div></div>
   <p id="mtInfo" style="font-size:13px;color:var(--soft)"></p><div class="row" style="margin-top:10px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="mtOk">Transferir</button></div>`);
  const info = () => { const pp = EB.prods.find(x => String(x.id) === $('#mtP').value); $('#mtInfo').textContent = pp ? `Saldo em ${depNome($('#mtDe').value)}: ${fq3(EB.saldo[pp.id]?.[$('#mtDe').value] || 0)} ${unidCod(pp.cod)}` : ''; };
  ['#mtP', '#mtDe'].forEach(k => $(k).onchange = info); info();
  $('#mtOk').onclick = async () => { const pp = EB.prods.find(x => String(x.id) === $('#mtP').value), q = +$('#mtQ').value; if (!(q > 0)) return toast('Preencha a quantidade'); if ($('#mtDe').value === $('#mtPara').value) return toast('Escolha depósitos diferentes');
    $('#mtOk').disabled = true; try { await lancarEB([{ p: pp, dep: +$('#mtDe').value, op: 'S', qtd: q, obs: 'transferência para ' + depNome($('#mtPara').value) }, { p: pp, dep: +$('#mtPara').value, op: 'E', qtd: q, custo: custoEB(pp) || undefined, obs: 'transferência de ' + depNome($('#mtDe').value) }], 'Transferência'); fecharModal(); toast('Transferido'); await telaEstoque(); }
    catch (e) { $('#mtOk').disabled = false; toast(e.message); } };
}
// ---------- Lançamentos ----------
function ebLanc() {
  const log = S.base.regras.est_log || [], OP = { E: ['Entrada', 'var(--t-ok)'], S: ['Saída', 'var(--t-bad)'], B: ['Balanço', 'var(--soft)'] };
  $('#ebCorpo').innerHTML = `<div class="row" style="gap:8px"><button class="btn pri" id="ebNovoL">+ Lançamento</button><button class="btn" id="ebTransf">⇄ Transferir entre depósitos</button><button class="btn" id="ebPerdaL" style="color:var(--t-bad)">⚠ Registrar perda</button><button class="btn" id="ebBonL">🎁 Saída para bonificação</button></div>
   <div class="panel" style="overflow-x:auto;margin-top:10px"><p class="psub">Lançamentos feitos pelo app (contagem, produção, compras, ajustes). Vendas e compras lançadas no Bling aparecem no estoque de cada produto lá.</p>
    ${log.length ? `<table class="dped"><tr><th>Quando</th><th>Produto</th><th>Depósito</th><th>Tipo</th><th style="text-align:right">Qtd.</th><th>Motivo</th><th>Quem</th></tr>${log.slice(0, 200).map(l => `<tr><td><small>${dstr(l.em)} ${new Date(l.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</small></td><td>${esc(l.nome)} <small style="color:var(--mute)">${esc(l.cod)}</small></td><td>${esc(l.dep)}</td><td><b style="color:${OP[l.op]?.[1]}">${OP[l.op]?.[0] || l.op}</b></td><td style="text-align:right">${fq3(l.qtd)}</td><td><small>${esc([l.motivo, l.obs].filter(Boolean).join(' · '))}</small></td><td><small>${esc(l.quem || '')}</small></td></tr>`).join('')}</table>` : '<p class="empty">Nenhum lançamento feito pelo app ainda.</p>'}</div>`;
  $('#ebNovoL').onclick = () => modalLancEB(null); $('#ebTransf').onclick = () => modalTransfEB(null); $('#ebPerdaL').onclick = () => modalPerdaEB(null); if ($('#ebBonL')) $('#ebBonL').onclick = () => modalBonifEB();
}
// ---------- Fornecedores ----------
async function tipoFornecedor() { if (EB.tipoForn !== undefined) return EB.tipoForn; const r = await finUm('/contatos/tipos').catch(() => null); const ls = Array.isArray(r) ? r : r?.data || []; EB.tipoForn = ls.find(t => /fornecedor/i.test(t.descricao))?.id || null; return EB.tipoForn; }
async function lerFornecedores(forca) { if (EB.forns && !forca) return EB.forns; const t = await tipoFornecedor(); EB.forns = t ? await finLer(`/contatos?idTipoContato=${t}&criterio=1`, 5) : []; return EB.forns; }
async function ebForn() {
  $('#ebCorpo').innerHTML = '<div class="loading">Lendo os fornecedores no Bling…</div>';
  let ls; try { ls = await lerFornecedores(); } catch (e) { return $('#ebCorpo').innerHTML = `<p style="color:var(--t-bad)">${esc(e.message)}</p>`; }
  $('#ebCorpo').innerHTML = `<div class="row"><button class="btn pri" id="ebNovoF">+ Novo fornecedor</button></div>
   <div class="panel" style="overflow-x:auto;margin-top:10px">${ls.length ? `<table class="dped"><tr><th>Fornecedor</th><th>CPF/CNPJ</th><th>Telefone</th><th></th></tr>${ls.map(f => `<tr><td><b>${esc(f.nome)}</b></td><td><small>${esc(f.numeroDocumento || '—')}</small></td><td>${esc(f.telefone || f.celular || '—')}</td><td><button class="mini" data-fpc="${f.id}">Pedido de compra</button></td></tr>`).join('')}</table>` : `<p class="empty">Nenhum contato marcado como Fornecedor no Bling${EB.tipoForn === null ? ' (o tipo "Fornecedor" não foi encontrado nos tipos de contato do Bling)' : ''}.</p>`}</div>`;
  $('#ebNovoF').onclick = () => modalFornecedor(); document.querySelectorAll('[data-fpc]').forEach(b => b.onclick = () => modalPedidoCompra({ fornecedor: +b.dataset.fpc }));
}
function modalFornecedor(depois) {
  modal(`<h3 style="margin-top:0">Novo fornecedor</h3><label>Nome / razão social</label><input id="nfN" style="width:100%">
   <div class="row" style="gap:10px;flex-wrap:wrap"><div><label>CNPJ ou CPF (só números)</label><input id="nfD" inputmode="numeric" style="width:180px"></div><div><label>Telefone</label><input id="nfT" style="width:150px"></div><div style="flex:1;min-width:180px"><label>E-mail</label><input id="nfE" style="width:100%"></div></div>
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="nfOk">Cadastrar no Bling</button></div>`);
  $('#nfOk').onclick = async () => { const nome = $('#nfN').value.trim(), doc = $('#nfD').value.replace(/\D/g, ''); if (!nome) return toast('Preencha o nome'); $('#nfOk').disabled = true;
    try { const t = await tipoFornecedor(); const r = await finEsc('POST', '/contatos', { nome, situacao: 'A', tipo: doc.length > 11 ? 'J' : 'F', ...(doc ? { numeroDocumento: doc } : {}), ...($('#nfT').value.trim() ? { telefone: $('#nfT').value.trim() } : {}), ...($('#nfE').value.trim() ? { email: $('#nfE').value.trim() } : {}), ...(t ? { tiposContato: [{ id: t }] } : {}) });
      EB.forns = null; fecharModal(); toast('Fornecedor cadastrado no Bling'); if (depois) depois(r?.data?.id || r?.id); else ebForn(); }
    catch (e) { $('#nfOk').disabled = false; toast('O Bling não aceitou: ' + msgBling(e)); } };
}
// ---------- Pedidos de compra ----------
const SIT_PC = { 0: ['Em aberto', 'var(--bg-warn)'], 1: ['Atendido', 'var(--bg-ok)'], 2: ['Cancelado', 'var(--sand)'], 3: ['Em andamento', 'var(--bg-warn)'] };
async function ebCompras() {
  $('#ebCorpo').innerHTML = '<div class="loading">Lendo os pedidos de compra no Bling…</div>';
  let ls; try { ls = await finLer('/pedidos/compras', 3); await lerFornecedores().catch(() => []); } catch (e) { return $('#ebCorpo').innerHTML = `<div class="panel"><p style="color:var(--t-bad)">${esc(e.message)}</p>${/scope|403/.test(e.message) ? '<p>Falta a permissão <b>Pedidos de compra</b> no aplicativo do Bling (Escopos) e reconectar em Regras e metas.</p>' : ''}</div>`; }
  const nomeF = c => c?.nome || EB.forns?.find(f => String(f.id) === String(c?.id))?.nome || 'Fornecedor #' + (c?.id || '?');
  ls.sort((a, b) => String(b.data).localeCompare(String(a.data)));
  $('#ebCorpo').innerHTML = `<div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn pri" id="ebNovoPC">+ Novo pedido de compra</button><button class="btn" id="ebNotaPC">📷 Lançar pela nota</button></div>
   <div class="panel" style="overflow-x:auto;margin-top:10px">${ls.length ? `<table class="dped"><tr><th>Data</th><th>Nº</th><th>Fornecedor</th><th>Previsto</th><th style="text-align:right">Total</th><th>Situação</th><th></th></tr>${ls.map(o => { const sv = +(o.situacao?.valor ?? o.situacao ?? 0); return `<tr class="lnk" data-pc="${o.id}"><td>${o.data ? dstr(o.data + 'T12:00') : '—'}</td><td>${esc(String(o.numero || ''))}</td><td>${esc(nomeF(o.fornecedor || o.contato))}</td><td>${o.dataPrevista && o.dataPrevista !== '0000-00-00' ? dstr(o.dataPrevista + 'T12:00') : '—'}</td><td style="text-align:right"><b>${brl(+o.total || +o.totalProdutos || 0)}</b></td><td><span class="badge" style="background:${SIT_PC[sv]?.[1] || 'var(--sand)'}">${SIT_PC[sv]?.[0] || sv}</span></td><td>${acoesPC(o, sv)}</td></tr>`; }).join('')}</table>` : '<p class="empty">Nenhum pedido de compra no Bling.</p>'}</div>`;
  $('#ebNovoPC').onclick = () => modalPedidoCompra({}); $('#ebNotaPC').onclick = () => modalNotaCompra();
  document.querySelectorAll('[data-pc]').forEach(tr => tr.onclick = e => { if (e.target.closest('[data-pcrec],[data-pcpag]')) return; verPedidoCompra(tr.dataset.pc); });
  document.querySelectorAll('[data-pcrec]').forEach(b => b.onclick = () => receberPedidoCompra(b.dataset.pcrec));
  document.querySelectorAll('[data-pcpag]').forEach(b => b.onclick = () => pagarPedidoCompra(b.dataset.pcpag));
}
// botões independentes: receber (enquanto falta receber) e lançar pagamento (enquanto falta pagar), juntos
function acoesPC(o, sv) { if (sv === 2) return ''; const b = [], rc = pcRecebs(o.id).length;
  if ([0, 3].includes(sv)) b.push(`<button class="mini" data-pcrec="${o.id}">📦 Receber${rc ? ' o resto' : ''}</button>`);
  const pago = pagoPC(o.id), tot = totalPC(o);
  if (!pcQuitado(o)) b.push(`<button class="mini" data-pcpag="${o.id}">💸 ${pago > 0 ? 'Pagar o resto' : 'Lançar pagamento'}</button>`);
  const inf = []; if (rc && [0, 3].includes(sv)) inf.push('recebido em parte');
  if (pcSemPagto(o.id)) inf.push('✓'); else if (pago > 0) inf.push(pago >= tot - 0.01 ? (pagosLista(o.id).every(x => x.modo === 'pago') ? '✓ pago' : '✓ lançado') : `pago ${brl(pago)} de ${brl(tot)}`);
  return `<span class="row" style="gap:6px;flex-wrap:wrap;align-items:center">${b.join('')}${inf.length ? `<small style="color:${pago >= tot - 0.01 || pcSemPagto(o.id) ? 'var(--t-ok)' : 'var(--soft)'}">${inf.join(' · ')}</small>` : ''}</span>`; }
// ---------- Pedido de compra pela nota: QR code da NFC-e (consulta pública da Sefaz) ou XML da NF-e ----------
const nrmN = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const ABREV_NF = { cond: 'condensado', choc: 'chocolate', choco: 'chocolate', acuc: 'acucar', acu: 'acucar', far: 'farinha', trig: 'trigo', marg: 'margarina', lte: 'leite', lt: 'leite', cr: 'creme', cul: 'culinario', ref: 'refinado', det: 'detergente', pap: 'papel', toal: 'toalha', ferm: 'fermento', bco: 'branco', amarg: 'amargo', gluc: 'glucose', xar: 'xarope', inv: 'invertido', manteig: 'manteiga', emb: 'embalagem', aguas: 'agua' };
const toksN = s => nrmN(s).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(t => t.length >= 2 && !/^\d/.test(t)).map(t => ABREV_NF[t] || t);
function sugerirProdNota(desc) { const dt = toksN(desc); let best = null, sc = 0;
  EB.prods.forEach(p => { if (grupoCod(p.cod) === 'Produtos para venda') return; const pt = toksN(p.nome).filter(t => t.length >= 3 && !['de', 'com', 'para'].includes(t)); if (!pt.length) return;
    const hit = pt.filter(t => dt.some(d => d.length >= 3 && (d.startsWith(t.slice(0, 5)) || t.startsWith(d.slice(0, 5))))).length, v = hit / pt.length; if (v > sc) { sc = v; best = p; } });
  return sc >= 0.5 ? best : null; }
// quanto 1 unidade da nota vale na unidade do estoque (ex.: 1 lata de 395 g = 395 G; 1 KG = 1000 G); null quando não dá para saber
function fatorNota(p, it) { const u = unidCod(p.cod), d = nrmN(it.descricao).replace(/(\d),(\d)/g, '$1.$2'), un = nrmN(it.un);
  const m = d.match(/(\d+(?:\.\d+)?)\s*(kg|kgs|g|gr|grs|l|lt|lts|ml)\b/), pk = +(d.match(/(\d{1,3})\s*x\s*\d/) || d.match(/c\/\s*(\d{1,3})\b/) || [])[1] || 1;
  const tam = m ? +m[1] * ({ kg: 1000, kgs: 1000, l: 1000, lt: 1000, lts: 1000 }[m[2]] || 1) : null; // em g ou ml
  if (u === 'G' || u === 'ML') { if (/^(kg|l|lt)$/.test(un)) return 1000; if (/^(g|gr|ml)$/.test(un)) return 1; return tam ? tam * pk : null; }
  if (u === 'KG' || u === 'L') { if (/^(kg|l|lt)$/.test(un)) return 1; return tam ? tam * pk / 1000 : null; }
  return 1; }
function lerXmlNfe(txt) { const x = new DOMParser().parseFromString(txt, 'text/xml'), g = (el, t) => el?.getElementsByTagName(t)[0]?.textContent || '';
  const emit = x.getElementsByTagName('emit')[0], ide = x.getElementsByTagName('ide')[0], tot = x.getElementsByTagName('ICMSTot')[0];
  const itens = [...x.getElementsByTagName('det')].map(d => { const pr = d.getElementsByTagName('prod')[0]; return { descricao: g(pr, 'xProd'), codigo: g(pr, 'cProd'), qtd: +g(pr, 'qCom'), un: g(pr, 'uCom'), vUnit: +g(pr, 'vUnCom'), vTotal: Math.round((+g(pr, 'vProd') - (+g(pr, 'vDesc') || 0) + (+g(pr, 'vFrete') || 0) + (+g(pr, 'vOutro') || 0)) * 100) / 100 }; });
  if (!emit || !itens.length) throw new Error('Esse arquivo não é o XML de uma NF-e');
  const dups = [...x.getElementsByTagName('dup')].map(d => ({ n: g(d, 'nDup'), venc: g(d, 'dVenc').slice(0, 10), valor: +g(d, 'vDup') })).filter(d => d.venc && d.valor > 0);
  return { fonte: 'xml', chave: (x.getElementsByTagName('infNFe')[0]?.getAttribute('Id') || '').replace(/\D/g, ''), emitente: { nome: g(emit, 'xNome'), cnpj: g(emit, 'CNPJ') || g(emit, 'CPF') }, numero: g(ide, 'nNF'), data: (g(ide, 'dhEmi') || g(ide, 'dEmi')).slice(0, 10), itens, desconto: 0, total: +g(tot, 'vNF'), dups }; }
async function lerQRFoto(file) {
  const img = await createImageBitmap(file);
  if ('BarcodeDetector' in window) { try { const r = await new BarcodeDetector({ formats: ['qr_code'] }).detect(img); if (r[0]?.rawValue) return r[0].rawValue; } catch (e) { } }
  if (!window.jsQR) await new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js'; sc.onload = ok; sc.onerror = () => no(new Error('Não carregou o leitor de QR code')); document.head.appendChild(sc); });
  for (const w of [1400, 1000, 2200, 700]) { const k = Math.min(1, w / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const cx = c.getContext('2d'); cx.drawImage(img, 0, 0, c.width, c.height); const r = window.jsQR(cx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'attemptBoth' }); if (r?.data) return r.data; }
  return null; }
async function fotoComprimida(file) { const img = await createImageBitmap(file), k = Math.min(1, 1800 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.75)); }
// conta a pagar pela nota fiscal: XML da NF-e (com as duplicatas = parcelas) ou QR code da NFC-e; fornecedor pelo CNPJ
function importarNotaConta() {
  modal(`<h3 style="margin-top:0">Importar nota fiscal para contas a pagar</h3>
   <p class="psub" style="margin-top:0"><b>Nota de fornecedor (NF-e):</b> anexe o <b>XML</b> (vem no e-mail). As parcelas e vencimentos da nota viram as parcelas da conta.<br><b>Cupom (NFC-e):</b> foto com o <b>QR code</b> ou o link dele.</p>
   <div class="row" style="gap:8px;flex-wrap:wrap"><label class="btn pri" style="margin:0;cursor:pointer">📄 XML da NF-e<input type="file" id="inXml" accept=".xml,text/xml" hidden></label><label class="btn" style="margin:0;cursor:pointer">📷 Foto do QR code<input type="file" id="inFoto" accept="image/*" capture="environment" hidden></label></div>
   <label>Ou cole o link do QR code</label><div class="row" style="gap:8px"><input id="inLink" placeholder="https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx?p=…" style="flex:1"><button class="btn" id="inLer">Ler</button></div>
   <div id="inMsg" style="margin-top:10px;font-size:13px"></div>
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button></div>`);
  const msg = (t, ruim) => { $('#inMsg').innerHTML = `<span style="color:${ruim ? 'var(--t-bad)' : 'var(--soft)'}">${t}</span>`; };
  const usar = async nota => { msg('Procurando o fornecedor pelo CNPJ…'); await finCadastros().catch(() => { });
    const ja = nota.chave && (S.base.regras.nf_contas || {})[nota.chave]; if (ja && !confirm(`Essa nota já foi importada em ${dstr(String(ja.em).slice(0, 10) + 'T12:00')} (${brl(ja.valor || 0)}). Importar de novo?`)) return msg('Nota já importada: nada foi lançado.');
    const forn = await fornecedorDaNota(nota.emitente || {}); const total = Math.round((+nota.total || nota.itens.reduce((a, i) => a + (+i.vTotal || 0), 0) - (nota.desconto || 0)) * 100) / 100;
    const cats = catsDo('pagar'), cat = cats.find(c => /insumo|mat[eé]ria|compra|mercadoria/i.test(c.descricao || c.nome || ''))?.id || '';
    const dups = (nota.dups || []).length ? nota.dups : [{ venc: nota.fonte === 'xml' ? (nota.data || hojeISO()) : hojeISO(), valor: total }];
    novaConta('pagar', { contato: forn, valor: total, parcelas: dups, doc: nota.numero ? 'NF ' + nota.numero : '', comp: nota.data || hojeISO(), hist: `NF ${nota.numero || ''} · ${nota.emitente?.nome || ''}`.trim(), cat, chave: nota.chave || (nota.emitente?.cnpj || '') + '|' + (nota.numero || ''),
      aviso: `📄 Nota ${esc(String(nota.numero || ''))} de ${esc(nota.emitente?.nome || '')} · ${nota.data ? dstr(nota.data + 'T12:00') : ''} · ${brl(total)}${(nota.dups || []).length ? ` · ${nota.dups.length} parcela(s) da nota` : ' · a nota não traz parcelas: confira o vencimento'}${forn ? '' : ' · <b style="color:var(--t-bad)">fornecedor não cadastrado: escolha ou cadastre</b>'}` }); };
  const porLink = async link => { msg('Buscando a nota na Sefaz…'); try { const r = await db.bling('nfce', { url: link }); if (r?.erro) throw new Error(r.erro); await usar(r); } catch (e) { msg('Não deu para ler pela Sefaz: ' + esc(e.message) + '. Tente de novo, ou use o XML.', true); } };
  $('#inXml').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { await usar(lerXmlNfe(await f.text())); } catch (er) { msg(esc(er.message), true); } };
  $('#inFoto').onchange = async e => { const f = e.target.files[0]; if (!f) return; msg('Procurando o QR code na foto…'); try { const q = await lerQRFoto(f); if (!q) return msg('Não achei o QR code nessa foto. Tire outra mais de perto ou cole o link.', true); if (!/[?&]p=/.test(q)) return msg('O QR code lido não é de NFC-e: ' + esc(q.slice(0, 80)), true); porLink(q); } catch (er) { msg(esc(er.message), true); } };
  $('#inLer').onclick = () => { const l = $('#inLink').value.trim(); if (!l) return toast('Cole o link do QR code'); porLink(l); };
}
function modalNotaCompra() {
  let foto = null;
  modal(`<h3 style="margin-top:0">Lançar compra pela nota</h3>
   <p class="psub" style="margin-top:0"><b>Cupom de supermercado (NFC-e):</b> tire uma foto com o <b>QR code inteiro e nítido</b>. Os itens vêm da consulta oficial da Sefaz.<br><b>Nota de fornecedor (NF-e):</b> anexe o <b>XML</b> que vem no e-mail (e, se quiser, a foto da nota).</p>
   <div class="row" style="gap:8px;flex-wrap:wrap"><label class="btn pri" style="margin:0;cursor:pointer">📷 Foto da nota<input type="file" id="nfFoto" accept="image/*" capture="environment" hidden></label><label class="btn" style="margin:0;cursor:pointer">📄 XML da NF-e<input type="file" id="nfXml" accept=".xml,text/xml" hidden></label></div>
   <label>Ou cole o link do QR code</label><div class="row" style="gap:8px"><input id="nfLink" placeholder="https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx?p=…" style="flex:1"><button class="btn" id="nfLer">Ler</button></div>
   <div id="nfMsg" style="margin-top:10px;font-size:13px"></div>
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button></div>`);
  const msg = (t, ruim) => { $('#nfMsg').innerHTML = `<span style="color:${ruim ? 'var(--t-bad)' : 'var(--soft)'}">${t}</span>`; };
  const porLink = async link => { msg('Buscando a nota na Sefaz…'); try { const r = await db.bling('nfce', { url: link }); if (r?.erro) throw new Error(r.erro); revisarNota(r, foto); } catch (e) { msg('Não deu para ler pela Sefaz: ' + esc(e.message) + '. Tente de novo, ou use o XML.', true); } };
  $('#nfFoto').onchange = async e => { const f = e.target.files[0]; if (!f) return; msg('Procurando o QR code na foto…');
    try { foto = await fotoComprimida(f); const q = await lerQRFoto(f); if (!q) return msg('Não achei o QR code nessa foto. Tire outra mais de perto, com o QR inteiro e sem reflexo, ou cole o link. A foto fica guardada para o pedido.', true);
      if (!/[?&]p=/.test(q)) return msg('O QR code lido não é de NFC-e: ' + esc(q.slice(0, 80)), true); porLink(q); } catch (er) { msg(esc(er.message), true); } };
  $('#nfXml').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { revisarNota(lerXmlNfe(await f.text()), foto); } catch (er) { msg(esc(er.message), true); } };
  $('#nfLer').onclick = () => { const l = $('#nfLink').value.trim(); if (!l) return toast('Cole o link do QR code'); porLink(l); };
}
// fornecedor da nota: procura pelo CNPJ; se não tiver, pergunta se cadastra (com o endereço da consulta pública de CNPJ)
async function fornecedorDaNota(em) {
  const doc = String(em.cnpj || '').replace(/\D/g, ''); await lerFornecedores().catch(() => []);
  let f = (EB.forns || []).find(x => String(x.numeroDocumento || '').replace(/\D/g, '') === doc);
  if (!f && doc) { const r = await finUm('/contatos?numeroDocumento=' + doc).catch(() => null); const ls = Array.isArray(r) ? r : r?.data || []; f = ls[0] || null; }
  if (f) return { id: f.id, nome: f.nome };
  return new Promise(ok => {
    modal(`<h3 style="margin-top:0">Fornecedor novo</h3><p><b>${esc(em.nome || 'Sem nome')}</b><br><small>CNPJ ${esc(doc.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5'))}</small></p><p>Esse CNPJ não está cadastrado no Bling. Quer cadastrar como fornecedor?</p>
     <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" id="nfFNao">Agora não</button><button class="btn pri" id="nfFSim">Cadastrar no Bling</button></div>`);
    $('#nfFNao').onclick = () => ok(null);
    $('#nfFSim').onclick = async () => { $('#nfFSim').disabled = true; $('#nfFSim').textContent = 'Cadastrando…';
      let end = {}; try { const b = await (await fetch('https://brasilapi.com.br/api/cnpj/v1/' + doc)).json(); if (b?.cnpj) end = { endereco: { geral: { endereco: [b.descricao_tipo_de_logradouro, b.logradouro].filter(Boolean).join(' '), numero: b.numero || '', complemento: b.complemento || '', bairro: b.bairro || '', cep: String(b.cep || '').replace(/\D/g, ''), municipio: b.municipio || '', uf: b.uf || '' } }, ...(b.nome_fantasia ? { fantasia: b.nome_fantasia } : {}) }; } catch (e) { }
      try { const t = await tipoFornecedor(), r = await finEsc('POST', '/contatos', { nome: em.nome || 'Fornecedor ' + doc, situacao: 'A', tipo: doc.length === 11 ? 'F' : 'J', numeroDocumento: doc, ...end, ...(t ? { tiposContato: [{ id: t }] } : {}) });
        const id = r?.data?.id; if (!id) throw new Error('o Bling não devolveu o cadastro'); EB.forns = null; await lerFornecedores(true).catch(() => { }); toast((em.nome || 'Fornecedor') + ' cadastrado no Bling'); ok({ id, nome: em.nome }); }
      catch (e) { toast('O Bling não aceitou: ' + msgBling(e)); ok(null); } };
  });
}
// entrada no estoque de um pedido de compra: o Bling lança no depósito padrão, o app transfere cada item para o depósito dele e marca Atendido
async function darEntradaPC(id, numero, linhas) {
  await finEsc('POST', `/pedidos/compras/${id}/lancar-estoque`, {}); const padrao = EB.deps.find(d => d.padrao)?.id;
  const tr = linhas.filter(x => x.p && x.qtd > 0 && x.dep && padrao && +x.dep !== +padrao);
  if (tr.length) await db.bling('lancar_estoque', { itens: tr.flatMap(x => [{ id: x.p.id, deposito: +padrao, quantidade: x.qtd, operacao: 'S', obs: `transferência para ${depNome(x.dep)} (pedido de compra ${numero || ''})` }, { id: x.p.id, deposito: +x.dep, quantidade: x.qtd, operacao: 'E', custo: x.valor || undefined, obs: `transferência do ${depNome(padrao)} (pedido de compra ${numero || ''})` }]) });
  const sits = await finUm('/situacoes/modulos').then(ms => (Array.isArray(ms) ? ms : ms?.data || []).find(m => /compra/i.test(m.nome + m.descricao))).then(m => m ? finUm('/situacoes/modulos/' + m.id) : []).catch(() => []);
  const atend = (Array.isArray(sits) ? sits : sits?.data || []).find(x => /atendid/i.test(x.nome))?.id || 31; await finEsc('PATCH', `/pedidos/compras/${id}/situacoes/${atend}`, {}).catch(() => { });
  const log = [...linhas.filter(x => x.p && x.qtd > 0).map(x => ({ em: new Date().toISOString(), quem: S.eu?.nome || '', cod: x.p.cod, nome: x.p.nome, dep: depNome(x.dep || padrao), op: 'E', qtd: x.qtd, motivo: 'Pedido de compra ' + (numero || ''), obs: '' })), ...(S.base.regras.est_log || [])].slice(0, 500);
  await db.salvarRegra('est_log', log).catch(() => { }); S.base.regras.est_log = log; EB.ts = 0;
}
async function revisarNota(nota, foto) {
  modal('<div class="loading">Conferindo fornecedor e produtos…</div>'); try { await carregarEB(); await finCadastros().catch(() => { }); } catch (e) { }
  const forn = await fornecedorDaNota(nota.emitente || {}); const doc = String(nota.emitente?.cnpj || '').replace(/\D/g, ''), dePara = S.base.regras.nf_depara || {}, chaveIt = it => doc + '|' + (it.codigo || nrmN(it.descricao));
  const ls = nota.itens.map(it => { const mem = dePara[chaveIt(it)]; let p = mem?.cod === 'x' ? null : EB.prods.find(x => x.cod === mem?.cod) || (mem ? null : sugerirProdNota(it.descricao)); const fat = mem?.fator || (p ? fatorNota(p, it) : null);
    return { it, ign: mem?.cod === 'x', p, fat, qtd: p && fat ? Math.round(it.qtd * fat * 1000) / 1000 : '', dep: p ? depPadraoDe(p) : '', memo: !!mem }; });
  const opP = sel => `<option value="">— escolha o produto —</option><option value="x" ${sel === 'x' ? 'selected' : ''}>✕ não é estoque (ignorar)</option>${EB.prods.filter(p => grupoCod(p.cod) !== 'Produtos para venda').map(p => `<option value="${p.id}" ${String(sel) === String(p.id) ? 'selected' : ''}>${esc(p.cod + ' · ' + p.nome)} (${unidCod(p.cod)})</option>`).join('')}`;
  const somaItens = () => ls.filter(x => !x.ign).reduce((a, x) => a + x.it.vTotal, 0);
  const pcFake = { id: 'novo', numero: nota.numero, total: Math.max(0, somaItens() - (nota.desconto || 0)), fornecedor: { id: forn?.id }, data: nota.data };
  modal(`<h3 style="margin-top:0">Nota ${esc(String(nota.numero || ''))} · ${esc(forn?.nome || nota.emitente?.nome || '')}</h3>
   <p class="psub" style="margin-top:0">${nota.data ? dstr(nota.data + 'T12:00') : ''} · total da nota <b>${brl(nota.total || 0)}</b>${nota.desconto ? ` · desconto ${brl(nota.desconto)}` : ''} · ${nota.fonte === 'xml' ? 'lida do XML' : 'lida da Sefaz (QR code)'}${foto ? ' · 📎 foto anexada' : ''}${forn ? '' : ' · <b style="color:var(--t-bad)">sem fornecedor cadastrado</b>'}</p>
   <div style="overflow-x:auto"><table class="dped"><tr><th>Na nota</th><th style="text-align:right">Valor</th><th>Produto no estoque</th><th>Qtd. no estoque</th><th>Depósito</th></tr>
    ${ls.map((x, k) => `<tr data-k="${k}"><td><small>${esc(x.it.descricao)}</small><br><small style="color:var(--mute)">${fq3(x.it.qtd)} ${esc(x.it.un || '')} × ${brl(x.it.vUnit || 0)}${x.memo ? ' · ✓ lembrado' : ''}</small></td><td style="text-align:right">${brl(x.it.vTotal)}</td>
     <td><select class="nfP" style="min-width:240px;max-width:100%">${opP(x.ign ? 'x' : x.p?.id || '')}</select></td><td><input type="number" step="any" min="0" class="nfQ" value="${x.qtd}" style="width:100px"> <small class="nfU">${x.p ? unidCod(x.p.cod) : ''}</small>${x.p && !x.fat ? '<br><small style="color:var(--car-d)">confira a quantidade</small>' : ''}</td>
     <td><select class="nfD"><option value="">—</option>${optDeps(x.dep)}</select></td></tr>`).join('')}</table></div>
   <p id="nfSoma" style="text-align:right;margin:6px 0"></p>
   <label class="chkcomp"><input type="checkbox" id="nfRec" checked> Dar entrada no estoque agora (cada item no depósito escolhido)</label>
   ${blocoPagtoPC(pcFake)}
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="nfOk" ${forn ? '' : 'disabled title="Cadastre o fornecedor"'}>Lançar no Bling</button></div>`, true);
  ligarPagtoPC(); if (nota.data) $('#pgD').value = nota.data;
  const soma = () => { const t = Math.max(0, somaItens() - (nota.desconto || 0)), ign = ls.filter(x => x.ign).reduce((a, x) => a + x.it.vTotal, 0);
    $('#nfSoma').innerHTML = `Pedido de compra: <b>${brl(t)}</b>${ign ? ` · ignorados ${brl(ign)}` : ''}${Math.abs(t + ign - (nota.total || 0)) > 0.05 && nota.total ? ` · <span style="color:var(--car-d)">a nota diz ${brl(nota.total)}</span>` : ''}`; if ($('#pgV')) $('#pgV').value = (t + 0).toFixed(2); };
  document.querySelectorAll('#modalBox tr[data-k]').forEach(tr => { const x = ls[+tr.dataset.k];
    tr.querySelector('.nfP').onchange = e => { const v = e.target.value; x.ign = v === 'x'; x.p = x.ign ? null : EB.prods.find(p => String(p.id) === v) || null; x.fat = x.p ? fatorNota(x.p, x.it) : null;
      tr.querySelector('.nfQ').value = x.p && x.fat ? Math.round(x.it.qtd * x.fat * 1000) / 1000 : ''; tr.querySelector('.nfU').textContent = x.p ? unidCod(x.p.cod) : ''; if (x.p) tr.querySelector('.nfD').value = depPadraoDe(x.p) || ''; soma(); };
    tr.querySelector('.nfQ').oninput = e => { x.qtd = +e.target.value || 0; }; tr.querySelector('.nfD').onchange = e => { x.dep = e.target.value; }; });
  soma();
  $('#nfOk').onclick = async () => {
    document.querySelectorAll('#modalBox tr[data-k]').forEach(tr => { const x = ls[+tr.dataset.k]; x.qtd = +tr.querySelector('.nfQ').value || 0; x.dep = tr.querySelector('.nfD').value; });
    const usa = ls.filter(x => !x.ign), sem = usa.filter(x => !x.p || !(x.qtd > 0)); if (sem.length) return toast(`Escolha o produto e a quantidade de ${sem.length} item(ns), ou marque "não é estoque"`);
    const rec = $('#nfRec').checked; if (rec && usa.some(x => !x.dep)) return toast('Escolha o depósito de cada item (ou desmarque a entrada no estoque)');
    let pg; try { pg = lerPagtoPC(); } catch (e) { return toast(e.message); } $('#nfOk').disabled = true; $('#nfOk').textContent = 'Lançando…';
    // memória: o que cada descrição desse fornecedor é no estoque (e quanto vale 1 unidade da nota)
    const mem = { ...(S.base.regras.nf_depara || {}) }; ls.forEach(x => { mem[chaveIt(x.it)] = x.ign ? { cod: 'x' } : { cod: x.p.cod, fator: x.it.qtd ? Math.round(x.qtd / x.it.qtd * 1e6) / 1e6 : 1 }; });
    db.salvarRegra('nf_depara', mem).then(() => S.base.regras.nf_depara = mem).catch(() => { });
    const itens = usa.map(x => ({ p: x.p, qtd: x.qtd, valor: Math.round(x.it.vTotal / x.qtd * 1e6) / 1e6, dep: x.dep }));
    const corpo = { data: nota.data || hojeISO(), fornecedor: { id: +forn.id }, situacao: { valor: 0 }, observacoes: `NF ${nota.numero || ''}${nota.chave ? ' · chave ' + nota.chave : ''}`.trim(), ...(nota.desconto ? { desconto: { valor: nota.desconto, unidade: 'REAL' } } : {}),
      itens: itens.map(x => ({ produto: { id: x.p.id, codigo: x.p.cod }, descricao: x.p.nome, codigoFornecedor: '', unidade: unidCod(x.p.cod), quantidade: x.qtd, valor: x.valor })) };
    let pcId, numero; try { const r = await finEsc('POST', '/pedidos/compras', corpo); pcId = r?.data?.id; numero = r?.data?.numero; if (!pcId) throw new Error('o Bling não devolveu o pedido'); }
    catch (e) { $('#nfOk').disabled = false; $('#nfOk').textContent = 'Lançar no Bling'; return toast('O Bling não aceitou: ' + msgBling(e)); }
    const avisos = [];
    if (foto) { try { const cam = await db.enviarFotoNota(`pc/${pcId}.jpg`, foto); const t = { ...(S.base.regras.pc_notas || {}), [pcId]: { foto: cam, numero: nota.numero, chave: nota.chave, em: new Date().toISOString() } }; await db.salvarRegra('pc_notas', t); S.base.regras.pc_notas = t; } catch (e) { avisos.push('A foto não foi guardada: ' + e.message + (/bucket|not found/i.test(e.message) ? ' (rode o arquivo 036_notas_compra.sql no Supabase)' : '')); } }
    if (rec) { try { await darEntradaPC(pcId, numero, itens); } catch (e) { avisos.push('O pedido foi criado, mas a entrada no estoque falhou: ' + msgBling(e) + '. Use Receber no pedido.'); } }
    try { if (pg.modo === 'nada') await registrarPagoPC(pcId, { modo: 'nada' }); else await lancarPagtoPC({ id: pcId, numero, data: corpo.data, fornecedor: { id: +forn.id }, total: Math.round((itens.reduce((t, x) => t + x.qtd * x.valor, 0) - (nota.desconto || 0)) * 100) / 100 }, pg); } catch (e) { avisos.push(e.message); }
    fecharModal(); toast(`Pedido de compra ${numero || ''} lançado${rec ? ' e recebido' : ''}`); if (avisos.length) setTimeout(() => alert(avisos.join('\n\n')), 300); EB.tab = 'compras'; desenharEB(); };
}
async function modalPedidoCompra(pre) {
  modal('<div class="loading">Carregando fornecedores…</div>'); try { await lerFornecedores(); await carregarEB(); } catch (e) { }
  const linhas = pre.itens?.length ? pre.itens : [{ id: '', qtd: '', valor: '' }];
  const linha = (it, k) => `<tr data-k="${k}"><td><select class="pcP" style="min-width:340px;max-width:100%"><option value="">— produto —</option>${optProds(it.id)}</select></td><td><input type="number" step="any" min="0" class="pcQ" value="${it.qtd ?? ''}" style="width:90px"></td><td><input type="number" step="any" min="0" class="pcV" value="${it.valor ?? ''}" style="width:90px"></td><td class="pcT" style="text-align:right"></td><td><button class="mini pcX">✕</button></td></tr>`;
  const ed = pre.editar || null; // editar um pedido que já está no Bling
  modal(`<h3 style="margin-top:0">${ed ? `Editar pedido de compra ${esc(String(ed.numero || ''))}` : 'Novo pedido de compra'}</h3>${ed?.aviso ? `<div class="esteira" style="margin:0 0 10px;border-color:var(--car)">${ed.aviso}</div>` : ''}
   <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end"><div style="flex:1;min-width:220px"><label>Fornecedor</label><select id="pcF" style="width:100%"><option value="">— escolha —</option>${(EB.forns || []).map(f => `<option value="${f.id}" ${String(pre.fornecedor) === String(f.id) ? 'selected' : ''}>${esc(f.nome)}</option>`).join('')}</select></div><button class="btn" id="pcNovoF">+ fornecedor</button>
    <div><label>Data</label><input type="date" id="pcD" value="${pre.data || hojeISO()}"></div><div><label>Previsão de entrega</label><input type="date" id="pcPrev" value="${pre.prev || ''}"></div></div>
   <div style="overflow-x:auto"><table class="dped" style="margin-top:8px"><tr><th>Produto</th><th>Quantidade</th><th>Valor unit. (R$)</th><th style="text-align:right">Total</th><th></th></tr><tbody id="pcItens">${linhas.map(linha).join('')}</tbody></table></div>
   <button class="mini" id="pcAdd">+ item</button><div style="text-align:right;font-weight:700;margin-top:6px" id="pcTot"></div>
   <label>Observações</label><input id="pcObs" style="width:100%" value="${esc(pre.obs || '')}">
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="pcOk">${ed ? 'Salvar alterações no Bling' : 'Criar no Bling'}</button></div>`);
  const tot = () => { let t = 0; document.querySelectorAll('#pcItens tr').forEach(tr => { const v = (+tr.querySelector('.pcQ').value || 0) * (+tr.querySelector('.pcV').value || 0); t += v; tr.querySelector('.pcT').textContent = v ? brl(v) : ''; }); $('#pcTot').textContent = 'Total: ' + brl(t); };
  const ligar = () => { document.querySelectorAll('#pcItens input').forEach(i => i.oninput = tot); document.querySelectorAll('#pcItens .pcP').forEach(sel => sel.onchange = () => { const tr = sel.closest('tr'), pp = EB.prods.find(p => String(p.id) === sel.value); if (pp && !tr.querySelector('.pcV').value && custoEB(pp)) tr.querySelector('.pcV').value = custoEB(pp).toFixed(2); tot(); });
    document.querySelectorAll('#pcItens .pcX').forEach(b => b.onclick = () => { b.closest('tr').remove(); tot(); }); tot(); };
  $('#pcAdd').onclick = () => { $('#pcItens').insertAdjacentHTML('beforeend', linha({}, Date.now())); ligar(); }; ligar();
  $('#pcNovoF').onclick = () => modalFornecedor(id => modalPedidoCompra({ ...pre, fornecedor: id }));
  if (ed) $('#modalBox').querySelector('.row:last-child').insertAdjacentHTML('afterbegin', `<button class="btn" id="pcVolta" style="margin-right:auto">← Voltar ao pedido</button>`), $('#pcVolta').onclick = () => verPedidoCompra(ed.id);
  $('#pcOk').onclick = async () => { const forn = +$('#pcF').value; if (!forn) return toast('Escolha o fornecedor');
    const itens = [...document.querySelectorAll('#pcItens tr')].map(tr => ({ p: EB.prods.find(p => String(p.id) === tr.querySelector('.pcP').value), q: +tr.querySelector('.pcQ').value, v: +tr.querySelector('.pcV').value || 0 })).filter(x => x.p && x.q > 0);
    if (!itens.length) return toast('Adicione pelo menos um produto com quantidade'); $('#pcOk').disabled = true;
    const corpo = { data: $('#pcD').value, ...($('#pcPrev').value ? { dataPrevista: $('#pcPrev').value } : {}), fornecedor: { id: forn }, situacao: { valor: ed ? ed.situacao : 0 }, ...(ed?.numero ? { numero: ed.numero } : {}), observacoes: $('#pcObs').value.trim(), itens: itens.map(x => ({ produto: { id: x.p.id, codigo: x.p.cod }, descricao: x.p.nome, codigoFornecedor: '', unidade: unidCod(x.p.cod), quantidade: x.q, valor: Math.round(x.v * 1e6) / 1e6 })) };
    if (ed) { try { await finEsc('PUT', '/pedidos/compras/' + ed.id, corpo); toast('Pedido de compra atualizado no Bling'); verPedidoCompra(ed.id); ebCompras(); } catch (e) { $('#pcOk').disabled = false; toast('O Bling não aceitou: ' + msgBling(e)); } return; }
    try { await finEsc('POST', '/pedidos/compras', corpo); fecharModal(); toast('Pedido de compra criado no Bling'); EB.tab = 'compras'; desenharEB(); }
    catch (e) { $('#pcOk').disabled = false; toast('O Bling não aceitou: ' + msgBling(e)); } };
}
async function verPedidoCompra(id) {
  modal('<div class="loading">Abrindo o pedido de compra…</div>'); let o; try { o = await finUm('/pedidos/compras/' + id); } catch (e) { fecharModal(); return erro(e); }
  const sv = +(o.situacao?.valor ?? 0), nomeF = EB.forns?.find(f => String(f.id) === String(o.fornecedor?.id))?.nome || o.fornecedor?.nome || '';
  modal(`<h3 style="margin-top:0">Pedido de compra ${esc(String(o.numero || ''))} · ${esc(nomeF)}</h3><p style="margin:0;color:var(--soft)">${o.data ? dstr(o.data + 'T12:00') : ''} · <span class="badge" style="background:${SIT_PC[sv]?.[1]}">${SIT_PC[sv]?.[0] || sv}</span></p>
   <table class="dped" style="margin-top:8px"><tr><th>Produto</th><th style="text-align:right">Qtd.</th><th style="text-align:right">Valor</th><th style="text-align:right">Total</th></tr>${(o.itens || []).map(i => `<tr><td>${esc(i.descricao || i.produto?.codigo || '')}</td><td style="text-align:right">${fq3(+i.quantidade)}</td><td style="text-align:right">${brl(+i.valor)}</td><td style="text-align:right">${brl(+i.quantidade * +i.valor)}</td></tr>`).join('')}
   <tr style="font-weight:700"><td>Total</td><td></td><td></td><td style="text-align:right">${brl(+o.total || 0)}</td></tr></table>${o.observacoes ? `<p style="font-size:13px;color:var(--soft)">${esc(o.observacoes)}</p>` : ''}
   <div class="row" style="margin-top:12px;justify-content:space-between"><span class="row" style="gap:6px">${[0, 3].includes(sv) ? `<button class="btn car" id="vpcRec">📦 ${pcRecebs(id).length ? 'Receber o resto' : 'Receber (dar entrada no estoque)'}</button>` : ''}${sv !== 2 && !pcQuitado(o) ? `<button class="btn" id="vpcPag">💸 ${pagoPC(id) > 0 ? 'Pagar o resto' : 'Lançar pagamento'}</button>` : ''}${sv !== 2 ? `<button class="btn" id="vpcEd">✏️ Editar</button>` : ''}${[0, 3].includes(sv) && !pcRecebs(id).length ? `<button class="btn" id="vpcDel" style="color:var(--t-bad)">🗑 Excluir</button>` : ''}</span><button class="btn pri" onclick="fecharModal()">Fechar</button></div>`);
  const nf = (S.base.regras.pc_notas || {})[id]; if (nf?.foto) { $('#modalBox').insertAdjacentHTML('beforeend', `<p style="margin:8px 0 0"><a href="#" id="vpcFoto">📎 Ver a foto da nota${nf.numero ? ' nº ' + esc(String(nf.numero)) : ''}</a></p>`);
    $('#vpcFoto').onclick = async e => { e.preventDefault(); try { window.open(await db.linkFotoNota(nf.foto), '_blank'); } catch (er) { toast('Não abriu a foto: ' + er.message); } }; }
  if ($('#vpcRec')) $('#vpcRec').onclick = () => receberPedidoCompra(id);
  if ($('#vpcEd')) $('#vpcEd').onclick = () => { const rec = pcRecebs(id).length || sv === 1, pg = pagoPC(id) > 0;
    const aviso = [rec && '📦 Este pedido já teve entrada no estoque: mudar quantidades aqui <b>não</b> mexe no estoque (ajuste em Lançamentos se precisar).', pg && '💸 Já tem pagamento lançado: se o total mudar, confira o pagamento/conta a pagar.'].filter(Boolean).join('<br>');
    modalPedidoCompra({ fornecedor: o.fornecedor?.id, data: o.data, prev: o.dataPrevista && !/^0000/.test(o.dataPrevista) ? o.dataPrevista : '', obs: o.observacoes || '',
      itens: (o.itens || []).map(i => ({ id: i.produto?.id || '', qtd: +i.quantidade, valor: +i.valor })), editar: { id, numero: o.numero, situacao: sv, aviso } }); };
  if ($('#vpcPag')) $('#vpcPag').onclick = () => pagarPedidoCompra(id);
  const rcs = pcRecebs(id), pgs = pagosLista(id).filter(x => x.modo !== 'nada');
  if (rcs.length || pgs.length) $('#modalBox').insertAdjacentHTML('beforeend', `<div style="margin-top:10px;font-size:13px;color:var(--soft)">${rcs.map(r => `📦 Recebido em ${dstr(String(r.data || r.em).slice(0, 10) + 'T12:00')}: ${Object.values(r.itens || {}).reduce((a, q) => a + q, 0).toLocaleString('pt-BR')} un. no ${esc(depNome(r.dep))}`).join('<br>')}${rcs.length && pgs.length ? '<br>' : ''}${pgs.map(x => `💸 ${x.modo === 'pago' ? 'Pago' : 'Conta a pagar'} ${brl(+x.valor || 0)}${x.data ? ' em ' + dstr(String(x.data).slice(0, 10) + 'T12:00') : ''}`).join('<br>')}${pgs.length ? `<br><b>Falta pagar ${brl(saldoPC(o))}</b>` : ''}</div>`);
  if ($('#vpcDel')) $('#vpcDel').onclick = async () => { if (!confirm(`Excluir o pedido de compra ${o.numero || ''} no Bling? Não dá para desfazer.`)) return; try { await finEsc('DELETE', '/pedidos/compras/' + id); fecharModal(); toast('Pedido de compra excluído'); ebCompras(); } catch (e) { toast('O Bling não excluiu: ' + msgBling(e)); } };
}
// receber = lançar a entrada no estoque (no depósito de cada grupo) e marcar o pedido como Atendido
// financeiro do pedido de compra: cria a conta a pagar do fornecedor e, se já foi pago, dá baixa (sai em Caixas e bancos)
const pcPagos = () => S.base.regras.pc_pagos || {};
// pagamentos do pedido de compra: vários lançamentos (pagamento parcial); registros antigos (um só) viram lista de 1
const pagosLista = id => { const v = pcPagos()[id]; if (!v) return []; return Array.isArray(v.lista) ? v.lista : [v]; };
const pagoPC = id => Math.round(pagosLista(id).filter(x => x.modo === 'pago' || x.modo === 'aberto').reduce((a, x) => a + (+x.valor || 0), 0) * 100) / 100;
const pcSemPagto = id => pagosLista(id).some(x => x.modo === 'nada');
const saldoPC = o => Math.max(0, Math.round((totalPC(o) - pagoPC(o.id)) * 100) / 100);
const pcQuitado = o => pcSemPagto(o.id) || (pagosLista(o.id).length > 0 && saldoPC(o) < 0.01);
async function registrarPagoPC(id, item) { const lista = [...pagosLista(id), { ...item, em: new Date().toISOString() }];
  const t = { ...pcPagos(), [id]: { lista, modo: item.modo, valor: Math.round(lista.filter(x => x.modo !== 'nada').reduce((a, x) => a + (+x.valor || 0), 0) * 100) / 100, em: new Date().toISOString() } };
  S.base.regras.pc_pagos = t; await db.salvarRegra('pc_pagos', t).catch(() => { }); }
// recebimentos do pedido de compra (recebimento parcial): { [pedido]: [{ em, dep, itens: { [produto]: qtd } }] }
const pcRecebs = id => (S.base.regras.pc_recebidos || {})[id] || [];
const recebidoPC = (id, prod) => pcRecebs(id).reduce((a, r) => a + (+r.itens?.[prod] || 0), 0);
async function idSituacaoPC(re, padrao) { const sits = await finUm('/situacoes/modulos').then(ms => (Array.isArray(ms) ? ms : ms?.data || []).find(m => /compra/i.test(m.nome + m.descricao))).then(m => m ? finUm('/situacoes/modulos/' + m.id) : []).catch(() => []);
  return (Array.isArray(sits) ? sits : sits?.data || []).find(x => re.test(x.nome))?.id || padrao; }
const totalPC = o => +o.total || +o.totalProdutos || (o.itens || []).reduce((a, i) => a + (+i.quantidade || 0) * (+i.valor || 0), 0);
function blocoPagtoPC(o, modoPadrao) {
  const pago = pagoPC(o.id), saldo = saldoPC(o), mp = modoPadrao || 'pago';
  const cats = catsDo('pagar'), catSug = cats.find(c => /insumo|mat[eé]ria|compra|mercadoria/i.test(c.descricao || c.nome || ''))?.id || '';
  return `<div style="margin-top:12px;padding:10px;border:1px solid var(--line);border-radius:10px"><b>💸 Pagamento</b>${pago > 0 ? `<div style="font-size:13px;color:var(--soft);margin-top:4px">Total ${brl(totalPC(o))} · já lançado ${brl(pago)} · <b>falta ${brl(saldo)}</b>. Pode lançar só uma parte: o resto continua a pagar.</div>` : `<div style="font-size:13px;color:var(--soft);margin-top:4px">Pode lançar só uma parte (ex.: sinal de 50%): o resto continua a pagar.</div>`}
   <div class="row" style="gap:12px;flex-wrap:wrap;margin-top:6px">${[['pago', 'Já paguei (sai em Caixas e bancos)'], ['aberto', 'Fica a pagar (conta em aberto)'], ['nada', 'Não lançar (já lancei)']].map(([v, t], k) => `<label class="chkcomp" style="margin:0"><input type="radio" name="pgM" value="${v}" ${v === mp ? 'checked' : ''}> ${t}</label>`).join('')}</div>
   <div class="row pgCampos" style="gap:10px;flex-wrap:wrap"><div><label>Valor (R$)</label><input type="number" step="0.01" min="0" id="pgV" value="${(pago > 0 ? saldo : totalPC(o)).toFixed(2)}" style="width:110px"></div><div><label id="pgDl">Data do pagamento</label><input type="date" id="pgD" value="${hojeISO()}"></div>
    <div style="flex:1;min-width:160px"><label>Conta financeira</label><select id="pgC">${opcoes(FIN.contas || [], '', '— escolha —')}</select></div>
    <div style="flex:1;min-width:140px"><label>Forma</label><select id="pgF">${opcoes(formasAtivas(), '', '— forma —')}</select></div>
    <div style="flex:1;min-width:200px"><label>Categoria</label><select id="pgCat">${opcoes(cats, catSug, '— sem categoria —')}</select></div></div>
   <div id="pgPartes" class="pgCampos"></div>
   <div class="pgCampos pgSoPago" style="margin-top:6px"><button class="mini" type="button" id="pgMaisP">+ pagar parte com outra conta/forma</button> <small id="pgSomaP" style="color:var(--soft)"></small></div>
   <div id="pgResto" data-saldo="${(pago > 0 ? saldo : totalPC(o)).toFixed(2)}" class="row" style="gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px" hidden><label class="chkcomp" style="margin:0"><input type="checkbox" id="pgRestoOn" checked> Lançar o que falta (<b id="pgRestoV"></b>) em Contas a pagar, vencendo em</label><input type="date" id="pgVR" value="${o.dataPrevista && o.dataPrevista !== '0000-00-00' && o.dataPrevista >= hojeISO() ? o.dataPrevista : isoDe(new Date(Date.now() + 7 * DIA))}"></div></div>`;
}
// pagamento dividido: cada parte sai de uma conta (Caixa, PagBank…) e forma diferentes, e vira um lançamento próprio em Caixas e bancos
const valorPartes = () => [...document.querySelectorAll('#pgPartes .pgParte')].reduce((a, r) => a + (+r.querySelector('.ppV').value || 0), 0);
function ligarPagtoPC() { const muda = () => { const m = document.querySelector('[name=pgM]:checked')?.value; document.querySelectorAll('.pgCampos').forEach(el => el.style.display = m === 'nada' ? 'none' : ''); document.querySelectorAll('.pgSoPago').forEach(el => el.style.display = m === 'pago' ? '' : 'none'); if (m !== 'pago' && $('#pgPartes')) $('#pgPartes').innerHTML = ''; $('#pgDl').textContent = m === 'aberto' ? 'Vencimento' : 'Data do pagamento';
    const nP = document.querySelectorAll('#pgPartes .pgParte').length, totP = Math.round(((+$('#pgV').value || 0) + valorPartes()) * 100) / 100; if ($('#pgSomaP')) $('#pgSomaP').innerHTML = nP ? `Total pago: <b>${brl(totP)}</b> em ${nP + 1} partes` : '';
    // pagamento parcial: o que falta vira conta a pagar em aberto
    const bx = $('#pgResto'); if (bx) { const falta = Math.round((+bx.dataset.saldo - (+$('#pgV').value || 0) - valorPartes()) * 100) / 100; bx.hidden = !(m === 'pago' && falta > 0.009 && +$('#pgV').value > 0); $('#pgRestoV').textContent = brl(Math.max(0, falta)); } };
  document.querySelectorAll('[name=pgM]').forEach(r => r.onchange = muda); if ($('#pgV')) $('#pgV').addEventListener('input', muda);
  if ($('#pgMaisP')) $('#pgMaisP').onclick = () => { const v = $('#pgV'), metade = Math.round((+v.value || 0) / 2 * 100) / 100;
    if (!document.querySelector('#pgPartes .pgParte') && metade > 0) v.value = (Math.round(((+v.value || 0) - metade) * 100) / 100).toFixed(2);
    $('#pgPartes').insertAdjacentHTML('beforeend', `<div class="row pgParte" style="gap:10px;flex-wrap:wrap;align-items:flex-end;margin-top:6px;padding-top:6px;border-top:1px dashed var(--line)"><div><label>Valor (R$)</label><input type="number" step="0.01" min="0" class="ppV" value="${document.querySelector('#pgPartes .pgParte') ? '' : metade.toFixed(2)}" style="width:110px"></div>
      <div style="flex:1;min-width:160px"><label>Conta financeira</label><select class="ppC">${opcoes(FIN.contas || [], '', '— escolha —')}</select></div><div style="flex:1;min-width:140px"><label>Forma</label><select class="ppF">${opcoes(formasAtivas(), '', '— forma —')}</select></div><button class="mini ppX" type="button" title="Tirar esta parte">✕</button></div>`);
    const r = [...document.querySelectorAll('#pgPartes .pgParte')].pop(); r.querySelector('.ppV').addEventListener('input', muda); r.querySelector('.ppX').onclick = () => { r.remove(); muda(); }; muda(); };
  muda(); }
function lerPagtoPC() { const modo = document.querySelector('[name=pgM]:checked')?.value || 'nada'; if (modo === 'nada') return { modo };
  const v = +$('#pgV').value; if (!(v > 0)) throw new Error('Coloque o valor do pagamento'); if (modo === 'pago' && !$('#pgC').value) throw new Error('Escolha a conta financeira de onde saiu o pagamento');
  const bx = $('#pgResto'), resto = bx && !bx.hidden && $('#pgRestoOn').checked ? $('#pgVR').value || isoDe(new Date(Date.now() + 7 * DIA)) : null;
  const partes = [{ valor: Math.round(v * 100) / 100, conta: $('#pgC').value, forma: $('#pgF')?.value || '' }];
  if (modo === 'pago') document.querySelectorAll('#pgPartes .pgParte').forEach(r => { const pv = Math.round((+r.querySelector('.ppV').value || 0) * 100) / 100; if (!(pv > 0)) return; const c = r.querySelector('.ppC').value; if (!c) throw new Error('Escolha a conta financeira de cada parte do pagamento'); partes.push({ valor: pv, conta: c, forma: r.querySelector('.ppF').value }); });
  const total = Math.round(partes.reduce((a, x) => a + x.valor, 0) * 100) / 100;
  return { modo, valor: total, data: $('#pgD').value || hojeISO(), conta: $('#pgC').value, forma: $('#pgF')?.value || '', cat: $('#pgCat').value, vencResto: resto, partes }; }
// procura em Caixas e bancos uma saída com o mesmo valor (3 dias para cada lado): se já foi lançada à mão, não lança de novo
async function acharNoCaixa(valor, data, conta) { const d = new Date((data || hojeISO()) + 'T12:00'), ini = isoDe(new Date(d.getTime() - 3 * DIA)), fim = isoDe(new Date(d.getTime() + 3 * DIA));
  const ls = await finLer(`/caixas?dataInicial=${ini}&dataFinal=${fim}${conta ? '&idContaFinanceira=' + conta : ''}`, 5).catch(() => []);
  return (ls || []).filter(x => (String(x.debCred ?? '').toUpperCase().startsWith('D') || +x.valor < 0) && Math.abs(Math.abs(+x.valor) - valor) < 0.011); }
async function lancarPagtoPC(o, pg) {
  if (!pg || pg.modo === 'nada') return null; const faltaAntes = saldoPC(o);
  // dividido em partes (contas/formas diferentes): um lançamento por parte
  let cid0 = null; if (pg.partes?.length > 1) { for (const pt of pg.partes) { const c = await lancarPagtoPC0(o, { ...pg, valor: pt.valor, conta: pt.conta, forma: pt.forma }); cid0 = cid0 || c; } } else cid0 = await lancarPagtoPC0(o, pg);
  // pagamento parcial: o que falta vai para Contas a pagar (em aberto), no vencimento escolhido
  const falta = Math.round((faltaAntes - pg.valor) * 100) / 100;
  if (pg.modo === 'pago' && pg.vencResto && falta > 0.009) await lancarPagtoPC0(o, { modo: 'aberto', valor: falta, data: pg.vencResto, conta: pg.conta, cat: pg.cat });
  return cid0;
}
async function lancarPagtoPC0(o, pg) {
  if (pg.modo === 'pago') { const dup = await acharNoCaixa(pg.valor, pg.data, pg.conta);
    if (dup.length && confirm(`Já existe em Caixas e bancos uma saída de ${brl(pg.valor)} em ${dstr(String(dup[0].data).slice(0, 10) + 'T12:00')}${dup[0].observacoes || dup[0].historico ? ` (${String(dup[0].observacoes || dup[0].historico).slice(0, 60)})` : ''}.\n\nÉ este pagamento?\nOK: usa esse lançamento e não lança de novo\nCancelar: lança um pagamento novo`)) {
      await registrarPagoPC(o.id, { modo: 'pago', manual: true, caixa: dup[0].id, valor: pg.valor, data: pg.data }); return 'caixa'; } } const forn = o.fornecedor?.id || o.contato?.id; if (!forn) throw new Error('O pedido de compra não tem fornecedor');
  const parc = pagosLista(o.id).filter(x => x.modo !== 'nada').length, hist = `Pedido de compra nº ${o.numero || o.id}${parc || pg.valor < totalPC(o) - 0.01 ? ` (pagamento ${parc + 1})` : ''}`;
  const corpoCP = { contato: { id: +forn }, valor: pg.valor, vencimento: pg.data, competencia: pg.data, dataEmissao: o.data && o.data !== '0000-00-00' ? o.data : hojeISO(), numeroDocumento: 'PC ' + (o.numero || o.id) + (parc ? '-' + (parc + 1) : ''), historico: hist,
    ...(pg.cat ? { categoria: { id: +pg.cat } } : {}), ...(pg.conta ? { portador: { id: +pg.conta } } : {}), ...(pg.forma ? { formaPagamento: { id: +pg.forma } } : {}) };
  // forma inativa no Bling (code 84): lança sem a forma em vez de travar o pagamento
  let r; try { r = await finEsc('POST', '/contas/pagar', corpoCP); } catch (e) { if (!pg.forma || !/idFormaPagamento|forma de pagamento/i.test(msgBling(e))) throw e; delete corpoCP.formaPagamento; r = await finEsc('POST', '/contas/pagar', corpoCP); toast('A forma escolhida está inativa no Bling: lancei sem a forma'); }
  const cid = r?.data?.id; if (!cid) throw new Error('O Bling não devolveu a conta a pagar');
  if (pg.modo === 'pago') { const nomeC = (FIN.contas || []).find(x => String(x.id) === String(pg.conta))?.descricao || '';
    const corpo = { data: pg.data, valor: pg.valor, valorPago: pg.valor, ...(/bling conta/i.test(nomeC) ? {} : { portador: { id: +pg.conta } }), ...(pg.cat ? { categoria: { id: +pg.cat } } : {}), historico: hist };
    try { await finEsc('POST', `/contas/pagar/${cid}/baixar`, corpo); await marcarBaixa([cid]); } catch (e) { throw new Error(`A conta a pagar foi criada, mas o Bling não deu baixa (${msgBling(e)}). Dê baixa em Contas a pagar.`); } }
  await registrarPagoPC(o.id, { conta: cid, modo: pg.modo, valor: pg.valor, data: pg.data });
  return cid;
}
async function pagarPedidoCompra(id) {
  modal('<div class="loading">Abrindo o pedido…</div>'); let o; try { o = await finUm('/pedidos/compras/' + id); await finCadastros(); } catch (e) { fecharModal(); return erro(e); }
  modal(`<h3 style="margin-top:0">Lançar pagamento · pedido de compra ${esc(String(o.numero || ''))}</h3>${histPagtoPC(o)}${blocoPagtoPC(o)}
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="ppOk">Lançar</button></div>`); ligarPagtoPC();
  $('#ppOk').onclick = async () => { let pg; try { pg = lerPagtoPC(); } catch (e) { return toast(e.message); } if (pg.modo === 'nada') { await registrarPagoPC(o.id, { modo: 'nada' }); fecharModal(); return ebCompras(); }
    if (pg.valor > saldoPC(o) + 0.01 && pagoPC(o.id) > 0 && !confirm(`O valor (${brl(pg.valor)}) passa do que falta pagar (${brl(saldoPC(o))}). Lançar assim mesmo?`)) return;
    $('#ppOk').disabled = true; try { await lancarPagtoPC(o, pg); fecharModal(); toast((pg.modo === 'pago' ? `Pagamento de ${brl(pg.valor)} lançado em Caixas e bancos` : `Conta a pagar de ${brl(pg.valor)} criada`) + (saldoPC(o) >= 0.01 ? ` · falta ${brl(saldoPC(o))}` : '')); ebCompras(); } catch (e) { $('#ppOk').disabled = false; toast(e.message); } };
}
function histPagtoPC(o) { const ls = pagosLista(o.id).filter(x => x.modo !== 'nada'); if (!ls.length) return '';
  return `<table class="dped" style="margin-top:4px"><tr><th>Lançado</th><th>Como</th><th style="text-align:right">Valor</th></tr>${ls.map(x => `<tr><td>${x.data ? dstr(String(x.data).slice(0, 10) + 'T12:00') : '—'}</td><td>${x.modo === 'pago' ? 'Pago' : 'Conta a pagar'}${x.manual ? ' (já estava no caixa)' : ''}</td><td style="text-align:right">${brl(+x.valor || 0)}</td></tr>`).join('')}<tr style="font-weight:700"><td>Total do pedido ${brl(totalPC(o))}</td><td>Falta</td><td style="text-align:right">${brl(saldoPC(o))}</td></tr></table>`; }
async function receberPedidoCompra(id) {
  modal('<div class="loading">Abrindo o pedido…</div>'); let o; try { o = await finUm('/pedidos/compras/' + id); await carregarEB(); await finCadastros().catch(() => { }); } catch (e) { fecharModal(); return erro(e); }
  const its = (o.itens || []).map((i, k) => { const p = EB.prods.find(p => String(p.id) === String(i.produto?.id) || p.cod === i.produto?.codigo), chave = String(p?.id || i.produto?.id || 'i' + k), ja = recebidoPC(o.id, chave);
    return { i, p, chave, ja, falta: Math.max(0, Math.round((+i.quantidade - ja) * 1000) / 1000) }; });
  const antes = pcRecebs(o.id).length > 0, depSug = (its.find(x => x.p)?.p ? depPadraoDe(its.find(x => x.p).p) : null) || EB.deps.find(d => d.padrao)?.id;
  const quitado = pcQuitado(o);
  modal(`<h3 style="margin-top:0">Receber pedido de compra ${esc(String(o.numero || ''))}</h3><p style="margin:0">Dá entrada no estoque do Bling. Pode receber <b>só uma parte</b> (ex.: retirada em duas datas): o pedido fica <b>Em andamento</b> até receber tudo, e aí vira <b>Atendido</b>.</p>
   <label>Depósito de entrada</label><select id="rpD">${optDeps(depSug)}</select>
   <table class="dped" style="margin-top:8px"><tr><th>Produto</th><th style="text-align:right">Pedido</th><th style="text-align:right">Já recebido</th><th style="text-align:right">Receber agora</th></tr>${its.map((x, k) => `<tr><td>${esc(x.i.descricao || x.p?.nome || '')}${x.p ? '' : ' <small style="color:var(--t-bad)">(sem produto ligado)</small>'}</td><td style="text-align:right">${fq3(+x.i.quantidade)}</td><td style="text-align:right">${x.ja ? fq3(x.ja) : '—'}</td><td style="text-align:right"><input type="number" step="any" min="0" class="rpQ" data-k="${k}" value="${x.falta}" style="width:90px;text-align:right"></td></tr>`).join('')}</table>
   <div class="row" style="gap:6px;margin-top:6px"><button class="btn" type="button" id="rpTudo">Tudo o que falta</button><button class="btn" type="button" id="rpZero">Zerar</button></div>
   ${quitado ? '' : blocoPagtoPC(o, pagoPC(o.id) > 0 ? 'nada' : 'pago')}
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="rpOk">Receber</button></div>`); if (!quitado) ligarPagtoPC();
  $('#rpTudo').onclick = () => document.querySelectorAll('.rpQ').forEach(q => q.value = its[+q.dataset.k].falta);
  $('#rpZero').onclick = () => document.querySelectorAll('.rpQ').forEach(q => q.value = 0);
  $('#rpOk').onclick = async () => { let pg = null; if (!quitado) { try { pg = lerPagtoPC(); } catch (e) { return toast(e.message); } }
    const ag = its.map((x, k) => ({ ...x, qtd: Math.max(0, +(document.querySelector(`.rpQ[data-k="${k}"]`)?.value || 0)) }));
    if (!ag.some(x => x.qtd > 0)) return toast('Coloque a quantidade que está recebendo agora');
    if (ag.some(x => x.qtd > 0 && !x.p)) return toast('Há item sem produto ligado no estoque: ligue o produto no Bling ou deixe a quantidade dele em 0');
    if (ag.some(x => x.qtd > x.falta + 0.0005) && !confirm('Alguma quantidade passa do que falta receber. Dar entrada assim mesmo?')) return;
    const completa = ag.every(x => x.qtd >= x.falta - 0.0005), dep = +$('#rpD').value; $('#rpOk').disabled = true;
    try {
      if (!antes && completa) {
        // recebe tudo de uma vez: o Bling lança a compra (no depósito padrão) e o app transfere para o depósito escolhido
        await darEntradaPC(id, o.numero, ag.map(x => ({ p: x.p, qtd: x.qtd, dep, valor: +x.i.valor || 0 })));
      } else {
        // recebimento parcial: entrada direta no depósito escolhido, só das quantidades de agora
        await db.bling('lancar_estoque', { itens: ag.filter(x => x.qtd > 0).map(x => ({ id: x.p.id, deposito: dep, quantidade: x.qtd, operacao: 'E', custo: +x.i.valor || undefined, obs: `pedido de compra ${o.numero || ''}${completa ? ' (última parte)' : ' (parcial)'}` })) });
        const sit = completa ? await idSituacaoPC(/atendid/i, 31) : await idSituacaoPC(/andamento/i, null);
        if (sit) await finEsc('PATCH', `/pedidos/compras/${id}/situacoes/${sit}`, {}).catch(() => { });
        const log = [...ag.filter(x => x.qtd > 0).map(x => ({ em: new Date().toISOString(), quem: S.eu?.nome || '', cod: x.p.cod, nome: x.p.nome, dep: depNome(dep), op: 'E', qtd: x.qtd, motivo: 'Pedido de compra ' + (o.numero || '') + (completa ? ' (última parte)' : ' (parcial)'), obs: '' })), ...(S.base.regras.est_log || [])].slice(0, 500);
        await db.salvarRegra('est_log', log).catch(() => { }); S.base.regras.est_log = log; EB.ts = 0;
      }
      const t = { ...(S.base.regras.pc_recebidos || {}), [o.id]: [...pcRecebs(o.id), { em: new Date().toISOString(), data: hojeISO(), quem: S.eu?.nome || '', dep, itens: Object.fromEntries(ag.filter(x => x.qtd > 0).map(x => [x.chave, x.qtd])) }] };
      S.base.regras.pc_recebidos = t; await db.salvarRegra('pc_recebidos', t).catch(() => { });
      let aviso = ''; try { if (pg?.modo === 'nada') { if (!pagosLista(o.id).length) await registrarPagoPC(o.id, { modo: 'nada' }); } else if (pg) await lancarPagtoPC(o, pg); } catch (e) { aviso = e.message; }
      fecharModal(); toast((completa ? 'Entrada lançada e pedido atendido' : 'Entrada parcial lançada · pedido em andamento') + (pg?.modo === 'pago' && !aviso ? ` · pagamento de ${brl(pg.valor)} em Caixas e bancos` : pg?.modo === 'aberto' && !aviso ? ' · conta a pagar criada' : '')); if (aviso) setTimeout(() => alert(aviso), 300); ebCompras(); }
    catch (e) { $('#rpOk').disabled = false; toast('O Bling não aceitou: ' + msgBling(e)); } };
}
// ---------- Produção (ordem de produção pela ficha técnica) ----------
// recheioPronto: o recheio de beijinho sai do insumo INS-022 (já produzido) em vez de abrir a receita
function consumoProducao(qtds, recheioPronto) { // qtds: {B1: n, ...} → {INS-xxx: qtd na unidade do Bling}
  const c = custosCfg(), acc = {}; Object.entries(qtds).forEach(([cod, n]) => { if (!(n > 0) || !c.sabores[cod]) return; const sb = c.sabores[cod], u = usoInsumos(c, sb.base, 1);
    sb.add.forEach(x => { if (recheioPronto && x.ref === REC_RECHEIO) u.__recheio = (u.__recheio || 0) + (+x.qtd || 0); else usoInsumos(c, x.ref, +x.qtd || 0, u); }); Object.entries(u).forEach(([id, q]) => acc[id] = (acc[id] || 0) + q * n); });
  return paraBling(acc);
}
function paraBling(acc) { const out = {}; Object.entries(INS_BLING).forEach(([cod, [id, , f]]) => { if (!acc[id]) return; const q = acc[id] * f; out[cod] = Math.abs(q - Math.round(q)) < 0.02 ? Math.round(q) : Math.round(q * 1000) / 1000; }); return out; }
const consumoRecheio = g => paraBling(usoInsumos(custosCfg(), REC_RECHEIO, +g || 0));
// motivos de perda (produção e estoque)
const MOTIVOS_PERDA = ['Queimou / passou do ponto', 'Quebrou ao cortar', 'Fora do padrão', 'Degustação / amostra', 'Venceu', 'Amassou / danificou', 'Embalagem rasgou', 'Outro'];
async function registrarPerda(reg) { const ls = [{ em: new Date().toISOString(), quem: S.eu?.nome || '', ...reg }, ...(S.base.regras.perdas || [])].slice(0, 1000); await db.salvarRegra('perdas', ls); S.base.regras.perdas = ls; }
// ordens de produção: número, lote e validade; o histórico fica em regras.producoes
const proxOP = () => Math.max(0, ...(S.base.regras.producoes || []).map(x => +x.num || 0)) + 1;
const loteDe = (pref, d = new Date()) => { const b = pref + String(d.getDate()).padStart(2, '0') + String(d.getMonth() + 1).padStart(2, '0') + String(d.getFullYear()).slice(2), n = (S.base.regras.producoes || []).filter(x => String(x.lote || '').startsWith(b)).length; return n ? b + '-' + (n + 1) : b; };
const diasValidade = () => +(S.base.regras.prod_validade_dias || 0) || 75; // validade padrão: 75 dias depois da produção
const somaDias = (n, base) => { const d = new Date((base || hojeISO()) + 'T12:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const dataProdISO = d => d && d !== hojeISO() ? new Date(d + 'T12:00').toISOString() : new Date().toISOString();
const opsLista = () => (S.base.regras.producoes || []).map((x, i) => ({ ...x, id: x.id || 'ant-' + i }));
const perdasDaOP = id => (S.base.regras.perdas || []).filter(x => x.op === id);
function validadeTxt(v) { if (!v) return '<small style="color:var(--mute)">—</small>'; const d = Math.round((new Date(v + 'T12:00') - new Date(hojeISO() + 'T12:00')) / 864e5);
  return `${dstr(v + 'T12:00')}${d < 0 ? ' <b style="color:var(--t-bad)">vencido</b>' : d <= 7 ? ` <b style="color:var(--t-warn,#d9a400)">vence em ${d}d</b>` : ''}`; }
const PRODUTORES = () => [...new Set([...(S.base.regras.produtores || []), 'Moisés', 'Milleny', 'Gustavo', 'Mara', 'Flavia'])];
const equipeTxt = o => (o.equipe?.length ? o.equipe.join(', ') : (o.quem || '').split(' ')[0]) || '—';
const chipsEquipe = (cls, sel) => `<div class="row" style="gap:6px;flex-wrap:wrap">${PRODUTORES().map(n => `<label class="chkcomp" style="margin:0;border:1px solid var(--line,#333);border-radius:999px;padding:4px 10px"><input type="checkbox" class="${cls}" value="${esc(n)}" ${sel.includes(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('')}</div>`;
async function salvarOPs(ls) { await db.salvarRegra('producoes', ls); S.base.regras.producoes = ls; }
function historicoOPsHtml() {
  const ops = opsLista().sort((a, b) => String(b.em).localeCompare(String(a.em))); if (!ops.length) return '<div class="panel"><h3>Histórico de produções</h3><p class="empty">Nenhuma ordem de produção ainda.</p></div>';
  return `<div class="panel" style="overflow-x:auto"><h3>Histórico de produções</h3><table class="dped"><tr><th>Nº</th><th>Data</th><th>O quê</th><th>Lote</th><th>Quem produziu</th><th style="text-align:right">Produzido</th><th style="text-align:right">Perda</th><th>Validade</th><th></th></tr>
   ${ops.slice(0, 60).map(o => { const rec = o.tipo === 'recheio', esp = Object.values(o.itens || {}).reduce((a, i) => a + (+i.esperado || 0), 0), bons = Object.values(o.itens || {}).reduce((a, i) => a + (+i.bons || 0), 0);
     const pdDepois = perdasDaOP(o.id).filter(x => x.origem !== 'produção').reduce((a, x) => a + (x.itens || []).filter(i => grupoCod(i.cod) === 'Produtos para venda').reduce((b, i) => b + (+i.qtd || 0), 0), 0), pdT = esp - bons + pdDepois;
     return `<tr><td>${o.num ? 'OP ' + o.num : '—'}</td><td>${dstr(o.em)}</td><td>${rec ? '🥥 Recheio' : '🍫 Brownies'}</td><td>${esc(o.lote || '—')}</td><td>${esc(equipeTxt(o))}</td>
      <td style="text-align:right">${rec ? fq3(o.gramas || 0) + ' g' : bons}</td><td style="text-align:right;color:${pdT ? 'var(--t-bad)' : 'var(--mute)'}">${rec ? '—' : pdT ? `${pdT} <small>(${esp ? (pdT / esp * 100).toFixed(1).replace('.', ',') : 0}%)</small>` : '—'}</td><td>${validadeTxt(o.validade)}</td><td><button class="mini opVer" data-id="${esc(o.id)}">Ver</button></td></tr>`; }).join('')}</table></div>`;
}
function verOP(id) {
  const ls = opsLista(), o = ls.find(x => x.id === id); if (!o) return; const rec = o.tipo === 'recheio', pds = perdasDaOP(o.id);
  const depoisPor = {}; pds.filter(x => x.origem !== 'produção').forEach(x => (x.itens || []).forEach(i => depoisPor[i.cod] = (depoisPor[i.cod] || 0) + (+i.qtd || 0)));
  const vPerda = pds.reduce((a, x) => a + (x.itens || []).reduce((b, i) => b + (+i.qtd || 0) * (+i.custo || 0), 0), 0);
  modal(`<h3 style="margin-top:0">${o.num ? 'OP ' + o.num : 'Produção'} · ${rec ? 'Recheio de beijinho' : 'Brownies'}</h3>
   <p class="psub" style="margin-top:0">${dstr(o.em)} ${new Date(o.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · lançado por ${esc((o.quem || '—').split(' ')[0])}${o.custo ? ` · custo dos insumos ${brl(o.custo)}` : ''}</p>
   <div class="row" style="gap:10px;flex-wrap:wrap"><div><label>Data da produção</label><input type="date" id="voD" max="${hojeISO()}" value="${new Date(new Date(o.em) - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10)}"></div><div><label>Lote</label><input id="voL" value="${esc(o.lote || '')}" style="width:130px"></div><div><label>Validade</label><input type="date" id="voV" value="${o.validade || ''}"></div><div style="flex-basis:100%"><label>Quem produziu</label>${chipsEquipe('voE', o.equipe || [])}</div><div style="flex:1;min-width:180px"><label>Observação</label><input id="voO" value="${esc(o.obs || '')}" style="width:100%"></div></div>
   ${rec ? `<p style="margin:10px 0 0">Produzido: <b>${fq3(o.gramas || 0)} g</b> de recheio</p>` : `<div style="overflow-x:auto"><table class="dped" style="margin-top:10px"><tr><th>Sabor</th><th style="text-align:right">Esperado</th><th style="text-align:right">Bons</th><th style="text-align:right">Perda na produção</th><th>Motivo</th><th style="text-align:right" title="Perdas lançadas depois, ligadas a esta ordem">Perda depois</th></tr>
    ${Object.entries(o.itens || {}).map(([cod, i]) => `<tr><td>${esc(i.nome || EB.prods?.find(p => p.cod === cod)?.nome || cod)}</td><td style="text-align:right">${i.esperado}</td><td style="text-align:right">${i.bons}</td><td style="text-align:right;color:${i.esperado - i.bons ? 'var(--t-bad)' : 'inherit'}">${i.esperado - i.bons || '—'}</td><td>${esc(i.esperado - i.bons ? i.motivo || '' : '')}</td><td style="text-align:right;color:${depoisPor[cod] ? 'var(--t-bad)' : 'inherit'}">${depoisPor[cod] || '—'}</td></tr>`).join('')}</table></div>`}
   ${o.materiais?.length ? `<p class="ftit" style="margin-top:12px">Embalagem e rótulos</p><table class="dped">${o.materiais.map(m => `<tr><td>${esc(m.nome)}</td><td style="text-align:right">${fq3(m.qtd)}</td></tr>`).join('')}</table>` : ''}
   ${o.insumos?.length ? `<details style="margin-top:10px"><summary><b>Insumos usados</b> (${o.insumos.length})</summary><table class="dped">${o.insumos.map(m => `<tr><td>${esc(m.nome)}</td><td style="text-align:right">${fq3(m.qtd)} ${esc(m.un || '')}</td></tr>`).join('')}</table></details>` : ''}
   ${pds.length ? `<p class="ftit" style="margin-top:12px">Perdas ligadas a esta ordem · ${brl(vPerda)}</p><table class="dped">${pds.map(x => `<tr><td>${dstr(x.em)}</td><td>${x.origem === 'produção' ? 'na produção' : 'depois'}</td><td>${esc(x.motivo || '')}${x.obs ? ` <small>· ${esc(x.obs)}</small>` : ''}</td><td>${(x.itens || []).map(i => `${fq3(i.qtd)} ${esc(i.nome)}`).join(', ')}</td><td>${esc((x.quem || '').split(' ')[0])}</td></tr>`).join('')}</table>` : ''}
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Fechar</button><button class="btn pri" id="voOk">Salvar</button></div>`);
  $('#voD').onchange = () => { if ($('#voD').value) $('#voV').value = somaDias(diasValidade(), $('#voD').value); };
  $('#voOk').onclick = async () => { const todas = S.base.regras.producoes || [], k = todas.findIndex((x, i) => (x.id || 'ant-' + i) === id); if (k < 0) return;
    const nv = [...todas]; const dNova = $('#voD').value, dAnt = new Date(new Date(nv[k].em) - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
    nv[k] = { ...nv[k], ...(dNova && dNova !== dAnt ? { em: new Date(dNova + 'T12:00').toISOString(), registrado_em: nv[k].registrado_em || nv[k].em } : {}), id: nv[k].id || id, equipe: [...document.querySelectorAll('.voE:checked')].map(x => x.value), lote: $('#voL').value.trim(), validade: $('#voV').value || null, obs: $('#voO').value.trim() };
    try { await salvarOPs(nv); fecharModal(); toast('Ordem de produção atualizada'); if (EB.tab === 'prod') ebProd(); } catch (e) { toast(e.message); } };
}
function ebProd() {
  const c = custosCfg(), sab = EB.prods.filter(p => c.sabores[p.cod]), rend = +c.receitas.find(r => r.id === 'massa')?.rend || 30;
  EB.formas = EB.formas || Object.fromEntries(sab.map(p => [p.cod, 4])); EB.bons = EB.bons || {}; EB.motP = EB.motP || {}; EB.mat = EB.mat || {};
  const pRec = EB.prods.find(x => x.cod === COD_RECHEIO), emb = EB.prods.find(x => x.cod === 'MAT-005'), recRend = +recDe(c, 'recheio')?.rend || 1500;
  const linhaIns = (cod, q, dep) => { const p = EB.prods.find(x => x.cod === cod); const tem = p ? (EB.saldo[p.id]?.[dep] || 0) : 0; return { cod, p, q, tem, falta: Math.max(0, q - tem) }; };
  const tabIns = ls => `<table class="dped"><tr><th>Insumo</th><th style="text-align:right">Usa</th><th style="text-align:right">Tem</th><th style="text-align:right">Sobra / falta</th></tr>${ls.map(l => `<tr><td>${esc(l.p?.nome || l.cod)}</td><td style="text-align:right">${fq3(l.q)} ${unidCod(l.cod)}</td><td style="text-align:right">${fq3(l.tem)}</td><td style="text-align:right;color:${l.falta ? 'var(--t-bad)' : 'var(--t-ok)'}"><b>${l.falta ? '−' + fq3(l.falta) : '+' + fq3(l.tem - l.q)}</b></td></tr>`).join('')}</table>`;
  const desenha = () => {
    const qt = Object.fromEntries(sab.map(p => [p.cod, (+EB.formas[p.cod] || 0) * rend])), cons = consumoProducao(qt, !!pRec), dIns = depDe('Insumos');
    // recheio de beijinho: quanto essa produção usa, quanto tem pronto e quanto produzir
    const gUsa = Object.entries(qt).reduce((a, [cod, n]) => a + n * (c.sabores[cod]?.add || []).filter(x => x.ref === REC_RECHEIO).reduce((b, x) => b + (+x.qtd || 0), 0), 0);
    const gTem = pRec ? (EB.saldo[pRec.id]?.[dIns] || 0) : 0, gSug = gUsa > gTem ? Math.ceil((gUsa - gTem) / recRend) * recRend : 0, gProd = +EB.recG || 0;
    const linhasRec = Object.entries(consumoRecheio(gProd)).map(([cod, q]) => linhaIns(cod, q, dIns)).sort((a, b) => b.falta - a.falta || a.cod.localeCompare(b.cod));
    const bons = cod => EB.bons[cod] == null || EB.bons[cod] === '' ? qt[cod] : Math.max(0, Math.min(qt[cod], +EB.bons[cod] || 0));
    const linhas = Object.entries(cons).map(([cod, q]) => linhaIns(cod, q, dIns)).sort((a, b) => b.falta - a.falta || a.cod.localeCompare(b.cod));
    const faltam = linhas.filter(l => l.falta > 0), tot = Object.values(qt).reduce((a, b) => a + b, 0), totB = sab.reduce((a, p) => a + bons(p.cod), 0), perdaT = tot - totB;
    // embalagem e rótulo: um de cada por brownie bom (dá para ajustar se rasgou algum)
    const mats = [['emb', emb, 'Embalagem', totB], ...sab.map(sp => ['rot_' + sp.cod, EB.prods.find(x => x.cod === ROTULO_SABOR[sp.cod]), 'Rótulo', bons(sp.cod)])].filter(m => m[1]).map(([k, p, rotulo, padrao]) => { const dep = depPadraoDe(p), q = EB.mat[k] == null || EB.mat[k] === '' ? padrao : Math.max(0, +EB.mat[k] || 0), tem = EB.saldo[p.id]?.[dep] || 0; return { k, p, rotulo, dep, q, tem, falta: Math.max(0, q - tem) }; });
    $('#ebCorpo').innerHTML = `<div class="panel"><h3>🥥 Recheio de beijinho</h3>${!pRec ? `<p class="psub">O recheio é produzido à parte. Crie o insumo <b>Recheio de beijinho</b> (INS-022, em gramas) no Bling: a produção do recheio tira os insumos da receita e dá entrada no recheio pronto, e o brownie de beijinho passa a gastar o recheio pronto.</p><button class="btn pri" id="recCriar">Criar o insumo Recheio de beijinho no Bling</button>`
      : `<p class="psub">Produza o recheio antes dos brownies: os insumos da receita saem do depósito Insumos e entram os gramas de Recheio de beijinho. Na ordem de produção abaixo, o brownie de beijinho gasta o recheio pronto. 1 receita = ${fq3(recRend)} g.</p>
      <div class="kpis"><div class="kpi"><small>Recheio pronto</small><b>${fq3(gTem)} g</b></div><div class="kpi"><small>A produção abaixo usa</small><b>${fq3(gUsa)} g</b></div><div class="kpi"><small>${gUsa > gTem ? 'Falta' : 'Sobra'}</small><b style="color:${gUsa > gTem ? 'var(--t-bad)' : 'var(--t-ok)'}">${fq3(Math.abs(gTem - gUsa))} g</b></div></div>
      <div class="row" style="gap:8px;align-items:flex-end;flex-wrap:wrap;margin-top:8px"><label>Produzir (g)<br><input type="number" min="0" step="1" id="recG" value="${EB.recG ?? ''}" placeholder="0" style="width:110px"></label>${gSug ? `<button class="mini" id="recSug">Usar sugestão: ${fq3(gSug)} g (${gSug / recRend} receita${gSug / recRend > 1 ? 's' : ''})</button>` : ''}</div>
      ${gProd > 0 ? `<label>Quem produziu o recheio</label>${chipsEquipe('recE', EB.equipe || [])}<p class="ftit" style="margin-top:10px">Insumos do recheio</p>${tabIns(linhasRec)}<div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn pri" id="recOk">🥣 Produzir recheio · entram ${fq3(gProd)} g</button></div>` : ''}`}</div>
     <div class="panel"><h3>Ordem de produção</h3><p class="psub">Cada forma rende ${rend} brownies. Ao produzir, o app tira os insumos do depósito <b>Insumos</b> pela ficha técnica e dá entrada só dos brownies <b>bons</b> em <b>Produtos para venda</b>. A diferença fica registrada como perda.</p>
      <div style="overflow-x:auto"><table class="dped"><tr><th>Sabor</th><th>Formas</th><th style="text-align:right">Esperado</th><th title="Quantos saíram bons para vender (deixe em branco se foram todos)">Bons</th><th style="text-align:right">Perda</th><th>Motivo da perda</th><th style="text-align:right">Estoque hoje</th></tr>${sab.map(p => { const pd = qt[p.cod] - bons(p.cod); return `<tr><td>${esc(p.nome)}</td><td><input type="number" min="0" step="1" class="opF" data-c="${p.cod}" value="${EB.formas[p.cod] ?? 0}" style="width:64px"></td><td style="text-align:right">${qt[p.cod]}</td>
        <td><input type="number" min="0" step="1" class="opB" data-c="${p.cod}" value="${EB.bons[p.cod] ?? ''}" placeholder="${qt[p.cod]}" style="width:72px"></td><td style="text-align:right;color:${pd ? 'var(--t-bad)' : 'var(--mute)'}"><b>${pd || '—'}</b></td>
        <td>${pd ? `<select class="opM" data-c="${p.cod}">${MOTIVOS_PERDA.slice(0, 4).concat('Outro').map(m => `<option ${EB.motP[p.cod] === m ? 'selected' : ''}>${m}</option>`).join('')}</select>` : ''}</td><td style="text-align:right">${fq3(EB.saldo[p.id]?.[depDe('Produtos para venda')] || 0)}</td></tr>`; }).join('')}
      <tr style="font-weight:700"><td>Total</td><td>${sab.reduce((a, p) => a + (+EB.formas[p.cod] || 0), 0)} formas</td><td style="text-align:right">${tot}</td><td>${totB}</td><td style="text-align:right;color:${perdaT ? 'var(--t-bad)' : 'inherit'}">${perdaT || '—'}${perdaT && tot ? ` <small>(${(perdaT / tot * 100).toFixed(1).replace('.', ',')}%)</small>` : ''}</td><td></td><td></td></tr></table></div>
      <div class="row" style="gap:10px;flex-wrap:wrap;margin-top:10px;align-items:flex-end"><div><label>Ordem nº</label><b style="display:block;padding:8px 0">OP ${proxOP()}</b></div><div><label>Data da produção</label><input type="date" id="opD" max="${hojeISO()}" value="${EB.dataP || hojeISO()}"></div><div><label>Lote</label><input id="opL" value="${esc(EB.lote ?? loteDe('L', new Date((EB.dataP || hojeISO()) + 'T12:00')))}" style="width:130px"></div>
       <div><label>Validade <small style="color:var(--mute)">(${diasValidade()} dias)</small></label><input type="date" id="opV" value="${EB.valid ?? somaDias(diasValidade(), EB.dataP || hojeISO())}"></div><div style="flex:1;min-width:180px"><label>Observação</label><input id="opO" value="${esc(EB.obsOP || '')}" placeholder="Ex.: forno 2, massa mais úmida" style="width:100%"></div></div>
      <label>Quem produziu <small style="color:var(--mute)">· marque todos</small></label>${chipsEquipe('opE', EB.equipe || [])}</div>
     ${mats.length ? `<div class="panel"><h3>Embalagem e rótulo</h3><p class="psub">Uma embalagem e um rótulo do sabor por brownie bom. Ajuste se usou a mais (rasgou, colou torto). Sai do depósito Materiais.</p>
      <table class="dped"><tr><th>Material</th><th>Usa</th><th style="text-align:right">Tem</th><th style="text-align:right">Sobra / falta</th></tr>${mats.map(m => `<tr><td>${esc(m.p.nome)}</td><td><input type="number" min="0" step="1" class="opMat" data-k="${m.k}" value="${EB.mat[m.k] ?? ''}" placeholder="${m.q}" style="width:80px"></td><td style="text-align:right">${fq3(m.tem)}</td><td style="text-align:right;color:${m.falta ? 'var(--t-bad)' : 'var(--t-ok)'}"><b>${m.falta ? '−' + fq3(m.falta) : '+' + fq3(m.tem - m.q)}</b></td></tr>`).join('')}</table></div>` : ''}
     <div class="panel"><h3>Insumos que vão ser usados</h3>${faltam.length ? `<p style="color:var(--t-bad);font-size:13px">Falta ${faltam.length} insumo${faltam.length > 1 ? 's' : ''} no depósito Insumos: ${faltam.map(l => esc(l.p?.nome || l.cod)).join(', ')}.${faltam.some(l => l.cod === COD_RECHEIO) ? ' Produza o recheio de beijinho lá em cima antes.' : ''} Dá para produzir assim mesmo (o saldo fica negativo) ou comprar antes em Sugestão de compras.</p>` : '<p class="psub">Tem tudo no depósito Insumos.</p>'}
      ${tabIns(linhas)}
      <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn pri" id="opOk" ${tot ? '' : 'disabled'}>🍫 Produzir · entram ${totB} brownies${perdaT ? ` (${perdaT} de perda)` : ''}</button></div></div>${historicoOPsHtml()}`;
    document.querySelectorAll('.opF').forEach(i => i.onchange = () => { EB.formas[i.dataset.c] = Math.max(0, +i.value || 0); desenha(); });
    document.querySelectorAll('.opB').forEach(i => i.onchange = () => { EB.bons[i.dataset.c] = i.value === '' ? '' : Math.max(0, Math.round(+i.value || 0)); desenha(); });
    document.querySelectorAll('.opM').forEach(i => i.onchange = () => { EB.motP[i.dataset.c] = i.value; });
    $('#opD').onchange = e => { EB.dataP = e.target.value > hojeISO() ? hojeISO() : e.target.value; if (!EB.loteMexeu) EB.lote = undefined; EB.valid = undefined; desenha(); };
    document.querySelectorAll('.opE,.recE').forEach(x => x.onchange = () => { EB.equipe = [...document.querySelectorAll('.' + x.className + ':checked')].map(y => y.value); });
    $('#opL').onchange = e => { EB.lote = e.target.value; EB.loteMexeu = true; }; $('#opV').onchange = e => EB.valid = e.target.value; $('#opO').onchange = e => EB.obsOP = e.target.value;
    document.querySelectorAll('.opVer').forEach(b => b.onclick = () => verOP(b.dataset.id));
    document.querySelectorAll('.opMat').forEach(i => i.onchange = () => { EB.mat[i.dataset.k] = i.value === '' ? '' : Math.max(0, Math.round(+i.value || 0)); desenha(); });
    if ($('#recG')) $('#recG').onchange = e => { EB.recG = e.target.value === '' ? '' : Math.max(0, Math.round(+e.target.value || 0)); desenha(); };
    if ($('#recSug')) $('#recSug').onclick = () => { EB.recG = gSug; desenha(); };
    if ($('#recCriar')) $('#recCriar').onclick = async () => { $('#recCriar').disabled = true;
      try { const r = await db.bling('criar_produtos', { itens: [{ codigo: COD_RECHEIO, nome: 'Recheio de beijinho', unidade: 'G', custo: Math.round(custoGRecheio() * 100) / 100, obs: 'Produzido no app (ficha técnica Recheio de beijinho)' }] });
        const it = r?.itens?.[0]; if (!it?.ok) throw new Error(it?.erro || 'o Bling não criou o produto'); toast('Insumo Recheio de beijinho criado no Bling'); await carregarEB(true); ebProd(); }
      catch (e) { $('#recCriar').disabled = false; toast('Não deu: ' + e.message); } };
    if ($('#recOk')) $('#recOk').onclick = async () => { const equipeR = [...document.querySelectorAll('.recE:checked')].map(x => x.value); if (!equipeR.length) return toast('Marque quem produziu o recheio');
      if (!confirm(`Produzir ${fq3(gProd)} g de recheio de beijinho?\n\nSai do Bling: ${linhasRec.length} insumos do depósito Insumos.\nEntra: ${fq3(gProd)} g de Recheio de beijinho no depósito Insumos.`)) return;
      $('#recOk').disabled = true;
      try { await lancarEB([...linhasRec.filter(l => l.p).map(l => ({ p: l.p, dep: dIns, op: 'S', qtd: l.q, obs: 'consumo do recheio de beijinho' })), { p: pRec, dep: dIns, op: 'E', qtd: gProd, custo: Math.round(custoGRecheio() * 10000) / 10000 || undefined, obs: 'recheio produzido' }], 'Produção recheio ' + dstr(new Date().toISOString()));
        const num = proxOP(); await salvarOPs([{ id: 'OP-' + num, num, tipo: 'recheio', em: new Date().toISOString(), quem: S.eu?.nome || '', equipe: equipeR, lote: loteDe('R'), gramas: gProd,
          insumos: linhasRec.filter(l => l.p).map(l => ({ cod: l.cod, nome: l.p.nome, qtd: l.q, un: unidCod(l.cod) })), custo: Math.round(linhasRec.reduce((a, l) => a + (l.p ? l.q * custoEB(l.p) : 0), 0) * 100) / 100 }, ...(S.base.regras.producoes || [])].slice(0, 500)).catch(() => { });
        EB.recG = ''; toast(`Recheio lançado: ${fq3(gProd)} g`); EB.tab = 'prod'; await telaEstoque(); }
      catch (e) { $('#recOk').disabled = false; toast(e.message); } };
    $('#opOk').onclick = async () => { const pS = sab.filter(p => qt[p.cod]), equipe = [...document.querySelectorAll('.opE:checked')].map(x => x.value);
      if (!equipe.length) return toast('Marque quem produziu');
      if (!confirm(`Produzir?\n\n${pS.map(p => `${p.nome}: ${bons(p.cod)} bons${qt[p.cod] - bons(p.cod) ? ` (perda ${qt[p.cod] - bons(p.cod)})` : ''}`).join('\n')}\n\nSai do Bling: ${linhas.length} insumos do depósito Insumos${mats.filter(m => m.q > 0).map(m => `, ${m.q} ${m.p.nome.toLowerCase()}`).join('')}. Entra: ${totB} brownies em Produtos para venda.`)) return;
      $('#opOk').disabled = true; const num = proxOP(), opId = 'OP-' + num, dataP = $('#opD').value || hojeISO(), lote = ($('#opL').value || '').trim() || loteDe('L', new Date(dataP + 'T12:00')), validade = $('#opV').value || null;
      const dV = depDe('Produtos para venda'), quando = dstr(new Date().toISOString()), op = `Produção OP ${num} de ${dstr(dataP + 'T12:00')} · lote ${lote}`;
      try { await lancarEB([...linhas.filter(l => l.p).map(l => ({ p: l.p, dep: dIns, op: 'S', qtd: l.q, obs: 'consumo da produção' })), ...mats.filter(m => m.q > 0).map(m => ({ p: m.p, dep: m.dep, op: 'S', qtd: m.q, obs: m.rotulo.toLowerCase() + ' da produção' })), ...pS.filter(p => bons(p.cod) > 0).map(p => ({ p, dep: dV, op: 'E', qtd: bons(p.cod), custo: custoEB(p) || undefined, obs: 'produzido' }))], op);
        const prodLog = [{ id: opId, num, tipo: 'brownie', em: dataProdISO(dataP), registrado_em: new Date().toISOString(), quem: S.eu?.nome || '', equipe, lote, validade, obs: ($('#opO').value || '').trim(),
          itens: Object.fromEntries(pS.map(p => [p.cod, { nome: p.nome, esperado: qt[p.cod], bons: bons(p.cod), motivo: qt[p.cod] - bons(p.cod) ? EB.motP[p.cod] || MOTIVOS_PERDA[0] : '' }])),
          materiais: mats.filter(m => m.q > 0).map(m => ({ cod: m.p.cod, nome: m.p.nome, qtd: m.q })), insumos: linhas.filter(l => l.p).map(l => ({ cod: l.cod, nome: l.p.nome, qtd: l.q, un: unidCod(l.cod) })),
          custo: Math.round(linhas.reduce((a, l) => a + (l.p ? l.q * custoEB(l.p) : 0), 0) * 100) / 100 }, ...(S.base.regras.producoes || [])].slice(0, 500);
        await salvarOPs(prodLog).catch(() => { });
        if (validade) { const dd = Math.round((new Date(validade + 'T12:00') - new Date(dataP + 'T12:00')) / 864e5); if (dd > 0 && dd !== diasValidade()) db.salvarRegra('prod_validade_dias', dd).then(() => S.base.regras.prod_validade_dias = dd).catch(() => { }); }
        for (const p of pS) { const pd = qt[p.cod] - bons(p.cod); if (pd > 0) await registrarPerda({ origem: 'produção', op: opId, lote, motivo: EB.motP[p.cod] || MOTIVOS_PERDA[0], itens: [{ cod: p.cod, nome: p.nome, qtd: pd, custo: custoEB(p) }] }).catch(() => { }); }
        EB.bons = {}; EB.motP = {}; EB.mat = {}; EB.lote = EB.valid = EB.obsOP = EB.dataP = undefined; EB.equipe = []; EB.loteMexeu = false; toast(`OP ${num} lançada: ${totB} brownies${perdaT ? ` · ${perdaT} de perda registrada` : ''}`); EB.tab = 'prod'; await telaEstoque(); }
      catch (e) { $('#opOk').disabled = false; toast(e.message); } };
  };
  desenha();
}
// registrar perda de produtos que já estão no estoque (o brownie e, se quiser, a embalagem e o rótulo junto)
function modalPerdaEB(p) {
  const vend = EB.prods.filter(x => grupoCod(x.cod) === 'Produtos para venda'), emb = EB.prods.find(x => x.cod === 'MAT-005'), rot = EB.prods.find(x => Object.values(ROTULO_SABOR).includes(x.cod));
  const rotDe = () => { const pp = EB.prods.find(x => String(x.id) === document.querySelector('#pdItens .pdP')?.value); return EB.prods.find(x => x.cod === ROTULO_SABOR[pp?.cod]) || rot; };
  const p0 = p || vend[0], linha = (it, k) => `<tr data-k="${k}"><td><select class="pdP" style="min-width:300px;max-width:100%">${optProds(it.id)}</select></td><td><input type="number" min="0" step="1" class="pdQ" value="${it.q ?? ''}" style="width:80px"></td><td><select class="pdD">${optDeps(it.dep)}</select></td><td><button class="mini pdX">✕</button></td></tr>`;
  modal(`<h3 style="margin-top:0">Registrar perda</h3><p class="psub" style="margin-top:0">Dá baixa no Bling e fica no registro de perdas. Marque só o que se perdeu: o produto, a embalagem, o rótulo ou tudo junto.</p>
   <div style="overflow-x:auto"><table class="dped"><tr><th>Produto</th><th>Qtd.</th><th>Depósito</th><th></th></tr><tbody id="pdItens">${linha({ id: p0?.id, dep: p0 ? depPadraoDe(p0) : '' }, 0)}</tbody></table></div>
   <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px"><button class="mini" id="pdAdd">+ outro produto</button>${emb ? '<button class="mini" id="pdEmb">+ embalagem junto</button>' : ''}${rot ? '<button class="mini" id="pdRot">+ rótulo junto</button>' : ''}</div>
   <label>Ordem de produção (lote) <small style="color:var(--mute)">· obrigatório quando perde brownie</small></label><select id="pdOP"><option value="">— nenhuma (só material) —</option>${opsLista().filter(o => o.tipo !== 'recheio').slice(0, 40).map(o => `<option value="${esc(o.id)}">${o.num ? 'OP ' + o.num : 'Produção'} · ${dstr(o.em)} · lote ${esc(o.lote || '—')}${o.validade ? ' · val. ' + dstr(o.validade + 'T12:00') : ''} · ${Object.keys(o.itens || {}).join(', ')}</option>`).join('')}</select>
   <label>Motivo</label><select id="pdM">${MOTIVOS_PERDA.map(m => `<option>${m}</option>`).join('')}</select><label>Observação</label><input id="pdObs" style="width:100%" placeholder="Ex.: caixa caiu no carro, cliente devolveu vencido">
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="pdOk">Registrar perda</button></div>`);
  let opMexeu = false; const sugOP = () => { if (opMexeu) return; const pp = EB.prods.find(x => String(x.id) === document.querySelector('#pdItens .pdP')?.value); const o = pp && opsLista().find(o => o.tipo !== 'recheio' && o.itens?.[pp.cod]); $('#pdOP').value = o ? o.id : ''; };
  const ligar = () => { document.querySelectorAll('#pdItens .pdX').forEach(b => b.onclick = () => b.closest('tr').remove()); document.querySelectorAll('#pdItens .pdP').forEach(sel => sel.onchange = () => { const pp = EB.prods.find(x => String(x.id) === sel.value); if (pp) sel.closest('tr').querySelector('.pdD').value = depPadraoDe(pp); sugOP(); }); };
  $('#pdOP').onchange = () => opMexeu = true; setTimeout(sugOP);
  const qtd1 = () => +document.querySelector('#pdItens .pdQ')?.value || '';
  const add = pp => { $('#pdItens').insertAdjacentHTML('beforeend', linha({ id: pp?.id, dep: pp ? depPadraoDe(pp) : '', q: pp && pp !== p0 ? qtd1() : '' }, Date.now())); ligar(); };
  $('#pdAdd').onclick = () => add(null); if ($('#pdEmb')) $('#pdEmb').onclick = () => add(emb); if ($('#pdRot')) $('#pdRot').onclick = () => add(rotDe()); ligar();
  $('#pdOk').onclick = async () => { const its = [...document.querySelectorAll('#pdItens tr')].map(tr => ({ p: EB.prods.find(x => String(x.id) === tr.querySelector('.pdP').value), q: +tr.querySelector('.pdQ').value, dep: +tr.querySelector('.pdD').value })).filter(x => x.p && x.q > 0);
    if (!its.length) return toast('Informe o produto e a quantidade perdida'); const mot = $('#pdM').value, obs = $('#pdObs').value.trim(), opId = $('#pdOP').value, opS = opsLista().find(o => o.id === opId);
    if (!opId && its.some(x => grupoCod(x.p.cod) === 'Produtos para venda')) return toast('Escolha a ordem de produção (lote) do brownie perdido'); $('#pdOk').disabled = true;
    try { await lancarEB(its.map(x => ({ p: x.p, dep: x.dep, op: 'S', qtd: x.q, obs: 'perda: ' + mot + (obs ? ' · ' + obs : '') })), 'Perda' + (opS ? ` · OP ${opS.num || ''} lote ${opS.lote || ''}` : ''));
      await registrarPerda({ origem: 'estoque', ...(opId ? { op: opId, lote: opS?.lote || '' } : {}), motivo: mot, obs, itens: its.map(x => ({ cod: x.p.cod, nome: x.p.nome, qtd: x.q, custo: custoEB(x.p) })) }); fecharModal(); toast('Perda registrada e baixada no Bling'); await telaEstoque(); }
    catch (e) { $('#pdOk').disabled = false; toast(e.message); } };
}
// saída para bonificação (degustação, brinde, amostra): baixa no Bling e fica em regras.bonificacoes, ligada ao lote quando é brownie
const MOTIVOS_BONIF = ['Degustação no ponto', 'Brinde para cliente', 'Amostra para prospecção', 'Ação / evento', 'Outro'];
function modalBonifEB(p) {
  const vend = EB.prods.filter(x => grupoCod(x.cod) === 'Produtos para venda'), p0 = p || vend[0];
  const linha = (it, k) => `<tr data-k="${k}"><td><select class="bfP" style="min-width:300px;max-width:100%">${optProds(it.id)}</select></td><td><input type="number" min="0" step="1" class="bfQ" value="${it.q ?? ''}" style="width:80px"></td><td><select class="bfD">${optDeps(it.dep)}</select></td><td><button class="mini bfX">✕</button></td></tr>`;
  const cli = S.pdvs.filter(x => CART.includes(x.etapa) || x.etapa === 'visitado' || x.etapa === 'fechado').sort((a, b) => a.nome.localeCompare(b.nome));
  modal(`<h3 style="margin-top:0">Saída para bonificação</h3><p class="psub" style="margin-top:0">Dá baixa no Bling e fica no registro de bonificações (não é perda nem venda).</p>
   <div style="overflow-x:auto"><table class="dped"><tr><th>Produto</th><th>Qtd.</th><th>Depósito</th><th></th></tr><tbody id="bfItens">${linha({ id: p0?.id, dep: p0 ? depPadraoDe(p0) : '' }, 0)}</tbody></table></div>
   <button class="mini" id="bfAdd" style="margin-top:6px">+ outro produto</button>
   <div class="row" style="gap:10px;flex-wrap:wrap"><div style="flex:1;min-width:200px"><label>Motivo</label><select id="bfM">${MOTIVOS_BONIF.map(m => `<option>${m}</option>`).join('')}</select></div>
    <div style="flex:1;min-width:220px"><label>Para quem <small style="color:var(--mute)">(opcional)</small></label><input id="bfC" list="bfCl" placeholder="Cliente ou nome" style="width:100%"><datalist id="bfCl">${cli.map(x => `<option value="${esc(x.nome)}">`).join('')}</datalist></div></div>
   <label>Lote (ordem de produção) <small style="color:var(--mute)">· para brownie</small></label><select id="bfOP"><option value="">— sem lote —</option>${opsLista().filter(o => o.tipo !== 'recheio').sort((a, b) => String(a.em).localeCompare(String(b.em))).map(o => `<option value="${esc(o.id)}">${o.num ? 'OP ' + o.num : 'Produção'} · ${dstr(o.em)} · lote ${esc(o.lote || '—')}${o.validade ? ' · val. ' + dstr(o.validade + 'T12:00') : ''}</option>`).join('')}</select>
   <label>Observação</label><input id="bfObs" style="width:100%" placeholder="Ex.: degustação na abertura do Mercado X">
   <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" onclick="fecharModal()">Cancelar</button><button class="btn pri" id="bfOk">Lançar saída</button></div>`, true);
  // sugere o lote mais antigo que ainda tem o sabor em estoque (o que deve sair primeiro)
  let opMexeu = false; const sugOP = () => { if (opMexeu) return; const pp = EB.prods.find(x => String(x.id) === document.querySelector('#bfItens .bfP')?.value); const { res } = estoquePorLote(); const r = pp && [...res].reverse().find(r => (r.q[pp.cod] || 0) > 0); $('#bfOP').value = r ? r.o.id : ''; };
  const ligar = () => { document.querySelectorAll('#bfItens .bfX').forEach(b => b.onclick = () => b.closest('tr').remove()); document.querySelectorAll('#bfItens .bfP').forEach(sel => sel.onchange = () => { const pp = EB.prods.find(x => String(x.id) === sel.value); if (pp) sel.closest('tr').querySelector('.bfD').value = depPadraoDe(pp); sugOP(); }); };
  $('#bfOP').onchange = () => opMexeu = true; setTimeout(sugOP);
  $('#bfAdd').onclick = () => { $('#bfItens').insertAdjacentHTML('beforeend', linha({ id: '', dep: '' }, Date.now())); ligar(); }; ligar();
  $('#bfOk').onclick = async () => { const its = [...document.querySelectorAll('#bfItens tr')].map(tr => ({ p: EB.prods.find(x => String(x.id) === tr.querySelector('.bfP').value), q: +tr.querySelector('.bfQ').value, dep: +tr.querySelector('.bfD').value })).filter(x => x.p && x.q > 0);
    if (!its.length) return toast('Informe o produto e a quantidade'); const mot = $('#bfM').value, obs = $('#bfObs').value.trim(), para = $('#bfC').value.trim(), opId = $('#bfOP').value, opS = opsLista().find(o => o.id === opId), pdv = S.pdvs.find(x => x.nome === para);
    $('#bfOk').disabled = true;
    try { await lancarEB(its.map(x => ({ p: x.p, dep: x.dep, op: 'S', qtd: x.q, obs: 'bonificação: ' + mot + (para ? ' · ' + para : '') + (obs ? ' · ' + obs : '') })), 'Bonificação' + (opS ? ` · lote ${opS.lote || ''}` : ''));
      const reg = { em: new Date().toISOString(), quem: S.eu?.nome || '', motivo: mot, para, ...(pdv ? { pdv_id: pdv.id } : {}), ...(opId ? { op: opId, lote: opS?.lote || '' } : {}), obs, itens: its.map(x => ({ cod: x.p.cod, nome: x.p.nome, qtd: x.q, custo: custoEB(x.p) })) };
      const ls = [reg, ...(S.base.regras.bonificacoes || [])].slice(0, 1000); await db.salvarRegra('bonificacoes', ls); S.base.regras.bonificacoes = ls;
      fecharModal(); toast('Bonificação lançada e baixada no Bling'); await telaEstoque(); }
    catch (e) { $('#bfOk').disabled = false; toast(e.message); } };
}
function bonifHtml() {
  const ini = new Date(); ini.setDate(1); ini.setHours(0, 0, 0, 0); const ls = (S.base.regras.bonificacoes || []).filter(x => new Date(x.em) >= ini);
  const un = ls.reduce((a, x) => a + (x.itens || []).reduce((b, i) => b + (+i.qtd || 0), 0), 0), val = ls.reduce((a, x) => a + (x.itens || []).reduce((b, i) => b + (+i.qtd || 0) * (+i.custo || 0), 0), 0);
  const porMot = {}; ls.forEach(x => porMot[x.motivo] = (porMot[x.motivo] || 0) + (x.itens || []).reduce((b, i) => b + (+i.qtd || 0), 0));
  return `<div class="panel"><div class="row" style="justify-content:space-between;align-items:baseline"><h3 style="margin:0">Bonificações · ${ini.toLocaleDateString('pt-BR', { month: 'long' })}</h3><button class="mini" id="ebBon">+ Saída para bonificação</button></div>
   <div class="kpis"><div class="kpi"><small>Unidades</small><b>${un}</b><small class="sub">${ls.length} saída${ls.length === 1 ? '' : 's'}</small></div><div class="kpi"><small>Custo</small><b>${brl(val)}</b><small class="sub">pelo custo de produção</small></div></div>
   ${ls.length ? `<table class="dped">${Object.entries(porMot).sort((a, b) => b[1] - a[1]).map(([m, q]) => `<tr><td>${esc(m)}</td><td style="text-align:right">${q} un.</td></tr>`).join('')}</table>
   <details style="margin-top:8px"><summary>Últimas saídas</summary><table class="dped">${ls.slice(0, 15).map(x => `<tr><td>${dstr(x.em)}</td><td>${esc(x.motivo)}${x.para ? ' · ' + esc(x.para) : ''}</td><td>${(x.itens || []).map(i => `${i.qtd} ${esc(i.nome)}`).join(', ')}</td><td>${esc(x.lote || '')}</td><td>${esc((x.quem || '').split(' ')[0])}</td></tr>`).join('')}</table></details>` : '<p class="psub">Nenhuma bonificação no mês.</p>'}</div>`;
}
// quadro de perdas (mês atual): % sobre o produzido, R$ perdido, por produto e por motivo
function perdasHtml() {
  const ini = new Date(); ini.setDate(1); ini.setHours(0, 0, 0, 0);
  const ps = (S.base.regras.perdas || []).filter(x => new Date(x.em) >= ini), prods = (S.base.regras.producoes || []).filter(x => new Date(x.em) >= ini && x.tipo !== 'recheio');
  const produzido = prods.reduce((a, x) => a + Object.values(x.itens || {}).reduce((b, i) => b + (+i.esperado || 0), 0), 0);
  const porProd = {}, porMot = {}; let val = 0, unVenda = 0;
  ps.forEach(x => (x.itens || []).forEach(i => { const v = (+i.qtd || 0) * (+i.custo || 0); val += v; const e = porProd[i.cod] = porProd[i.cod] || { nome: i.nome, q: 0, v: 0 }; e.q += +i.qtd || 0; e.v += v; porMot[x.motivo] = (porMot[x.motivo] || 0) + v; if (grupoCod(i.cod) === 'Produtos para venda') unVenda += +i.qtd || 0; }));
  const unProd = ps.filter(x => x.origem === 'produção').reduce((a, x) => a + (x.itens || []).reduce((b, i) => b + (+i.qtd || 0), 0), 0);
  return `<div class="panel"><div class="row" style="justify-content:space-between;align-items:baseline"><h3 style="margin:0">Perdas · ${ini.toLocaleDateString('pt-BR', { month: 'long' })}</h3><button class="mini" id="ebPerda">+ Registrar perda</button></div>
   ${ps.length ? `<div class="kpis" style="margin-top:8px"><div class="kpi"><small>Perdido</small><b style="color:var(--t-bad)">${brl(val)}</b><small class="sub">${ps.length} registro${ps.length > 1 ? 's' : ''}</small></div>
     <div class="kpi"><small>Perda na produção</small><b>${produzido ? (unProd / produzido * 100).toFixed(1).replace('.', ',') + '%' : '—'}</b><small class="sub">${unProd} de ${produzido} produzidos</small></div><div class="kpi"><small>Produtos de venda perdidos</small><b>${fq3(unVenda)}</b><small class="sub">na produção e no estoque</small></div></div>
    <div class="pgrid"><div><p class="ftit">Por produto</p><table class="dped">${Object.values(porProd).sort((a, b) => b.v - a.v).map(e => `<tr><td>${esc(e.nome)}</td><td style="text-align:right">${fq3(e.q)}</td><td style="text-align:right"><b>${brl(e.v)}</b></td></tr>`).join('')}</table></div>
     <div><p class="ftit">Por motivo</p><table class="dped">${Object.entries(porMot).sort((a, b) => b[1] - a[1]).map(([m, v]) => `<tr><td>${esc(m)}</td><td style="text-align:right"><b>${brl(v)}</b></td><td style="text-align:right"><small>${val ? Math.round(v / val * 100) : 0}%</small></td></tr>`).join('')}</table></div></div>` : `<p class="psub" style="margin-top:6px">Nenhuma perda registrada neste mês${produzido ? ` (${produzido} brownies produzidos)` : ''}.</p>`}</div>`;
}
// ---------- Sugestão de compras ----------
function ebSug() {
  const c = custosCfg(), sab = EB.prods.filter(p => c.sabores[p.cod]), rend = +c.receitas.find(r => r.id === 'massa')?.rend || 30, dIns = depDe('Insumos');
  EB.plano = EB.plano || Object.fromEntries(sab.map(p => [p.cod, 4])); EB.prodsPlano = EB.prodsPlano ?? 1;
  const desenha = () => {
    const qt = Object.fromEntries(sab.map(p => [p.cod, (+EB.plano[p.cod] || 0) * rend * (+EB.prodsPlano || 1)])), cons = consumoProducao(qt);
    const ls = EB.prods.filter(p => cons[p.cod] || minimoDe(p)).map(p => { const tem = Object.keys(INS_BLING).includes(p.cod) ? (EB.saldo[p.id]?.[dIns] || 0) : saldoTot(p), precisa = (cons[p.cod] || 0) + minimoDe(p), falta = Math.max(0, precisa - tem);
      const m = INS_BLING[p.cod], ins = m ? insDe(c, m[0]) : null, emb = ins && +ins.conteudo ? +ins.conteudo * m[2] : null, packs = emb && falta ? Math.ceil(falta / emb - 1e-9) : null, comprar = packs ? packs * emb : falta;
      return { p, tem, precisa, falta, emb, packs, comprar, preco: ins ? +ins.preco : null, compraTxt: ins?.compra || '' }; }).filter(x => x.falta > 0).sort((a, b) => (b.packs && b.preco ? b.packs * b.preco : 0) - (a.packs && a.preco ? a.packs * a.preco : 0));
    const tot = ls.reduce((a, x) => a + (x.packs && x.preco ? x.packs * x.preco : x.comprar * custoEB(x.p)), 0);
    $('#ebCorpo').innerHTML = `<div class="panel"><h3>Produção planejada</h3><p class="psub">A sugestão compara o que essa produção vai usar (mais o estoque mínimo) com o que tem hoje no depósito Insumos.</p>
      <div class="row" style="gap:12px;flex-wrap:wrap;align-items:flex-end">${sab.map(p => `<label>${esc(p.nome.replace(/^Brownie /, ''))}<br><input type="number" min="0" class="sgF" data-c="${p.cod}" value="${EB.plano[p.cod] ?? 0}" style="width:70px"> formas</label>`).join('')}
       <label>Quantas produções<br><input type="number" min="1" id="sgN" value="${EB.prodsPlano}" style="width:70px"></label><div style="padding-bottom:6px"><b>${Object.values(qt).reduce((a, b) => a + b, 0)} brownies</b></div></div></div>
     <div class="panel" style="overflow-x:auto"><h3>O que comprar</h3>${ls.length ? `<table class="dped"><tr><th><input type="checkbox" id="sgAll" checked></th><th>Insumo</th><th style="text-align:right">Precisa</th><th style="text-align:right">Tem</th><th style="text-align:right">Falta</th><th style="text-align:right">Comprar</th><th style="text-align:right">Custo</th></tr>
       ${ls.map((x, i) => `<tr><td><input type="checkbox" class="sgC" data-i="${i}" checked></td><td>${esc(x.p.nome)}</td><td style="text-align:right">${fq3(x.precisa)} ${unidCod(x.p.cod)}</td><td style="text-align:right">${fq3(x.tem)}</td><td style="text-align:right;color:var(--t-bad)"><b>${fq3(x.falta)}</b></td>
        <td style="text-align:right"><b>${x.packs ? `${x.packs} × ${esc(x.compraTxt || fq3(x.emb) + ' ' + unidCod(x.p.cod))}` : fq3(x.comprar) + ' ' + unidCod(x.p.cod)}</b></td><td style="text-align:right">${x.packs && x.preco ? brl(x.packs * x.preco) : custoEB(x.p) ? brl(x.comprar * custoEB(x.p)) : '—'}</td></tr>`).join('')}
       <tr style="font-weight:700"><td></td><td>Total estimado</td><td></td><td></td><td></td><td></td><td style="text-align:right">${brl(tot)}</td></tr></table>
       <div class="row" style="justify-content:flex-end;margin-top:10px;gap:8px"><button class="btn" id="sgCopy">Copiar lista</button><button class="btn pri" id="sgPC">Criar pedido de compra com os marcados</button></div>` : '<p class="empty">Nada a comprar para essa produção: o estoque cobre.</p>'}</div>`;
    document.querySelectorAll('.sgF').forEach(i => i.onchange = () => { EB.plano[i.dataset.c] = Math.max(0, +i.value || 0); desenha(); });
    $('#sgN').onchange = e => { EB.prodsPlano = Math.max(1, +e.target.value || 1); desenha(); };
    if ($('#sgAll')) $('#sgAll').onchange = e => document.querySelectorAll('.sgC').forEach(x => x.checked = e.target.checked);
    const marcados = () => [...document.querySelectorAll('.sgC:checked')].map(x => ls[+x.dataset.i]);
    if ($('#sgCopy')) $('#sgCopy').onclick = async () => { const t = '*Compras · Jaeger\'s*\n' + marcados().map(x => `• ${x.p.nome}: ${x.packs ? x.packs + ' × ' + (x.compraTxt || fq3(x.emb) + ' ' + unidCod(x.p.cod)) : fq3(x.comprar) + ' ' + unidCod(x.p.cod)}`).join('\n'); try { await navigator.clipboard.writeText(t); toast('Lista copiada'); } catch (e) { prompt('Copie a lista:', t); } };
    if ($('#sgPC')) $('#sgPC').onclick = () => { const m = marcados(); if (!m.length) return toast('Marque pelo menos um item'); modalPedidoCompra({ itens: m.map(x => ({ id: x.p.id, qtd: Math.round(x.comprar * 1000) / 1000, valor: x.packs && x.preco ? Math.round(x.packs * x.preco / x.comprar * 100) / 100 : custoEB(x.p) ? Math.round(custoEB(x.p) * 100) / 100 : '' })), obs: 'Sugestão de compras do app' }); };
  };
  desenha();
}
// ---------- Conferência (contagem) ----------
// último balanço (conferência) do depósito: o que foi contado, o que o sistema tinha e a diferença
function ultBalancoHtml(dep) {
  const ls = (S.base.regras.conferencias || []).map((x, i) => ({ ...x, i })).filter(x => String(x.dep) === String(dep)), u = ls[0];
  if (!u) { // antes do registro de conferências: mostra os últimos ajustes de balanço feitos neste depósito
    const nome = depNome(dep), bs = (S.base.regras.est_log || []).filter(x => x.op === 'B' && x.dep === nome); if (!bs.length) return `<div class="panel"><h3>Último balanço</h3><p class="psub">Nenhum balanço registrado neste depósito ainda.</p></div>`;
    const dia = bs[0].em.slice(0, 10), doDia = bs.filter(x => x.em.slice(0, 10) === dia);
    return `<div class="panel"><h3>Último balanço · ${dstr(bs[0].em)}</h3><p class="psub">${esc((bs[0].quem || '').split(' ')[0])} · ${doDia.length} ite${doDia.length === 1 ? 'm ajustado' : 'ns ajustados'} (antes do registro completo da conferência, só os ajustes)</p>
     <table class="dped"><tr><th>Produto</th><th style="text-align:right">Saldo ajustado para</th></tr>${doDia.map(x => `<tr><td>${esc(x.nome)}</td><td style="text-align:right">${fq3(x.qtd)} ${unidCod(x.cod)}</td></tr>`).join('')}</table></div>`;
  }
  const difs = u.itens.filter(i => Math.abs(i.contado - i.sis) > 1e-6), vDif = difs.reduce((a, i) => a + (i.contado - i.sis) * (+i.custo || 0), 0);
  return `<div class="panel"><div class="row" style="justify-content:space-between;align-items:baseline"><h3 style="margin:0">Último balanço · ${dstr(u.em)} ${new Date(u.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</h3><button class="mini cbVer" data-i="${u.i}">Ver tudo</button></div>
   <div class="kpis"><div class="kpi"><small>Itens contados</small><b>${u.itens.length}</b><small class="sub">por ${esc((u.quem || '—').split(' ')[0])}</small></div><div class="kpi"><small>Com diferença</small><b style="color:${difs.length ? 'var(--car-d)' : 'var(--t-ok)'}">${difs.length}</b><small class="sub">${u.itens.length ? Math.round((1 - difs.length / u.itens.length) * 100) + '% batendo' : ''}</small></div><div class="kpi"><small>Valor da diferença</small><b style="color:${vDif < 0 ? 'var(--t-bad)' : 'inherit'}">${brl(vDif)}</b><small class="sub">pelo custo</small></div></div>
   ${difs.length ? `<table class="dped"><tr><th>Produto</th><th style="text-align:right">Sistema</th><th style="text-align:right">Contado</th><th style="text-align:right">Diferença</th></tr>${difs.map(i => { const d = i.contado - i.sis; return `<tr><td>${esc(i.nome)}</td><td style="text-align:right">${fq3(i.sis)}</td><td style="text-align:right">${fq3(i.contado)}</td><td style="text-align:right;color:${d > 0 ? 'var(--t-ok)' : 'var(--t-bad)'}">${d > 0 ? '+' : ''}${fq3(d)} ${esc(i.un || '')}</td></tr>`; }).join('')}</table>` : '<p class="psub">Tudo batendo com o sistema.</p>'}
   ${ls.length > 1 ? `<details style="margin-top:8px"><summary>Balanços anteriores deste depósito (${ls.length - 1})</summary><table class="dped">${ls.slice(1, 12).map(x => `<tr><td>${dstr(x.em)}</td><td>${esc((x.quem || '').split(' ')[0])}</td><td>${x.itens.length} contados · ${x.itens.filter(i => Math.abs(i.contado - i.sis) > 1e-6).length} com diferença</td><td><button class="mini cbVer" data-i="${x.i}">Ver</button></td></tr>`).join('')}</table></details>` : ''}</div>`;
}
function verBalanco(x) {
  modal(`<h3 style="margin-top:0">Balanço · ${esc(x.depNome || '')} · ${dstr(x.em)}</h3><p class="psub" style="margin-top:0">por ${esc(x.quem || '—')}</p><div style="overflow-x:auto"><table class="dped"><tr><th>Produto</th><th style="text-align:right">Sistema</th><th style="text-align:right">Contado</th><th style="text-align:right">Diferença</th></tr>
   ${x.itens.map(i => { const d = i.contado - i.sis; return `<tr><td>${esc(i.nome)}</td><td style="text-align:right">${fq3(i.sis)}</td><td style="text-align:right">${fq3(i.contado)}</td><td style="text-align:right;color:${d > 0 ? 'var(--t-ok)' : d < 0 ? 'var(--t-bad)' : 'var(--mute)'}">${Math.abs(d) > 1e-6 ? (d > 0 ? '+' : '') + fq3(d) : '='} ${esc(i.un || '')}</td></tr>`; }).join('')}</table></div>
   <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" onclick="fecharModal()">Fechar</button></div>`, true);
}
function ebConf() {
  EB.cDep = EB.cDep || depDe('Insumos') || EB.deps[0]?.id; EB.cont = EB.cont || {};
  const grupo = EB.deps.find(d => String(d.id) === String(EB.cDep))?.nome || '', ps = EB.prods.filter(p => grupoCod(p.cod) === grupo || (EB.saldo[p.id]?.[EB.cDep] || 0) !== 0);
  const desenha = () => {
    const cont = ps.filter(p => EB.cont[p.id] != null && EB.cont[p.id] !== ''), dif = cont.filter(p => Math.abs(+EB.cont[p.id] - (EB.saldo[p.id]?.[EB.cDep] || 0)) > 1e-6);
    $('#ebCorpo').innerHTML = `<div class="panel"><h3>Conferência de estoque</h3><p class="psub">Conte o que tem no depósito e digite. Só os itens que você preencher e que estiverem diferentes viram ajuste (balanço) no Bling.</p>
      <label>Depósito</label><select id="cfD">${optDeps(EB.cDep)}</select>
      <div style="overflow-x:auto"><table class="dped" style="margin-top:8px"><tr><th>Produto</th><th>Un.</th><th style="text-align:right">No sistema</th><th style="text-align:right">Contado</th><th style="text-align:right">Diferença</th></tr>
       ${ps.map(p => { const sis = EB.saldo[p.id]?.[EB.cDep] || 0, ct = EB.cont[p.id], d = ct != null && ct !== '' ? +ct - sis : null; return `<tr><td>${esc(p.nome)} <small style="color:var(--mute)">${esc(p.cod)}</small></td><td><small>${unidCod(p.cod)}</small></td><td style="text-align:right">${fq3(sis)}</td><td style="text-align:right"><input type="number" step="any" min="0" class="cfQ" data-p="${p.id}" value="${ct ?? ''}" style="width:90px;text-align:right"></td><td style="text-align:right;color:${d > 0 ? 'var(--t-ok)' : d < 0 ? 'var(--t-bad)' : 'inherit'}">${d == null ? '' : d ? (d > 0 ? '+' : '') + fq3(d) : '='}</td></tr>`; }).join('')}</table></div>
      <div class="row" style="justify-content:flex-end;margin-top:10px;gap:8px"><button class="btn" id="cfLimpa">Limpar</button><button class="btn pri" id="cfOk" ${cont.length ? '' : 'disabled'}>${dif.length ? `Registrar e ajustar ${dif.length} item${dif.length === 1 ? '' : 's'} no Bling` : 'Registrar conferência (sem diferenças)'}</button></div></div>${ultBalancoHtml(EB.cDep)}`;
    $('#cfD').onchange = e => { EB.cDep = e.target.value; EB.cont = {}; ebConf(); };
    document.querySelectorAll('.cfQ').forEach(i => i.onchange = () => { EB.cont[i.dataset.p] = i.value; const y = window.scrollY; desenha(); window.scrollTo(0, y); });
    $('#cfLimpa').onclick = () => { EB.cont = {}; desenha(); };
    document.querySelectorAll('.cbVer').forEach(b => b.onclick = () => { const x = (S.base.regras.conferencias || [])[+b.dataset.i]; if (x) verBalanco(x); });
    $('#cfOk').onclick = async () => { if (dif.length && !confirm(`Ajustar ${dif.length} item(s) no depósito ${depNome(EB.cDep)}? O saldo de cada um fica igual ao contado.`)) return; $('#cfOk').disabled = true;
      try { if (dif.length) await lancarEB(dif.map(p => ({ p, dep: +EB.cDep, op: 'B', qtd: +EB.cont[p.id], obs: 'conferência' })), 'Conferência ' + dstr(new Date().toISOString()));
        const reg = { em: new Date().toISOString(), quem: S.eu?.nome || '', dep: String(EB.cDep), depNome: depNome(EB.cDep), itens: cont.map(p => ({ cod: p.cod, nome: p.nome, un: unidCod(p.cod), sis: EB.saldo[p.id]?.[EB.cDep] || 0, contado: +EB.cont[p.id], custo: custoEB(p) })) };
        const ls = [reg, ...(S.base.regras.conferencias || [])].slice(0, 200); await db.salvarRegra('conferencias', ls).catch(() => { }); S.base.regras.conferencias = ls;
        EB.cont = {}; toast(dif.length ? 'Conferência registrada e ajustada no Bling' : 'Conferência registrada'); await telaEstoque(); }
      catch (e) { $('#cfOk').disabled = false; toast(e.message); } };
  };
  desenha();
}
