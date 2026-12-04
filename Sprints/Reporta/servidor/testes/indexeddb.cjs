const fs=require('node:fs');const vm=require('node:vm');const assert=require('node:assert/strict');const {indexedDB,IDBKeyRange}=require('fake-indexeddb');
const src=fs.readFileSync(require('node:path').resolve(__dirname, '../servidor/public/bd.js'),'utf8');
const ctx=vm.createContext({indexedDB,IDBKeyRange,crypto:globalThis.crypto,Blob,console});vm.runInContext(src,ctx);const BD=ctx.BD;
(async()=>{
 const [a,b]=await Promise.all([BD.obterCidadao(),BD.obterCidadao()]);assert.equal(a,b);console.log('OK IndexedDB: identidade criada uma vez em transações concorrentes');
 const id=await BD.acrescentarPendente({tipo:'ocorrencia',pedido:{descricao:'Teste local'},fotografia:new Blob(['foto'],{type:'image/jpeg'})},a);
 const id2=await BD.acrescentarPendente({tipo:'reforco',pedido:{},ocorrenciaId:'87'},a);let fila=await BD.lerPendentesDe(a);assert.deepEqual(fila.map(p=>p.idLocal),[id,id2]);const chave=fila[0].chave;
 await BD.registarTentativa(id);fila=await BD.lerPendentesDe(a);assert.equal(fila[0].chave,chave);assert.equal(fila[0].tentativas,1);assert(fila[0].fotografia instanceof Blob);console.log('OK IndexedDB: fila ordenada, chave estável, tentativa e Blob');
 const o={id:'87',estado:'aberta',versao:4,comunicacoes:2};await BD.confirmarPendente(id,'reforcada',o);const v=await BD.lerVista(a);assert.equal(v.pendentes.length,1);assert.equal(v.minhas[0].ocorrenciaId,'87');assert.equal(v.ocorrencias.length,1);console.log('OK IndexedDB: confirmação remove pendente, aponta minhas e atualiza ocorrência');
 await BD.aplicarAlteracoes(a,[{...o,versao:6,comunicacoes:3}],6);await BD.confirmarPendente(id2,'ja-comunicada',o);let vista=await BD.lerVista(a);assert.equal(vista.ocorrencias.length,1);assert.equal(vista.ocorrencias[0].versao,6);console.log('OK IndexedDB: replay antigo não faz regredir dados recebidos no pull');
 await assert.rejects(BD.aplicarAlteracoes(a,[{id:'novo',versao:7},{}],7));assert.equal(await BD.lerMeta('cursor:'+a),6);vista=await BD.lerVista(a);assert(!vista.ocorrencias.some(o=>o.id==='novo'));console.log('OK IndexedDB: falha aborta ocorrências e cursor na mesma transação');
 const outro=crypto.randomUUID();await BD.acrescentarPendente({tipo:'ocorrencia',pedido:{}},outro);assert.equal((await BD.lerPendentesDe(a)).length,0);assert.equal((await BD.lerVista(outro)).minhas.length,0);console.log('OK IndexedDB: vistas e filas filtradas por cidadão');
})().catch(e=>{console.error(e);process.exitCode=1});
