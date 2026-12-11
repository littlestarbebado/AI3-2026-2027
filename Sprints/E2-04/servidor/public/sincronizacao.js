'use strict';
// Só carregado pelo SW. A página nunca faz POST à API.
function ehConta(identidade) {
  return typeof identidade === 'string' && identidade.includes(':');
}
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
  const cidadaoAnonimo = await BD.obterCidadao();
  const sessao = await BD.lerMeta('sessao');
  const contaAtiva = sessao && sessao.autenticado && sessao.conta ? sessao.conta : null;
  const resultado = { tipo: 'sincronizado', criadas: 0, reforcadas: 0, recusadas: 0, recebidas: 0, porEnviar: 0 };

  const categorias = await pedidoRede('/v1/categorias', { credentials: 'omit' });
  if (!categorias.ok) throw new Error('Não foi possível atualizar categorias.');
  await BD.guardarMeta('categorias', await categorias.json());

  // Envia pendentes preservando sempre a identidade com que cada uma foi criada:
  // - anónimas (UUID): X-Cidadao + credentials: 'omit' (nunca envia cookie de sessão)
  // - conta (<fornecedor>:<id>): cookie de sessão (credentials: 'same-origin'), sem X-Cidadao
  const fila = await BD.lerTodasPendentes();
  for (const p of fila) {
    if (p.erro) continue; // Retida para o cidadão corrigir; nunca repetir um erro definitivo.
    const corpo = { ...p.pedido };
    if (p.fotografia) corpo.fotografia = await fotografiaDataURL(p.fotografia);
    await BD.registarTentativa(p.idLocal);
    const url = p.tipo === 'reforco' ? `/v1/ocorrencias/${encodeURIComponent(p.ocorrenciaId)}/reforcos` : '/v1/ocorrencias';
    const porConta = ehConta(p.cidadao);
    const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': p.chave };
    if (!porConta) headers['X-Cidadao'] = p.cidadao;

    const resposta = await pedidoRede(url, {
      method: 'POST',
      credentials: porConta ? 'same-origin' : 'omit',
      headers,
      body: JSON.stringify(corpo)
    });

    if (resposta.status === 401) {
      resultado.tipo = porConta ? 'sessao-expirada' : 'identificacao-necessaria';
      resultado.porEnviar = (await BD.lerTodasPendentes()).length;
      return resultado;
    }
    if (resposta.status >= 500) throw new Error('Servidor temporariamente indisponível (' + resposta.status + ').');
    if ([400, 404, 409, 410].includes(resposta.status)) {
      const detalhe = await resposta.json().catch(() => ({}));
      await BD.marcarErro(p.idLocal, detalhe.mensagem || 'Pedido recusado: ' + resposta.status, resposta.status);
      resultado.recusadas++;
      continue;
    }
    if (![200, 201].includes(resposta.status)) {
      await BD.marcarErro(p.idLocal, 'Resposta inesperada: ' + resposta.status, resposta.status);
      resultado.recusadas++;
      continue;
    }
    const dados = await resposta.json();
    if (!dados.ocorrencia || !['criada', 'reforcada', 'ja-comunicada'].includes(dados.resultado)) {
      throw new Error('Resposta de sucesso inválida.');
    }
    await BD.confirmarPendente(p.idLocal, dados.resultado, dados.ocorrencia);
    if (dados.resultado === 'criada') resultado.criadas++;
    if (dados.resultado === 'reforcada') resultado.reforcadas++;
  }

  const restantes = await BD.lerTodasPendentes();

  // Pull para o cidadão anónimo (cursor:<uuid>)
  if (!restantes.some(p => !p.erro && !ehConta(p.cidadao))) {
    const cursorAnon = await BD.lerMeta('cursor:' + cidadaoAnonimo) || 0;
    const resposta = await pedidoRede('/v1/ocorrencias/alteracoes?desde=' + cursorAnon, {
      credentials: 'omit',
      headers: { 'X-Cidadao': cidadaoAnonimo }
    });
    if (resposta.status === 401) {
      resultado.tipo = 'identificacao-necessaria';
      resultado.porEnviar = restantes.length;
      return resultado;
    }
    if (!resposta.ok) throw new Error('Não foi possível receber alterações (' + resposta.status + ').');
    const dados = await resposta.json();
    await BD.aplicarAlteracoes(cidadaoAnonimo, dados.alteracoes, dados.cursor);
    resultado.recebidas += dados.alteracoes.length;
  }

  // Pull para a conta autenticada (cursor:<conta>)
  if (contaAtiva && !restantes.some(p => !p.erro && ehConta(p.cidadao))) {
    const cursorConta = await BD.lerMeta('cursor:' + contaAtiva) || 0;
    const resposta = await pedidoRede('/v1/ocorrencias/alteracoes?desde=' + cursorConta, {
      credentials: 'same-origin'
    });
    if (resposta.status === 401) {
      resultado.tipo = 'sessao-expirada';
      resultado.porEnviar = restantes.length;
      return resultado;
    }
    if (!resposta.ok) throw new Error('Não foi possível receber alterações da conta (' + resposta.status + ').');
    const dados = await resposta.json();
    await BD.aplicarAlteracoes(contaAtiva, dados.alteracoes, dados.cursor);
    await BD.registarParticipacoes(contaAtiva, dados.alteracoes);
    resultado.recebidas += dados.alteracoes.length;
  }

  resultado.porEnviar = restantes.length;
  return resultado;
}
