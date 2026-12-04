'use strict';
// Só carregado pelo SW. A página nunca faz POST à API.
async function fotografiaDataURL(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binario = '';
  for (let i = 0; i < bytes.length; i += 8192) binario += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return 'data:image/jpeg;base64,' + btoa(binario);
}
async function pedidoRede(url, opcoes = {}) {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15000);
  try { return await fetch(url, { ...opcoes, cache: 'no-store', signal: controller.signal }); }
  finally { clearTimeout(timer); }
}
async function executarSincronizacao() {
  const cidadao = await BD.obterCidadao();
  const resultado = { tipo: 'sincronizado', criadas: 0, reforcadas: 0, recusadas: 0, recebidas: 0, porEnviar: 0 };
  const categorias = await pedidoRede('/v1/categorias');
  if (!categorias.ok) throw new Error('Não foi possível atualizar categorias.');
  await BD.guardarMeta('categorias', await categorias.json());
  const fila = await BD.lerPendentesDe(cidadao);
  for (const p of fila) {
    if (p.erro) continue; // Retida para o cidadão corrigir; nunca repetir um erro definitivo.
    const corpo = { ...p.pedido };
    if (p.fotografia) corpo.fotografia = await fotografiaDataURL(p.fotografia);
    await BD.registarTentativa(p.idLocal);
    const url = p.tipo === 'reforco' ? `/v1/ocorrencias/${encodeURIComponent(p.ocorrenciaId)}/reforcos` : '/v1/ocorrencias';
    const resposta = await pedidoRede(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cidadao': cidadao, 'Idempotency-Key': p.chave }, body: JSON.stringify(corpo) });
    if (resposta.status === 401) {
      resultado.tipo = 'identificacao-necessaria'; resultado.porEnviar = (await BD.lerPendentesDe(cidadao)).length; return resultado;
    }
    if (resposta.status >= 500) throw new Error('Servidor temporariamente indisponível (' + resposta.status + ').');
    if ([400, 404, 409, 410].includes(resposta.status)) {
      const detalhe = await resposta.json().catch(() => ({}));
      await BD.marcarErro(p.idLocal, detalhe.mensagem || 'Pedido recusado: ' + resposta.status, resposta.status); resultado.recusadas++; continue;
    }
    if (![200, 201].includes(resposta.status)) {
      // Outras recusas permanentes (por exemplo 413): mostrar sem perder a pendente.
      await BD.marcarErro(p.idLocal, 'Resposta inesperada: ' + resposta.status, resposta.status); resultado.recusadas++; continue;
    }
    const dados = await resposta.json();
    if (!dados.ocorrencia || !['criada', 'reforcada', 'ja-comunicada'].includes(dados.resultado)) throw new Error('Resposta de sucesso inválida.');
    await BD.confirmarPendente(p.idLocal, dados.resultado, dados.ocorrencia);
    if (dados.resultado === 'criada') resultado.criadas++;
    if (dados.resultado === 'reforcada') resultado.reforcadas++;
  }
  const restantes = await BD.lerPendentesDe(cidadao);
  // Erros definitivos ficam guardados, mas já não pertencem à fila enviável.
  if (!restantes.some(p => !p.erro)) {
    const cursor = await BD.lerMeta('cursor:' + cidadao) || 0;
    const resposta = await pedidoRede('/v1/ocorrencias/alteracoes?desde=' + cursor, { headers: { 'X-Cidadao': cidadao } });
    if (resposta.status === 401) { resultado.tipo = 'identificacao-necessaria'; resultado.porEnviar = restantes.length; return resultado; }
    if (!resposta.ok) throw new Error('Não foi possível receber alterações (' + resposta.status + ').');
    const dados = await resposta.json();
    await BD.aplicarAlteracoes(cidadao, dados.alteracoes, dados.cursor); resultado.recebidas = dados.alteracoes.length;
  }
  resultado.porEnviar = restantes.length; return resultado;
}
