'use strict';
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

const FORNECEDOR = 'github';
const COOKIE_SESSAO = 'reporta_sessao';
const COOKIE_PKCE = 'reporta_oauth_pkce';
const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const USER_URL = 'https://api.github.com/user';

function lerCookies(req) {
  const cabecalho = req.headers.cookie;
  const mapa = Object.create(null);
  if (!cabecalho) return mapa;
  for (const parte of cabecalho.split(';')) {
    const idx = parte.indexOf('=');
    if (idx <= 0) continue;
    const nome = parte.slice(0, idx).trim();
    const valor = parte.slice(idx + 1).trim();
    try { mapa[nome] = decodeURIComponent(valor); } catch (_) { mapa[nome] = valor; }
  }
  return mapa;
}

function formatarCookie(nome, valor, opcoes = {}) {
  const partes = [`${nome}=${encodeURIComponent(valor)}`];
  partes.push(`Path=${opcoes.path || '/'}`);
  if (opcoes.httpOnly !== false) partes.push('HttpOnly');
  if (opcoes.secure !== false) partes.push('Secure');
  partes.push(`SameSite=${opcoes.sameSite || 'Lax'}`);
  if (typeof opcoes.maxAge === 'number') partes.push(`Max-Age=${Math.max(0, Math.floor(opcoes.maxAge))}`);
  return partes.join('; ');
}

function duracaoEmSegundos(texto) {
  if (!texto) return 7 * 24 * 3600;
  if (/^\d+$/.test(String(texto).trim())) return Number(texto);
  const m = /^(\d+)([smhd])$/i.exec(String(texto).trim());
  if (!m) return 7 * 24 * 3600;
  const n = Number(m[1]);
  const fatores = { s: 1, m: 60, h: 3600, d: 86400 };
  return n * fatores[m[2].toLowerCase()];
}

function compararSeguro(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function configOAuth() {
  const clientId = process.env.OAUTH_CLIENT_ID;
  const clientSecret = process.env.OAUTH_CLIENT_SECRET;
  const redirectUri = process.env.OAUTH_URL_RETORNO;
  const segredo = process.env.SESSAO_SEGREDO;
  if (!clientId || !clientSecret || !redirectUri || !segredo) return null;
  return { clientId, clientSecret, redirectUri, segredo };
}

function extrairSessao(req) {
  const cookies = lerCookies(req);
  const token = cookies[COOKIE_SESSAO];
  if (!token) return { estado: 'ausente' };
  const segredo = process.env.SESSAO_SEGREDO;
  if (!segredo) return { estado: 'invalida' };
  try {
    const payload = jwt.verify(token, segredo, { algorithms: ['HS256'] });
    if (!payload || typeof payload.sub !== 'string' || !/^[a-z0-9_-]+:[^\s]+$/i.test(payload.sub)) {
      return { estado: 'invalida' };
    }
    return {
      estado: 'valida',
      sessao: {
        sub: payload.sub,
        fornecedor: typeof payload.fornecedor === 'string' ? payload.fornecedor : payload.sub.split(':')[0],
        nome: typeof payload.nome === 'string' ? payload.nome : payload.sub
      }
    };
  } catch (_) {
    return { estado: 'invalida' };
  }
}

function limparCookiePkce(res) {
  res.append('Set-Cookie', formatarCookie(COOKIE_PKCE, '', { path: '/v1/auth', maxAge: 0 }));
}

function montarAuth(app) {
  app.get(`/v1/auth/${FORNECEDOR}/inicio`, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const cfg = configOAuth();
    if (!cfg) {
      return res.status(503).json({
        erro: 'OAUTH_NAO_CONFIGURADO',
        mensagem: 'Configure OAUTH_CLIENT_ID, OAUTH_CLIENT_SECRET, OAUTH_URL_RETORNO e SESSAO_SEGREDO no .env.'
      });
    }
    const state = crypto.randomBytes(24).toString('base64url');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

    const pkceToken = jwt.sign({ state, code_verifier: codeVerifier }, cfg.segredo, {
      algorithm: 'HS256',
      expiresIn: '10m'
    });
    res.append('Set-Cookie', formatarCookie(COOKIE_PKCE, pkceToken, { path: '/v1/auth', maxAge: 600 }));

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      scope: 'read:user',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256'
    });
    return res.redirect(302, `${AUTHORIZE_URL}?${params.toString()}`);
  });

  app.get(`/v1/auth/${FORNECEDOR}/retorno`, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    limparCookiePkce(res);

    const cfg = configOAuth();
    if (!cfg) {
      return res.status(503).json({
        erro: 'OAUTH_NAO_CONFIGURADO',
        mensagem: 'OAuth não configurado no servidor.'
      });
    }

    if (req.query.error) {
      const motivo = encodeURIComponent(String(req.query.error));
      return res.redirect(302, `/?auth=recusado&motivo=${motivo}`);
    }

    const cookies = lerCookies(req);
    const pkceRaw = cookies[COOKIE_PKCE];
    const stateRecebido = typeof req.query.state === 'string' ? req.query.state : '';
    const codigo = typeof req.query.code === 'string' ? req.query.code : '';

    let pkce;
    try {
      if (!pkceRaw) throw new Error('Cookie PKCE em falta.');
      pkce = jwt.verify(pkceRaw, cfg.segredo, { algorithms: ['HS256'] });
    } catch (_) {
      return res.status(400).json({ erro: 'STATE_INVALIDO', mensagem: 'Pedido de autenticação inválido ou expirado.' });
    }

    if (!stateRecebido || !compararSeguro(stateRecebido, pkce.state)) {
      return res.status(400).json({ erro: 'STATE_INVALIDO', mensagem: 'Parâmetro state em falta ou inválido.' });
    }
    if (!codigo) {
      return res.status(400).json({ erro: 'CODIGO_EM_FALTA', mensagem: 'Código de autorização em falta.' });
    }

    try {
      const tokenResp = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          code: codigo,
          redirect_uri: cfg.redirectUri,
          code_verifier: pkce.code_verifier
        })
      });
      if (!tokenResp.ok) {
        console.error('OAuth token HTTP:', tokenResp.status);
        return res.redirect(302, '/?auth=erro');
      }
      const tokenJson = await tokenResp.json();
      if (!tokenJson || !tokenJson.access_token) {
        console.error('OAuth token erro:', tokenJson && tokenJson.error, tokenJson && tokenJson.error_description);
        return res.redirect(302, '/?auth=erro');
      }

      const userResp = await fetch(USER_URL, {
        headers: {
          Authorization: `Bearer ${tokenJson.access_token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Reporta-ESTGV'
        }
      });
      if (!userResp.ok) {
        console.error('OAuth user HTTP:', userResp.status);
        return res.redirect(302, '/?auth=erro');
      }
      const utilizador = await userResp.json();
      if (!utilizador || utilizador.id === undefined || utilizador.id === null) {
        return res.redirect(302, '/?auth=erro');
      }

      const duracao = process.env.SESSAO_DURACAO || '7d';
      const maxAge = duracaoEmSegundos(duracao);
      const sessaoJwt = jwt.sign(
        {
          sub: `${FORNECEDOR}:${utilizador.id}`,
          fornecedor: FORNECEDOR,
          nome: utilizador.name || utilizador.login || `Utilizador ${utilizador.id}`
        },
        cfg.segredo,
        { algorithm: 'HS256', expiresIn: maxAge }
      );

      res.append('Set-Cookie', formatarCookie(COOKIE_SESSAO, sessaoJwt, { path: '/', maxAge }));
      return res.redirect(302, '/?auth=ok');
    } catch (_) {
      return res.redirect(302, '/?auth=erro');
    }
  });

  app.get('/v1/sessao', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const resultado = extrairSessao(req);
    if (resultado.estado === 'valida') {
      return res.status(200).json({
        autenticado: true,
        fornecedor: resultado.sessao.fornecedor,
        nome: resultado.sessao.nome,
        conta: resultado.sessao.sub
      });
    }
    return res.status(200).json({ autenticado: false });
  });

  app.delete('/v1/sessao', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.append('Set-Cookie', formatarCookie(COOKIE_SESSAO, '', { path: '/', maxAge: 0 }));
    return res.status(204).end();
  });
}

module.exports = {
  COOKIE_SESSAO,
  COOKIE_PKCE,
  FORNECEDOR,
  lerCookies,
  extrairSessao,
  montarAuth
};
