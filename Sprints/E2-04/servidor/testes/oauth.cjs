'use strict';
// Ensaio automatizado da etapa 4.6 (OAuth 2.0 + PKCE + Sessão + Contagem por conta).
// Executar contra um servidor de testes com OAUTH_* e SESSAO_SEGREDO configurados no .env.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');

const BASE = process.env.REPORTA_TEST_URL || 'http://localhost:3000';
const SEGREDO = process.env.SESSAO_SEGREDO;
if (!SEGREDO) throw new Error('Defina SESSAO_SEGREDO (igual ao do servidor em execução).');

let feitos = 0;
function ok(nome) { feitos++; console.log('OK ' + nome); }

(async () => {
  // 1. Início do fluxo OAuth 2.0 com PKCE
  const inicio = await fetch(BASE + '/v1/auth/github/inicio', { redirect: 'manual' });
  assert.equal(inicio.status, 302);
  const loc = new URL(inicio.headers.get('location'));
  assert.equal(loc.origin, 'https://github.com');
  assert.equal(loc.searchParams.get('response_type'), 'code');
  assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
  assert(loc.searchParams.get('state'), 'state presente');
  assert(loc.searchParams.get('code_challenge'), 'code_challenge presente');
  const setCookiePkce = inicio.headers.get('set-cookie') || '';
  assert(/reporta_oauth_pkce=/.test(setCookiePkce), 'cookie PKCE criado');
  assert(/HttpOnly/i.test(setCookiePkce) && /Path=\/v1\/auth/i.test(setCookiePkce), 'atributos do cookie PKCE');
  ok('OAuth inicio: 302 com state, code_challenge S256 e cookie temporário HttpOnly');

  // 2. Retorno com state alterado responde 400 e não cria sessão
  const cookiePkcePar = setCookiePkce.split(';')[0];
  const badState = await fetch(BASE + '/v1/auth/github/retorno?code=fake&state=alterado', {
    redirect: 'manual',
    headers: { Cookie: cookiePkcePar }
  });
  assert.equal(badState.status, 400);
  const badCookies = badState.headers.get('set-cookie') || '';
  assert(!/reporta_sessao=[^;]/.test(badCookies), 'não cria cookie de sessão');
  ok('OAuth retorno: state inválido responde 400 sem criar sessão');

  // 3. Recusa do utilizador no fornecedor (?error=access_denied) redireciona sem 500
  const recusa = await fetch(BASE + '/v1/auth/github/retorno?error=access_denied', { redirect: 'manual' });
  assert.equal(recusa.status, 302);
  assert(recusa.headers.get('location').includes('auth=recusado'));
  ok('OAuth retorno: recusa redireciona para a aplicação sem 500');

  // 4. GET /v1/sessao sem cookie
  const semSessao = await fetch(BASE + '/v1/sessao');
  assert.equal(semSessao.status, 200);
  assert.deepEqual(await semSessao.json(), { autenticado: false });
  ok('GET /v1/sessao sem cookie devolve autenticado: false');

  // 5. Sessão válida: contagem por conta entre dois dispositivos diferentes + pull
  const conta = 'github:teste-' + Math.floor(Math.random() * 1e6);
  const tokenValido = jwt.sign({ sub: conta, fornecedor: 'github', nome: 'Utilizador Teste' }, SEGREDO, { expiresIn: '5m' });
  const cookieSessao = 'reporta_sessao=' + encodeURIComponent(tokenValido);

  const sessaoOk = await fetch(BASE + '/v1/sessao', { headers: { Cookie: cookieSessao } });
  assert.equal(sessaoOk.status, 200);
  const sessaoBody = await sessaoOk.json();
  assert.equal(sessaoBody.autenticado, true);
  assert.equal(sessaoBody.fornecedor, 'github');
  assert.equal(sessaoBody.conta, conta);
  ok('GET /v1/sessao com cookie válido reflete a conta');

  const ponto = { lat: 30 + Math.random() * 5, lng: -8 + Math.random() * 2, precisao: 5 };
  const corpo = { categoria: 'buraco', descricao: 'Buraco comunicado por conta OAuth', localizacao: ponto };
  const r1 = await fetch(BASE + '/v1/ocorrencias', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieSessao, 'X-Cidadao': randomUUID(), 'Idempotency-Key': randomUUID() },
    body: JSON.stringify(corpo)
  });
  assert.equal(r1.status, 201);
  const b1 = await r1.json();
  const id = b1.ocorrencia.id;

  // Mesmo utilizador noutro browser (UUID diferente), tenta reforçar a mesma ocorrência
  const r2 = await fetch(BASE + `/v1/ocorrencias/${id}/reforcos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieSessao, 'X-Cidadao': randomUUID(), 'Idempotency-Key': randomUUID() },
    body: '{}'
  });
  assert.equal(r2.status, 200);
  const b2 = await r2.json();
  assert.equal(b2.resultado, 'ja-comunicada');
  assert.equal(b2.ocorrencia.comunicacoes, 1);
  ok('Mesma conta em dois dispositivos conta apenas uma vez');

  // Pull por conta devolve a ocorrência sem precisar do mesmo X-Cidadao
  const pull = await fetch(BASE + '/v1/ocorrencias/alteracoes?desde=0', { headers: { Cookie: cookieSessao } });
  assert.equal(pull.status, 200);
  const pullBody = await pull.json();
  assert(pullBody.alteracoes.some(o => o.id === id));
  ok('GET /v1/ocorrencias/alteracoes devolve ocorrências da conta');

  // 6. Sessão expirada devolve 401 mesmo se X-Cidadao estiver presente
  const tokenExpirado = jwt.sign({ sub: conta, fornecedor: 'github', nome: 'Utilizador Teste' }, SEGREDO, { expiresIn: -10 });
  const cookieExpirado = 'reporta_sessao=' + encodeURIComponent(tokenExpirado);
  const rExp = await fetch(BASE + '/v1/ocorrencias/alteracoes?desde=0', {
    headers: { Cookie: cookieExpirado, 'X-Cidadao': randomUUID() }
  });
  assert.equal(rExp.status, 401);
  ok('Sessão expirada responde 401 sem cair para X-Cidadao');

  // 7. DELETE /v1/sessao termina sessão com 204
  const sair = await fetch(BASE + '/v1/sessao', { method: 'DELETE', headers: { Cookie: cookieSessao } });
  assert.equal(sair.status, 204);
  assert(/Max-Age=0/i.test(sair.headers.get('set-cookie') || ''));
  ok('DELETE /v1/sessao responde 204 e limpa o cookie');

  console.log(`${feitos} verificações OAuth aprovadas.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
