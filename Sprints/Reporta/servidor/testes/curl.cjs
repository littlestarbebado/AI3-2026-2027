'use strict';
// Ensaios HTTP através do curl/curl.exe nativo. Base isolada obrigatória.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const BASE = process.env.REPORTA_TEST_URL || 'http://localhost:3313';
const TOKEN = process.env.ADMIN_TOKEN;
if (!TOKEN) throw new Error('Defina ADMIN_TOKEN do servidor de testes.');
const ana = randomUUID(), bruno = randomUUID(), carla = randomUUID();
const loc = { lat: 20 + Math.random() * 10, lng: 20 + Math.random() * 10, precisao: 5 };
const corpo = { categoria: 'buraco', descricao: 'Buraco de teste automatizado', localizacao: loc };
let feitos = 0;
function ok(nome) { feitos++; console.log('OK ' + nome); }
async function pedir(metodo, caminho, dados, cidadao, chave) {
  const { mkdtemp, writeFile, readFile, rm } = require('node:fs/promises');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const executar = require('node:util').promisify(require('node:child_process').execFile);
  const pasta = await mkdtemp(join(tmpdir(), 'reporta-curl-'));
  try {
    const args = ['-sS', '--max-time', '20', '-X', metodo, '-D', join(pasta, 'headers.txt'), '-w', '\n%{http_code}', '-H', 'Content-Type: application/json'];
    if (cidadao) args.push('-H', 'X-Cidadao: ' + cidadao);
    if (chave) args.push('-H', 'Idempotency-Key: ' + chave);
    if (metodo === 'PATCH') args.push('-H', 'X-Admin-Token: ' + TOKEN);
    if (dados !== undefined) { await writeFile(join(pasta, 'corpo.json'), JSON.stringify(dados)); args.push('--data-binary', '@' + join(pasta, 'corpo.json')); }
    args.push(BASE + caminho);
    const { stdout } = await executar(process.platform === 'win32' ? 'curl.exe' : 'curl', args);
    const separador = stdout.lastIndexOf('\n');
    const headers = new Headers();
    for (const linha of (await readFile(join(pasta, 'headers.txt'), 'utf8')).split(/\r?\n/)) {
      const pos = linha.indexOf(':'); if (pos > 0) headers.set(linha.slice(0, pos).trim(), linha.slice(pos + 1).trim());
    }
    return { status: Number(stdout.slice(separador + 1)), headers, body: JSON.parse(stdout.slice(0, separador)) };
  } finally { await rm(pasta, { recursive: true, force: true }); }
}

(async () => {
  const t1 = await pedir('POST', '/v1/ocorrencias', corpo, ana, randomUUID());
  assert.equal(t1.status, 201); assert.equal(t1.body.ocorrencia.comunicacoes, 1); assert(!('cidadaos' in t1.body.ocorrencia)); ok('T1 criação e privacidade');
  const id = t1.body.ocorrencia.id; const chave = randomUUID();
  const b = { ...corpo, localizacao: { ...loc, lat: loc.lat + .000072 } };
  const t2 = await pedir('POST', '/v1/ocorrencias', b, bruno, chave);
  assert.equal(t2.status, 200); assert.equal(t2.body.resultado, 'reforcada'); assert.equal(t2.body.ocorrencia.id, id); assert.equal(t2.body.ocorrencia.comunicacoes, 2); assert.equal(t2.headers.get('location'), t1.headers.get('location')); ok('T2 fusão de cidadãos diferentes');
  const t3 = await pedir('POST', '/v1/ocorrencias', b, bruno, randomUUID());
  assert.equal(t3.body.resultado, 'ja-comunicada'); assert.equal(t3.body.ocorrencia.comunicacoes, 2); ok('T3 mesmo cidadão não conta novamente');
  const t4 = await pedir('POST', '/v1/ocorrencias', { ...b, categoria: 'semaforo' }, carla, randomUUID());
  assert.equal(t4.status, 201); assert.notEqual(t4.body.ocorrencia.id, id); ok('T4 categoria diferente');
  const t5 = await pedir('POST', '/v1/ocorrencias', b, bruno, chave);
  assert.equal(t5.headers.get('idempotent-replayed'), 'true'); assert.deepEqual(t5.body, t2.body);
  assert.equal((await pedir('POST', '/v1/ocorrencias', { ...b, descricao: 'Outra descrição de teste' }, bruno, chave)).status, 409); ok('T5 replay exato e conflito');
  assert.equal((await pedir('PATCH', '/v1/admin/ocorrencias/' + id, { estado: 'resolvida' })).status, 200);
  assert.equal((await pedir('POST', '/v1/ocorrencias/' + id + '/reforcos', {}, carla, randomUUID())).status, 410); ok('T6 resolução e reforço recusado');
  const t7 = await pedir('GET', '/v1/ocorrencias/alteracoes?desde=0', undefined, bruno);
  assert(t7.body.alteracoes.some(o => o.id === id && o.estado === 'resolvida'));
  const semNovas = await pedir('GET', '/v1/ocorrencias/alteracoes?desde=' + t7.body.cursor, undefined, bruno);
  assert.deepEqual(semNovas.body.alteracoes, []); assert.equal(t7.headers.get('cache-control'), 'private, no-store'); ok('T7 pull e cursor');
  const lugar2 = { ...corpo, localizacao: { ...loc, lat: loc.lat + .01 } };
  const juntos = await Promise.all([pedir('POST', '/v1/ocorrencias', lugar2, ana, randomUUID()), pedir('POST', '/v1/ocorrencias', lugar2, bruno, randomUUID())]);
  assert.equal(juntos[0].body.ocorrencia.id, juntos[1].body.ocorrencia.id); assert.deepEqual(juntos.map(r => r.status).sort(), [200, 201]);
  const id2 = juntos[0].body.ocorrencia.id; ok('Concorrência: duas comunicações, uma ocorrência');
  const reforcos = await Promise.all([pedir('POST', `/v1/ocorrencias/${id2}/reforcos`, {}, carla, randomUUID()), pedir('POST', `/v1/ocorrencias/${id2}/reforcos`, {}, carla, randomUUID())]);
  assert.deepEqual(reforcos.map(r => r.status).sort(), [200, 201]); assert(reforcos.every(r => r.body.ocorrencia.comunicacoes === 3)); ok('Concorrência: mesmo cidadão reforça uma única vez');
  const novos = await Promise.all(Array.from({ length: 5 }, (_, i) => pedir('POST', '/v1/ocorrencias', { ...corpo, localizacao: { ...loc, lat: loc.lat + 1 + i } }, randomUUID(), randomUUID())));
  const versoes = novos.map(r => r.body.ocorrencia.versao); assert.equal(new Set(versoes).size, 5); ok('Versões únicas em escritas concorrentes');
  const mesmaChave = randomUUID(); const novoCorpo = { ...corpo, localizacao: { ...loc, lat: loc.lat + 9 } };
  const repetidas = await Promise.all([pedir('POST', '/v1/ocorrencias', novoCorpo, ana, mesmaChave), pedir('POST', '/v1/ocorrencias', novoCorpo, ana, mesmaChave)]);
  assert.deepEqual(repetidas[0].body, repetidas[1].body); assert(repetidas.some(r => r.headers.get('idempotent-replayed') === 'true')); ok('Mesma chave concorrente reproduz resposta');
  const candidatas = await pedir('GET', `/v1/ocorrencias/semelhantes?categoria=buraco&lat=${lugar2.localizacao.lat}&lng=${loc.lng}`);
  assert(candidatas.body.candidatas.some(c => c.ocorrencia.id === id2)); ok('Consulta de candidatas');
  const recusada = await pedir('POST', '/v1/ocorrencias', { ...lugar2, recusadas: [id2] }, randomUUID(), randomUUID());
  assert.equal(recusada.status, 201); assert.notEqual(recusada.body.ocorrencia.id, id2); ok('É outra exclui candidata');
  assert.equal((await pedir('POST', '/v1/ocorrencias', corpo, undefined, randomUUID())).status, 401);
  assert.equal((await pedir('POST', '/v1/ocorrencias', corpo, ana, 'incorreta')).status, 400);
  assert.equal((await pedir('GET', '/v1/ocorrencias/alteracoes?desde=-1', undefined, ana)).status, 400);
  assert.equal((await pedir('GET', '/nao-existe')).status, 404); ok('Validações e 404');
  console.log(`${feitos} grupos de verificações aprovados.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
