'use strict';
// Script clássico partilhado: <script> na página e importScripts no SW.
(function (global) {
  let abertura;
  function abrir() {
    if (!abertura) abertura = new Promise((resolve, reject) => {
      const p = indexedDB.open('reporta-bd', 1);
      p.onupgradeneeded = () => {
        const db = p.result;
        const o = db.createObjectStore('ocorrencias', { keyPath: 'id' }); o.createIndex('porEstado', 'estado');
        const q = db.createObjectStore('pendentes', { keyPath: 'idLocal', autoIncrement: true }); q.createIndex('porCidadao', 'cidadao');
        const m = db.createObjectStore('minhas', { keyPath: 'idLocal' }); m.createIndex('porOcorrencia', 'ocorrenciaId');
        db.createObjectStore('meta', { keyPath: 'chave' });
      };
      p.onerror = () => { abertura = null; reject(p.error); };
      p.onblocked = () => { abertura = null; reject(new Error('Feche os outros separadores para atualizar a base local.')); };
      p.onsuccess = () => { p.result.onversionchange = () => { p.result.close(); abertura = null; }; resolve(p.result); };
    });
    return abertura;
  }
  async function transacao(lojas, modo, executar) {
    const db = await abrir();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(lojas, modo); let resultado; let falha;
      tx.oncomplete = () => resolve(resultado);
      tx.onabort = () => reject(falha || tx.error || new Error('Transação local cancelada.'));
      tx.onerror = () => {}; // abort contém o resultado definitivo.
      try { executar(tx, valor => { resultado = valor; }); }
      catch (e) { falha = e; tx.abort(); }
    });
  }
  function lerMeta(chave) { return transacao(['meta'], 'readonly', (tx, fim) => { const p = tx.objectStore('meta').get(chave); p.onsuccess = () => fim(p.result && p.result.valor); }); }
  function guardarMeta(chave, valor) { return transacao(['meta'], 'readwrite', tx => tx.objectStore('meta').put({ chave, valor })); }
  function obterCidadao() {
    return transacao(['meta'], 'readwrite', (tx, fim) => {
      const loja = tx.objectStore('meta'); const p = loja.get('cidadao');
      p.onsuccess = () => { const id = p.result ? p.result.valor : crypto.randomUUID(); if (!p.result) loja.put({ chave: 'cidadao', valor: id }); fim(id); };
    });
  }
  function acrescentarPendente(dados, cidadao) {
    if (!cidadao || !['ocorrencia', 'reforco'].includes(dados.tipo)) return Promise.reject(new Error('Pendente inválida.'));
    return transacao(['pendentes'], 'readwrite', (tx, fim) => {
      const p = tx.objectStore('pendentes').add({ ...dados, cidadao, chave: crypto.randomUUID(), criadaEm: new Date().toISOString(), tentativas: 0, ultimaTentativa: null, erro: null });
      p.onsuccess = () => fim(p.result);
    });
  }
  function lerPendentesDe(cidadao) {
    return transacao(['pendentes'], 'readonly', (tx, fim) => { const p = tx.objectStore('pendentes').index('porCidadao').getAll(cidadao); p.onsuccess = () => fim(p.result.sort((a, b) => a.idLocal - b.idLocal)); });
  }
  function lerTodasPendentes() {
    return transacao(['pendentes'], 'readonly', (tx, fim) => { const p = tx.objectStore('pendentes').getAll(); p.onsuccess = () => fim(p.result.sort((a, b) => a.idLocal - b.idLocal)); });
  }
  function alterarPendente(idLocal, mudar) {
    return transacao(['pendentes'], 'readwrite', tx => {
      const loja = tx.objectStore('pendentes'); const p = loja.get(idLocal);
      p.onsuccess = () => { if (p.result) loja.put(mudar(p.result)); };
    });
  }
  function registarTentativa(idLocal) { return alterarPendente(idLocal, p => ({ ...p, tentativas: p.tentativas + 1, ultimaTentativa: Date.now() })); }
  function marcarErro(idLocal, mensagem, status) { return alterarPendente(idLocal, p => ({ ...p, erro: mensagem, erroStatus: status })); }
  function guardarMaisRecente(loja, ocorrencia) {
    const p = loja.get(ocorrencia.id);
    p.onsuccess = () => { if (!p.result || ocorrencia.versao >= p.result.versao) loja.put(ocorrencia); };
  }
  function confirmarPendente(idLocal, resultado, ocorrencia) {
    return transacao(['pendentes', 'minhas', 'ocorrencias'], 'readwrite', tx => {
      const pendentes = tx.objectStore('pendentes'); const p = pendentes.get(idLocal);
      p.onsuccess = () => {
        if (!p.result) return;
        pendentes.delete(idLocal);
        tx.objectStore('minhas').put({ idLocal, cidadao: p.result.cidadao, ocorrenciaId: ocorrencia.id, resultado, enviadaEm: new Date().toISOString() });
        guardarMaisRecente(tx.objectStore('ocorrencias'), ocorrencia);
      };
    });
  }
  function aplicarAlteracoes(cidadao, alteracoes, cursor) {
    if (!Number.isSafeInteger(cursor) || cursor < 0 || !Array.isArray(alteracoes)) return Promise.reject(new Error('Resposta de sincronização inválida.'));
    return transacao(['ocorrencias', 'meta'], 'readwrite', tx => {
      const loja = tx.objectStore('ocorrencias');
      // Cada id vem uma única vez no pull; gravação e cursor pertencem à mesma transação.
      for (const o of alteracoes) guardarMaisRecente(loja, o);
      const meta = tx.objectStore('meta'); const p = meta.get('cursor:' + cidadao);
      p.onsuccess = () => { if (p.result && p.result.valor > cursor) { tx.abort(); return; } meta.put({ chave: 'cursor:' + cidadao, valor: cursor }); };
    });
  }
  function registarParticipacoes(cidadao, alteracoes) {
    if (!cidadao || !Array.isArray(alteracoes) || !alteracoes.length) return Promise.resolve();
    return transacao(['minhas'], 'readwrite', tx => {
      const loja = tx.objectStore('minhas');
      const idx = loja.index('porOcorrencia');
      for (const o of alteracoes) {
        const p = idx.getAll(o.id);
        p.onsuccess = () => {
          const existe = p.result.some(m => m.cidadao === cidadao);
          if (!existe) {
            loja.put({
              idLocal: 'conta:' + cidadao + ':' + o.id,
              cidadao,
              ocorrenciaId: o.id,
              resultado: 'sincronizada',
              enviadaEm: o.atualizadaEm || o.criadaEm || new Date().toISOString()
            });
          }
        };
      }
    });
  }
  function lerVista(cidadaoOuLista) {
    const conjunto = Array.isArray(cidadaoOuLista) ? new Set(cidadaoOuLista.filter(Boolean)) : null;
    const corresponde = valor => (conjunto ? conjunto.has(valor) : valor === cidadaoOuLista);
    return transacao(['pendentes', 'minhas', 'ocorrencias'], 'readonly', (tx, fim) => {
      const r = {}; let feitas = 0;
      for (const nome of ['pendentes', 'minhas', 'ocorrencias']) {
        const p = tx.objectStore(nome).getAll();
        p.onsuccess = () => {
          r[nome] = p.result;
          if (++feitas === 3) {
            fim({
              pendentes: r.pendentes.filter(p => corresponde(p.cidadao)),
              minhas: r.minhas.filter(m => corresponde(m.cidadao)),
              ocorrencias: r.ocorrencias
            });
          }
        };
      }
    });
  }
  global.BD = Object.freeze({
    abrir, obterCidadao, lerMeta, guardarMeta, acrescentarPendente,
    lerPendentesDe, lerTodasPendentes, registarTentativa, marcarErro,
    confirmarPendente, aplicarAlteracoes, registarParticipacoes, lerVista
  });
})(globalThis);
