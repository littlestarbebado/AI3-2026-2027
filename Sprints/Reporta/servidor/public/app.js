'use strict';
const $ = id => document.getElementById(id);
const CATEGORIAS_INICIAIS = [
  { id: 'buraco', nome: 'Buraco no pavimento', raio: 15 }, { id: 'semaforo', nome: 'Semáforo avariado', raio: 20 },
  { id: 'iluminacao', nome: 'Iluminação pública', raio: 30 }, { id: 'sinalizacao', nome: 'Sinalização danificada', raio: 25 }, { id: 'outro', nome: 'Outro', raio: 20 }
];
let cidadao; let registo; let falhas = 0; let temporizador; let espera = false; let usaPlanoB = true; let emPedido = false; let instalacao;
// Função do Anexo, usada sem alterar os cálculos.
function tempoDeEspera(falhas) {
  const segundos = [1, 2, 4, 8, 16, 32, 60];
  const base = segundos[Math.min(falhas, segundos.length) - 1];
  const variacao = 0.7 + Math.random() * 0.6;
  return Math.round(base * variacao * 1000);
}
function mostrarRede() { $('rede').textContent = navigator.onLine ? 'Rede disponível — a sincronização confirma o servidor' : 'Sem ligação — podes continuar a comunicar'; }
function proximaTentativa() {
  if (!usaPlanoB || temporizador || !navigator.onLine) return;
  const tempo = tempoDeEspera(++falhas);
  $('estado-sync').textContent = `Não foi possível sincronizar. Nova tentativa em cerca de ${Math.round(tempo / 1000)} s. Os dados continuam guardados.`;
  espera = true;
  temporizador = setTimeout(() => { temporizador = null; espera = false; void pedirSync(); }, tempo);
}
async function pedirSync(forcar = false) {
  if (!registo || !navigator.onLine || emPedido || (espera && !forcar)) return;
  emPedido = true;
  if (forcar && temporizador) { clearTimeout(temporizador); temporizador = null; espera = false; }
  try {
    $('estado-sync').textContent = 'A sincronizar…';
    if ('sync' in registo) {
      try { await registo.sync.register('sincronizar-reporta'); usaPlanoB = false; }
      catch (_) { usaPlanoB = true; }
    } else usaPlanoB = true;
    // Uma tentativa imediata; o evento sync assegura a tentativa futura com a página fechada.
    const worker = registo.active || navigator.serviceWorker.controller;
    if (!worker) throw new Error('Service worker ainda não está ativo.');
    worker.postMessage({ tipo: 'sincronizar' });
  } catch (e) { $('estado-sync').textContent = e.message; proximaTentativa(); }
  finally { emPedido = false; }
}
async function persistencia() {
  try {
    if (navigator.storage && navigator.storage.persist && !await BD.lerMeta('persistencia-pedida')) {
      const concedida = await navigator.storage.persist(); await BD.guardarMeta('persistencia-pedida', true);
      $('armazenamento').textContent = concedida ? 'Armazenamento persistente autorizado. Apagar os dados do browser continua a eliminar comunicações locais.' : 'O browser pode libertar espaço e apagar dados locais. Mantém as pendentes sincronizadas.';
    }
  } catch (_) { $('armazenamento').textContent = 'Não foi possível pedir armazenamento persistente; a comunicação continua guardada localmente.'; }
}
async function guardar(dados) {
  await BD.acrescentarPendente(dados, cidadao); await renderizar();
  void persistencia(); void pedirSync();
}
const estados = { aberta: 'Aberta', 'em-resolucao': 'Em resolução', resolvida: 'Resolvida' };
function paragrafo(texto, classe) { const p = document.createElement('p'); p.textContent = texto; if (classe) p.className = classe; return p; }
async function renderizar() {
  const vista = await BD.lerVista(cidadao); const mapa = new Map(vista.ocorrencias.map(o => [o.id, o]));
  const itens = [...vista.pendentes.map(p => ({ p, id: p.idLocal })), ...vista.minhas.map(m => ({ m, id: m.idLocal }))].sort((a, b) => b.id - a.id);
  const frag = document.createDocumentFragment();
  if (!itens.length) frag.append(paragrafo('Ainda não há comunicações. Usa o formulário para começar.'));
  for (const { p, m } of itens) {
    const artigo = document.createElement('article'); artigo.className = 'comunicacao';
    const o = m && mapa.get(m.ocorrenciaId); const titulo = document.createElement('h3'); titulo.textContent = p ? (p.origem && p.origem.descricao || p.pedido.descricao || 'Reforço de ocorrência') : (o && o.descricao || 'Comunicação enviada'); artigo.append(titulo);
    let texto;
    if (p) texto = p.erro ? 'Erro: ' + p.erro : `Por enviar (${p.tentativas} tentativas)`;
    else if (m.resultado === 'criada') texto = `Criada — n.º ${m.ocorrenciaId}`;
    else if (m.resultado === 'reforcada') texto = `Juntada à n.º ${m.ocorrenciaId} (${o ? o.comunicacoes : '?'} comunicações)`;
    else texto = 'Já tinha comunicado';
    artigo.append(paragrafo(texto, 'selo' + (p && p.erro ? ' erro' : '')));
    if (o) artigo.append(paragrafo('Estado atual: ' + (estados[o.estado] || o.estado)));
    if (p && p.erroStatus === 410 && p.origem) {
      const botao = document.createElement('button'); botao.type = 'button'; botao.textContent = 'Comunicar como nova';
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
  $('lista').replaceChildren(frag); $('contagem').textContent = String(itens.length);
}
async function mensagemSW(e) {
  const d = e.data || {};
  try {
    if (d.tipo === 'sincronizado') {
      clearTimeout(temporizador); temporizador = null; espera = false; falhas = 0;
      $('estado-sync').textContent = `Sincronizado: ${d.criadas} criadas, ${d.reforcadas} reforçadas, ${d.recebidas} atualizadas. ${d.porEnviar} por enviar ou com erro.`;
      const categorias = await BD.lerMeta('categorias'); if (categorias) Formulario.definirCategorias(categorias);
    } else if (d.tipo === 'identificacao-necessaria') {
      clearTimeout(temporizador); temporizador = null; espera = false;
      $('estado-sync').textContent = 'Identificação recusada. As pendentes foram preservadas; confirma a configuração do servidor.';
    } else if (d.tipo === 'falha-sincronizacao') {
      $('estado-sync').textContent = 'Falha ao sincronizar. Os dados continuam guardados. ' + d.mensagem; proximaTentativa();
    } else return;
    await renderizar();
  } catch (e) { $('estado-sync').textContent = 'Erro ao atualizar dados locais: ' + e.message; }
}
async function iniciar() {
  mostrarRede(); cidadao = await BD.obterCidadao(); $('cidadao').textContent = 'Identificador deste dispositivo: ' + cidadao;
  Formulario.iniciar(guardar, await BD.lerMeta('categorias') || CATEGORIAS_INICIAIS); await renderizar();
  if (!('serviceWorker' in navigator)) { $('estado-sync').textContent = 'Service workers indisponíveis. Os dados podem ser guardados, mas este browser não consegue sincronizar.'; return; }
  navigator.serviceWorker.addEventListener('message', mensagemSW);
  await navigator.serviceWorker.register('/sw.js'); registo = await navigator.serviceWorker.ready;
  $('estado-sync').textContent = navigator.onLine ? 'Service worker ativo. A pedir sincronização…' : 'Sem ligação. Os dados serão enviados quando for possível.';
  await pedirSync();
}
$('sincronizar').addEventListener('click', () => void pedirSync(true));
window.addEventListener('online', () => { mostrarRede(); void pedirSync(true); });
window.addEventListener('offline', () => { mostrarRede(); $('estado-sync').textContent = 'Sem ligação. As comunicações ficam guardadas neste dispositivo.'; });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void pedirSync(); });
// Pull periódico enquanto a página está visível, para receber estados administrativos.
setInterval(() => { if (document.visibilityState === 'visible' && !espera) void pedirSync(); }, 30000);
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); instalacao = e; $('instalar').hidden = false; });
$('instalar').addEventListener('click', async () => { if (instalacao) { await instalacao.prompt(); instalacao = null; $('instalar').hidden = true; } });
void iniciar().catch(e => { $('estado-sync').textContent = 'Não foi possível preparar a aplicação: ' + e.message; });
