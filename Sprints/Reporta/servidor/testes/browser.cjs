const { chromium, firefox }=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const root=require('node:path').resolve(__dirname, '..');
const TOKEN=process.env.ADMIN_TOKEN; if(!TOKEN) throw new Error('Defina ADMIN_TOKEN do servidor de testes.');
const BASE=process.env.REPORTA_TEST_URL || 'http://127.0.0.1:3313';
async function testarBrowser(){
 const browser=await (process.env.TEST_BROWSER === 'firefox' ? firefox : chromium).launch({headless:true});
 const context=await browser.newContext({viewport:{width:390,height:844},permissions:['geolocation'],geolocation:{latitude:40.281,longitude:-7.504,accuracy:5}});
 
 // Exercitar o fallback sem chamar a este teste um teste Firefox.
 await context.addInitScript(()=>{ if(globalThis.ServiceWorkerRegistration) delete ServiceWorkerRegistration.prototype.sync; });
 const page=await context.newPage();const erros=[];page.on('pageerror',e=>erros.push(e.message));
 try{
  await page.goto(BASE); await page.waitForFunction(()=>document.querySelector('#estado-sync').textContent.startsWith('Sincronizado'));
  await page.evaluate(()=>navigator.serviceWorker.ready);
  assert(await page.evaluate(()=>Boolean(navigator.serviceWorker.controller)));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  console.log('OK Browser escolhido: SW ativo, sincronização inicial e layout móvel');
  const cachesApi=await page.evaluate(async()=>{let urls=[];for(const k of await caches.keys())urls.push(...(await (await caches.open(k)).keys()).map(r=>r.url));return urls});
  assert(cachesApi.length>=10);assert(!cachesApi.some(u=>new URL(u).pathname.startsWith('/v1/')));
  const id=await page.evaluate(()=>BD.obterCidadao());
  await context.setOffline(true);await page.reload();await page.waitForSelector('#descricao');
  await page.locator('#descricao').fill('Buraco criado sem rede no teste de browser');
  await page.locator('#localizar').click();await page.waitForFunction(()=>document.querySelector('#lat').value!=='');
  
  // PNG criado em canvas; o formulário deve convertê-lo num Blob JPEG.
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=800;c.height=600;const x=c.getContext('2d');x.fillStyle='#885522';x.fillRect(0,0,800,600);return c.toDataURL('image/png').split(',')[1]});
  await page.locator('#fotografia').setInputFiles({name:'buraco.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.waitForFunction(()=>document.querySelector('#foto-info').textContent.startsWith('JPEG preparado'));
  await page.locator('button[type=submit]').click();await page.waitForSelector('.comunicacao');
  assert((await page.locator('#lista').innerText()).includes('Por enviar (0 tentativas)'));
  const fila=await page.evaluate(async()=>{const p=(await BD.lerPendentesDe(await BD.obterCidadao()))[0];return {idLocal:p.idLocal,chave:p.chave,blob:p.fotografia instanceof Blob,tipo:p.fotografia.type,tamanho:p.fotografia.size}});
  assert(fila.blob);assert.equal(fila.tipo,'image/jpeg');assert(fila.tamanho<=300*1024);
  fs.mkdirSync(root+'/evidencias',{recursive:true});await page.screenshot({path:root+'/evidencias/reproducao-offline-pendente.png',fullPage:true});
  console.log('OK Browser escolhido: abre offline, GPS, fotografia JPEG Blob e fila imediata');
  await context.setOffline(false);await page.locator('#sincronizar').click();
  await page.waitForFunction(async()=>!(await BD.lerPendentesDe(await BD.obterCidadao())).length);
  await page.waitForFunction(()=>document.querySelector('#lista').textContent.includes('Criada'));
  const vista=await page.evaluate(()=>BD.lerVista(cidadao));assert.equal(vista.minhas.length,1);const oid=vista.minhas[0].ocorrenciaId;
  const foto=await fetch(BASE+'/v1/ocorrencias/'+oid+'/fotografia');assert.equal(foto.status,200);assert.equal(foto.headers.get('content-type'),'image/jpeg');const bytes=Buffer.from(await foto.arrayBuffer());assert.equal(bytes[0],255);assert.equal(bytes[1],216);
  console.log('OK Browser escolhido: envio por SW, confirmação atómica e fotografia no servidor');
  
  // PATCH de administração e pull automático no gatilho visível/manual.
  const patch=await fetch(BASE+'/v1/admin/ocorrencias/'+oid,{method:'PATCH',headers:{'Content-Type':'application/json','X-Admin-Token':TOKEN},body:JSON.stringify({estado:'resolvida'})});assert.equal(patch.status,200);
  await page.locator('#sincronizar').click();await page.waitForFunction(()=>document.querySelector('#lista').textContent.includes('Resolvida'));
  console.log('OK Browser escolhido: PATCH chega à vista por pull, sem recarregar');
 
  // Outro browser/cidadão: candidatas e É esta/É outra.
  const a=await fetch(BASE+'/v1/ocorrencias',{method:'POST',headers:{'Content-Type':'application/json','X-Cidadao':id,'Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({categoria:'buraco',descricao:'Candidata para teste com outro cidadão',localizacao:{lat:40.281,lng:-7.504,precisao:5}})});const candidata=await a.json();
  const outro=await browser.newContext({viewport:{width:390,height:844}});await outro.addInitScript(()=>{delete ServiceWorkerRegistration.prototype.sync});const p2=await outro.newPage();
  await p2.goto(BASE);await p2.waitForFunction(()=>document.querySelector('#estado-sync').textContent.startsWith('Sincronizado'));
  async function preencher(p,texto){await p.locator('#descricao').fill(texto);await p.locator('#lat').fill('40.281');await p.locator('#lng').fill('-7.504');await p.locator('#precisao').fill('5');await p.locator('button[type=submit]').click();}
  await preencher(p2,'Comunicação do mesmo buraco por outro cidadão');await p2.getByRole('button',{name:'É esta',exact:true}).click();
  await p2.waitForFunction(()=>document.querySelector('#lista').textContent.includes('Juntada'));
  let v2=await p2.evaluate(()=>BD.lerVista(cidadao));assert.equal(v2.minhas[0].ocorrenciaId,candidata.ocorrencia.id);assert.equal(v2.ocorrencias[0].comunicacoes,2);
  console.log('OK Browser escolhido: consulta candidatas e É esta reforça');
  await preencher(p2,'É outro problema neste mesmo ponto geográfico');await p2.getByRole('button',{name:'É outra',exact:true}).click();
  await p2.waitForFunction(()=>document.querySelector('#lista').textContent.includes('Criada'));
  v2=await p2.evaluate(()=>BD.lerVista(cidadao));assert.equal(new Set(v2.minhas.map(m=>m.ocorrenciaId)).size,2);
  console.log('OK Browser escolhido: É outra cria ocorrência distinta');
  
  // Offline: fusão na ocorrência existente, atualiza o mesmo id em vez de duplicar.
  await outro.setOffline(true);await preencher(p2,'Mesmo problema comunicado offline novamente');
  await p2.waitForFunction(async()=>(await BD.lerPendentesDe(cidadao)).length===1);
  await outro.setOffline(false);await p2.locator('#sincronizar').click();
  await p2.waitForFunction(async()=>!(await BD.lerPendentesDe(cidadao)).length);
  const apos=await p2.evaluate(()=>BD.lerVista(cidadao));assert.equal(apos.minhas.length,3);assert(apos.minhas.some(m=>m.resultado==='ja-comunicada'));
  console.log('OK Browser escolhido: pendente offline fundida em ocorrência existente');
  
  // Erros permanentes não bloqueiam as seguintes.
  await p2.evaluate(async()=>{await BD.acrescentarPendente({tipo:'ocorrencia',pedido:{categoria:'buraco',descricao:'x',localizacao:{lat:40,lng:-7,precisao:1}}},cidadao);await BD.acrescentarPendente({tipo:'ocorrencia',pedido:{categoria:'outro',descricao:'Comunicação válida depois de erro',localizacao:{lat:41,lng:-7,precisao:1}}},cidadao)});
  await p2.locator('#sincronizar').click();await p2.waitForFunction(async()=>{const p=await BD.lerPendentesDe(cidadao);return p.length===1 && p[0].erroStatus===400});
  await p2.waitForFunction(()=>document.querySelector('#lista').textContent.includes('Erro:'));
  console.log('OK Browser escolhido: 400 retido com erro, seguinte enviada');
  
  // Reforço offline de uma ocorrência entretanto resolvida; ação de recuperação.
  const recente=apos.ocorrencias.find(o=>o.estado==='aberta');
  await fetch(BASE+'/v1/admin/ocorrencias/'+recente.id,{method:'PATCH',headers:{'Content-Type':'application/json','X-Admin-Token':TOKEN},body:JSON.stringify({estado:'resolvida'})});
  await p2.evaluate(async({oid})=>{await BD.acrescentarPendente({tipo:'reforco',ocorrenciaId:oid,pedido:{},origem:{categoria:'buraco',descricao:'Problema que regressou depois de resolvido',localizacao:{lat:40.281,lng:-7.504,precisao:5}}},cidadao)},{oid:recente.id});
  await p2.locator('#sincronizar').click();await p2.getByRole('button',{name:'Comunicar como nova',exact:true}).waitFor();
  console.log('OK Browser escolhido: 410 retido e ação Comunicar como nova disponível');
  await p2.screenshot({path:root+'/evidencias/reproducao-estados-erros.png',fullPage:true});
  await outro.close();assert.deepEqual(erros,[]);console.log('OK Browser escolhido: sem exceções JavaScript na página principal');
 }finally{await context.close();await browser.close()}
}
testarBrowser().catch(e=>{console.error(e);process.exitCode=1});
