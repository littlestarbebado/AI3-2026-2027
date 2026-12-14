'use strict';
const $ = id => document.getElementById(id);
const CATEGORIAS_INICIAIS = [
  { id: 'buraco', nome: 'Buraco no pavimento', raio: 15 },
  { id: 'semaforo', nome: 'Semáforo avariado', raio: 20 },
  { id: 'iluminacao', nome: 'Iluminação pública', raio: 30 },
  { id: 'sinalizacao', nome: 'Sinalização danificada', raio: 25 },
  { id: 'outro', nome: 'Outro', raio: 20 }
];
let cidadao; let sessao = { autenticado: false };
let registo; let falhas = 0; let temporizador; let espera = false; let usaPlanoB = true; let emPedido = false; let instalacao;

function ehConta(id) { return typeof id === 'string' && id.includes(':'); }
function identidadeAtiva() { return sessao && sessao.autenticado && sessao.conta ? sessao.conta : cidadao; }
function identidadesVisiveis() {
  const lista = [cidadao];
  if (sessao && sessao.conta) lista.push(sessao.conta);
  return lista;
}

// Função do Anexo, usada sem alterar os cálculos.
function tempoDeEspera(falhas) {
  const segundos = [1, 2, 4, 8, 16, 32, 60];
  const base = segundos[Math.min(falhas, segundos.length) - 1];
  const variacao = 0.7 + Math.random() * 0.6;
  return Math.round(base * variacao * 1000);
}

function mostrarRede() {
  $('rede').textContent = navigator.onLine
    ? '● Rede disponível — a sincronização confirma o servidor'
    : '○ Sem ligação — podes continuar a comunicar';
}

function atualizarUISessao() {
  const autenticado = Boolean(sessao && sessao.autenticado);
  if (autenticado) {
    const fornecedor = sessao.fornecedor === 'github' ? 'GitHub' : (sessao.fornecedor || 'Conta');
    $('sessao-estado').textContent = `Sessão iniciada: ${sessao.nome} (${fornecedor})`;
    $('entrar-oauth').hidden = true;
    $('sair-oauth').hidden = false;
    $('aviso-sessao').hidden = true;
  } else {
    $('sessao-estado').textContent = 'Modo anónimo';
    $('entrar-oauth').hidden = false;
    $('sair-oauth').hidden = true;
  }
}

async function consultarSessao() {
  const guardada = await BD.lerMeta('sessao');
  if (guardada) { sessao = guardada; atualizarUISessao(); }
  if (!navigator.onLine) return;
  try {
    const r = await fetch('/v1/sessao', { credentials: 'same-origin', cache: 'no-store' });
    if (r.ok) {
      const dados = await r.json();
      sessao = dados;
      await BD.guardarMeta('sessao', dados);
      atualizarUISessao();
    }
  } catch (_) {
    // Sem rede ou servidor temporariamente indisponível: mantém última sessão conhecida em meta.
  }
}

async function terminarSessao() {
  $('sair-oauth').disabled = true;
  try {
    await fetch('/v1/sessao', { method: 'DELETE', credentials: 'same-origin', cache: 'no-store' });
    sessao = { autenticado: false };
    await BD.guardarMeta('sessao', sessao);
    atualizarUISessao();
    $('auth-estado').textContent = 'Sessão terminada. As pendentes e o histórico local foram preservados.';
    await renderizar();
  } catch (_) {
    $('auth-estado').textContent = 'Não foi possível terminar a sessão agora. Tenta novamente quando tiveres ligação.';
  } finally {
    $('sair-oauth').disabled = false;
  }
}

function tratarRetornoAuth() {
  const params = new URLSearchParams(window.location.search);
  const estado = params.get('auth');
  if (!estado) return false;
  if (estado === 'ok') {
    $('auth-estado').textContent = 'Sessão iniciada com sucesso. A sincronizar comunicações…';
  } else if (estado === 'recusado') {
    $('auth-estado').textContent = 'Entrada com GitHub cancelada. Podes continuar a comunicar anonimamente.';
  } else if (estado === 'erro') {
    $('auth-estado').textContent = 'Não foi possível concluir a autenticação com GitHub. Tenta novamente.';
  }
  window.history.replaceState({}, '', window.location.pathname);
  return estado === 'ok';
}

function proximaTentativa() {
  if (!usaPlanoB || temporizador || !navigator.onLine) return;
  const tempo = tempoDeEspera(++falhas);
  $('estado-sync').textContent = `Não foi possível sincronizar. Nova tentativa em cerca de ${Math.round(tempo / 1000)} s. Os dados continuam guardados.`;
  espera = true;
  temporizador = setTimeout(() => { temporizador = null; espera = false; void pedirSync(); }, tempo);
}

async function pedirSync(forcar = false) {
  if (!registo || emPedido || (espera && !forcar)) return;
  emPedido = true;
  if (forcar && temporizador) { clearTimeout(temporizador); temporizador = null; espera = false; }
  try {
    if ('sync' in registo) {
      try { await registo.sync.register('sincronizar-reporta'); usaPlanoB = false; }
      catch (_) { usaPlanoB = true; }
    } else usaPlanoB = true;
    if (!navigator.onLine) {
      $('estado-sync').textContent = usaPlanoB
        ? 'Sem ligação. A sincronização será retomada com a página aberta quando a rede voltar.'
        : 'Sem ligação. Sincronização em segundo plano pedida ao browser.';
      return;
    }
    $('estado-sync').textContent = 'A sincronizar…';
    const worker = registo.active || navigator.serviceWorker.controller;
    if (!worker) throw new Error('Service worker ainda não está ativo.');
    worker.postMessage({ tipo: 'sincronizar' });
  } catch (e) { $('estado-sync').textContent = e.message; proximaTentativa(); }
  finally { emPedido = false; }
}

async function persistencia() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      const concedida = await navigator.storage.persist();
      await BD.guardarMeta('persistencia-pedida', { pedidaEm: new Date().toISOString(), concedida });
      $('armazenamento').textContent = concedida
        ? 'Armazenamento persistente autorizado (navigator.storage.persist() = true). Apagar os dados do browser continua a eliminar comunicações locais.'
        : 'Armazenamento persistente não concedido (navigator.storage.persist() = false). O browser pode libertar espaço em falta de memória; mantém as pendentes sincronizadas.';
    } else {
      $('armazenamento').textContent = 'Este browser não expõe navigator.storage.persist(); as comunicações continuam guardadas em IndexedDB.';
    }
  } catch (_) {
    $('armazenamento').textContent = 'Não foi possível pedir armazenamento persistente; a comunicação continua guardada localmente.';
  }
}

async function guardar(dados) {
  await BD.acrescentarPendente(dados, identidadeAtiva());
  await renderizar();
  void pedirSync();
}

const estados = { aberta: 'Aberta', 'em-resolucao': 'Em resolução', resolvida: 'Resolvida' };
function paragrafo(texto, classe) { const p = document.createElement('p'); p.textContent = texto; if (classe) p.className = classe; return p; }

async function renderizar() {
  const vista = await BD.lerVista(identidadesVisiveis());
  const mapa = new Map(vista.ocorrencias.map(o => [o.id, o]));
  const itens = [
    ...vista.pendentes.map(p => ({ p, ordem: new Date(p.criadaEm || 0).getTime() || Number(p.idLocal) || 0 })),
    ...vista.minhas.map(m => ({ m, ordem: new Date(m.enviadaEm || 0).getTime() || Number(m.idLocal) || 0 }))
  ].sort((a, b) => b.ordem - a.ordem);

  const frag = document.createDocumentFragment();
  if (!itens.length) frag.append(paragrafo('Ainda não há comunicações. Usa o formulário para começar.'));

  for (const { p, m } of itens) {
    const artigo = document.createElement('article');
    artigo.className = 'comunicacao';
    const o = m && mapa.get(m.ocorrenciaId);
    const titulo = document.createElement('h3');
    titulo.textContent = p
      ? (p.origem && p.origem.descricao || p.pedido.descricao || 'Reforço de ocorrência')
      : (o && o.descricao || 'Comunicação enviada');
    artigo.append(titulo);

    let texto;
    let classeSelo = 'selo ';
    if (p) {
      if (p.erro) {
        texto = '⚠ Erro: ' + p.erro;
        classeSelo += 'erro';
      } else {
        texto = `⏳ Por enviar (${p.tentativas} tentativas)`;
        classeSelo += 'pendente';
      }
    } else if (m.resultado === 'criada') {
      texto = `✓ Criada — n.º ${m.ocorrenciaId}`;
      classeSelo += 'enviada';
    } else if (m.resultado === 'reforcada') {
      texto = `✓ Juntada à n.º ${m.ocorrenciaId} (${o ? o.comunicacoes : '?'} comunicações)`;
      classeSelo += 'enviada';
    } else if (m.resultado === 'sincronizada') {
      texto = `✓ Sincronizada da conta — n.º ${m.ocorrenciaId} (${o ? o.comunicacoes : '?'} comunicações)`;
      classeSelo += 'enviada';
    } else {
      texto = '✓ Já tinha comunicado';
      classeSelo += 'enviada';
    }
    artigo.append(paragrafo(texto, classeSelo));

    if (o) {
      artigo.append(paragrafo(`Estado atual: [${estados[o.estado] || o.estado}] · ${o.comunicacoes} comunicações`, 'estado-ocorrencia'));
    }

    const origemIdentidade = p ? p.cidadao : m.cidadao;
    artigo.append(paragrafo(ehConta(origemIdentidade) ? `Identidade: Conta (${origemIdentidade})` : 'Identidade: Dispositivo anónimo', 'origem-id'));

    if (p && p.erroStatus === 410 && p.origem) {
      const botao = document.createElement('button');
      botao.type = 'button';
      botao.textContent = 'Comunicar como nova';
      botao.onclick = async () => {
        botao.disabled = true;
        try {
          await guardar({ tipo: 'ocorrencia', pedido: { ...p.origem, recusadas: [] }, origem: p.origem, fotografia: p.fotografiaOrigem });
          $('estado-sync').textContent = 'Nova comunicação guardada. O erro anterior fica no histórico.';
        } catch (e) { botao.disabled = false; $('estado-sync').textContent = e.message; }
      };
      artigo.append(botao);
    }
    frag.append(artigo);
  }
  $('lista').replaceChildren(frag);
  $('contagem').textContent = String(itens.length);
}

async function mensagemSW(e) {
  const d = e.data || {};
  try {
    if (d.tipo === 'sincronizado') {
      clearTimeout(temporizador); temporizador = null; espera = false; falhas = 0;
      $('aviso-sessao').hidden = true;
      $('estado-sync').textContent = `Sincronizado: ${d.criadas} criadas, ${d.reforcadas} reforçadas, ${d.recebidas} atualizadas. ${d.porEnviar} por enviar ou com erro.`;
      const categorias = await BD.lerMeta('categorias');
      if (categorias) Formulario.definirCategorias(categorias);
    } else if (d.tipo === 'sessao-expirada') {
      clearTimeout(temporizador); temporizador = null; espera = false; falhas = 0;
      $('aviso-sessao').hidden = false;
      $('estado-sync').textContent = 'Sessão expirada. As pendentes foram preservadas; entra de novo para continuar a sincronizar.';
    } else if (d.tipo === 'identificacao-necessaria') {
      clearTimeout(temporizador); temporizador = null; espera = false;
      $('estado-sync').textContent = 'Identificação recusada. As pendentes foram preservadas; confirma a configuração do servidor.';
    } else if (d.tipo === 'falha-sincronizacao') {
      $('estado-sync').textContent = 'Falha ao sincronizar. Os dados continuam guardados. ' + d.mensagem;
      proximaTentativa();
    } else return;
    await renderizar();
  } catch (err) {
    $('estado-sync').textContent = 'Erro ao atualizar dados locais: ' + err.message;
  }
}

async function iniciar() {
  mostrarRede();
  cidadao = await BD.obterCidadao();
  $('cidadao').textContent = 'Identificador deste dispositivo: ' + cidadao;

  // Pedir armazenamento persistente no arranque (registo Chrome e Firefox — CA1).
  void persistencia();

  const entrouAgora = tratarRetornoAuth();
  await consultarSessao();

  Formulario.iniciar(guardar, await BD.lerMeta('categorias') || CATEGORIAS_INICIAIS);
  await renderizar();

  if (!('serviceWorker' in navigator)) {
    $('estado-sync').textContent = 'Service workers indisponíveis. Os dados podem ser guardados, mas este browser não consegue sincronizar.';
    return;
  }
  navigator.serviceWorker.addEventListener('message', mensagemSW);
  await navigator.serviceWorker.register('/sw.js');
  registo = await navigator.serviceWorker.ready;
  $('estado-sync').textContent = navigator.onLine
    ? 'Service worker ativo. A pedir sincronização…'
    : 'Sem ligação. Os dados serão enviados quando for possível.';
  await pedirSync(entrouAgora);
}

$('sincronizar').addEventListener('click', () => void pedirSync(true));
$('sair-oauth').addEventListener('click', () => void terminarSessao());
window.addEventListener('online', () => { mostrarRede(); void consultarSessao().then(() => pedirSync(true)); });
window.addEventListener('offline', () => { mostrarRede(); $('estado-sync').textContent = 'Sem ligação. As comunicações ficam guardadas neste dispositivo.'; });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void pedirSync(); });
// Pull periódico enquanto a página está visível, para receber estados administrativos e alterações de outros dispositivos.
setInterval(() => { if (document.visibilityState === 'visible' && !espera) void pedirSync(); }, 30000);
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); instalacao = e; $('instalar').hidden = false; });
$('instalar').addEventListener('click', async () => { if (instalacao) { await instalacao.prompt(); instalacao = null; $('instalar').hidden = true; } });
void iniciar().catch(e => { $('estado-sync').textContent = 'Não foi possível preparar a aplicação: ' + e.message; });
