'use strict';
const express = require('express');
const path = require('node:path');
const crypto = require('node:crypto');
const { distanciaEmMetros } = require('./geo');
const { mongoose, Ocorrencia, Fotografia, ChaveIdempotencia, Contador } = require('./modelos');
const { montarAuth, extrairSessao } = require('./auth');
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
const CATEGORIAS = [
  { id: 'buraco', nome: 'Buraco no pavimento', raio: 15 },
  { id: 'semaforo', nome: 'Semáforo avariado', raio: 20 },
  { id: 'iluminacao', nome: 'Iluminação pública', raio: 30 },
  { id: 'sinalizacao', nome: 'Sinalização danificada', raio: 25 },
  { id: 'outro', nome: 'Outro', raio: 20 }
];
const raios = Object.fromEntries(CATEGORIAS.map(c => [c.id, c.raio]));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const erro = (status, codigo, mensagem) => Object.assign(new Error(mensagem), { status, codigo });
function falhar(res, status, codigo, mensagem) { return res.status(status).set('Cache-Control', 'no-store').json({ erro: codigo, mensagem }); }
function protegido(req, res, next) {
  const sessao = extrairSessao(req);
  if (sessao.estado === 'valida') {
    req.cidadao = sessao.sessao.sub;
    req.autenticado = true;
    return next();
  }
  if (sessao.estado === 'invalida') {
    return falhar(res, 401, 'SESSAO_INVALIDA', 'Sessão inválida ou expirada. Inicie sessão novamente.');
  }
  const id = req.get('X-Cidadao');
  if (!id || !uuid.test(id.trim())) return falhar(res, 401, 'IDENTIFICACAO_INVALIDA', 'X-Cidadao deve ser um UUID.');
  req.cidadao = id.trim().toLowerCase();
  req.autenticado = false;
  next();
}
const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
function publica(o) {
  return Object.fromEntries(['id', 'categoria', 'descricao', 'localizacao', 'temFotografia', 'estado', 'comunicacoes', 'criadaEm', 'atualizadaEm', 'versao'].map(k => [k, k === 'localizacao' ? { lat: o.localizacao.lat, lng: o.localizacao.lng, precisao: o.localizacao.precisao } : o[k]]));
}
// Pura: depende apenas da categoria, ponto, exclusões e lista recebida; não lê MongoDB.
function procurarSemelhantes(categoria, localizacao, excluir = [], candidatas = []) {
  const omitidas = new Set(excluir.map(String));
  return candidatas.filter(o => o.categoria === categoria && o.estado !== 'resolvida' && !omitidas.has(String(o.id)))
    .map(o => ({ ocorrencia: o, distancia: distanciaEmMetros(localizacao, o.localizacao) }))
    .filter(c => c.distancia <= raios[categoria]).sort((a, b) => a.distancia - b.distancia || String(a.ocorrencia.id).localeCompare(String(b.ocorrencia.id)));
}
// Uma única instância Node: serializa as escritas e o snapshot de pull.
// Além dos duplicados, evita publicar um cursor antes de uma versão anterior estar gravada.
let cauda = Promise.resolve();
function serializar(fn) { const execucao = cauda.then(fn); cauda = execucao.catch(() => {}); return execucao; }
async function versaoSeguinte() {
  const c = await Contador.findOneAndUpdate({ _id: 'versao' }, { $inc: { valor: 1 } }, { upsert: true, new: true, setDefaultsOnInsert: false }).lean();
  return c.valor;
}
async function reforcar(id, cidadao, statusNovo) {
  let atual = await Ocorrencia.findOne({ id }).lean();
  if (!atual) throw erro(404, 'RECURSO_INEXISTENTE', 'Ocorrência inexistente.');
  if (atual.estado === 'resolvida') throw erro(410, 'OCORRENCIA_RESOLVIDA', 'Ocorrência resolvida. Pode comunicar o problema como novo.');
  // O incremento e a pertença do cidadão (UUID ou conta OAuth) são uma só escrita atómica.
  const v = await versaoSeguinte();
  const resultado = await Ocorrencia.updateOne({ id, estado: { $ne: 'resolvida' }, cidadaos: { $ne: cidadao } }, {
    $inc: { comunicacoes: 1 }, $addToSet: { cidadaos: cidadao }, $set: { versao: v, atualizadaEm: new Date() }
  });
  atual = await Ocorrencia.findOne({ id }).lean();
  if (!resultado.modifiedCount && atual.estado === 'resolvida') throw erro(410, 'OCORRENCIA_RESOLVIDA', 'Ocorrência resolvida.');
  return { status: resultado.modifiedCount ? statusNovo : 200, location: `/v1/ocorrencias/${id}`, resposta: { resultado: resultado.modifiedCount ? 'reforcada' : 'ja-comunicada', ocorrencia: publica(atual) } };
}
function canonico(valor) {
  if (Array.isArray(valor)) return '[' + valor.map(canonico).join(',') + ']';
  if (valor && typeof valor === 'object') return '{' + Object.keys(valor).sort().map(k => JSON.stringify(k) + ':' + canonico(valor[k])).join(',') + '}';
  return JSON.stringify(valor);
}
let restantes503 = Number(process.env.SIMULAR_503 || 0);
async function post(req, res, executar) {
  if (restantes503 > 0) { restantes503--; res.set('Retry-After', '2'); return falhar(res, 503, 'SERVICO_INDISPONIVEL', 'Falha temporária simulada.'); }
  const h = req.get('Idempotency-Key');
  if (h !== undefined && !uuid.test(h.trim())) throw erro(400, 'CHAVE_INVALIDA', 'Idempotency-Key deve ser UUID.');
  const chave = h && h.trim().toLowerCase();
  const pedido = canonico({ metodo: req.method, rota: req.path, corpo: req.body || {} });
  const resultado = await serializar(async () => {
    async function repeticao() {
      const anterior = await ChaveIdempotencia.findOne({ cidadao: req.cidadao, chave }).lean();
      if (!anterior) return null;
      if (Date.now() - new Date(anterior.criadaEm).getTime() >= 86400000) {
        await ChaveIdempotencia.deleteOne({ _id: anterior._id }); return null;
      }
      if (anterior.pedido !== pedido) throw erro(409, 'CONFLITO_IDEMPOTENCIA', 'Chave já utilizada noutro pedido.');
      return { status: anterior.status, location: anterior.location, resposta: anterior.resposta, replay: true };
    }
    if (chave) { const r = await repeticao(); if (r) return r; }
    const r = await executar();
    if (chave) {
      try { await ChaveIdempotencia.create({ cidadao: req.cidadao, chave, pedido, status: r.status, location: r.location, resposta: r.resposta }); }
      catch (e) { if (e.code !== 11000) throw e; const anterior = await repeticao(); if (!anterior) throw e; return anterior; }
    }
    return r;
  });
  if (resultado.replay) res.set('Idempotent-Replayed', 'true');
  else if (chave && process.env.SIMULAR_PERDA_RESPOSTA === '1') { req.socket.destroy(); return; }
  return res.status(resultado.status).set('Cache-Control', 'no-store').set('Location', resultado.location).json(resultado.resposta);
}
function coordenada(v, limite) { return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limite; }

montarAuth(app);

app.get('/v1/categorias', (req, res) => res.set('Cache-Control', 'public, max-age=86400').json(CATEGORIAS));
app.get('/v1/ocorrencias/semelhantes', asyncRoute(async (req, res) => {
  const { categoria, lat, lng } = req.query;
  if (typeof categoria !== 'string' || !Object.hasOwn(raios, categoria)) throw erro(400, 'CATEGORIA_INVALIDA', 'Categoria inválida.');
  if (typeof lat !== 'string' || typeof lng !== 'string' || !lat.trim() || !lng.trim() || !coordenada(Number(lat), 90) || !coordenada(Number(lng), 180)) throw erro(400, 'LOCALIZACAO_INVALIDA', 'Coordenadas inválidas.');
  const candidatas = await Ocorrencia.find({ categoria, estado: { $ne: 'resolvida' } }).lean();
  res.set('Cache-Control', 'no-store').json({ candidatas: procurarSemelhantes(categoria, { lat: Number(lat), lng: Number(lng) }, [], candidatas).slice(0, 5).map(c => ({ ocorrencia: publica(c.ocorrencia), distancia: c.distancia })) });
}));
app.get('/v1/ocorrencias', asyncRoute(async (req, res) => {
  const b = typeof req.query.bbox === 'string' ? req.query.bbox.split(',') : [];
  const n = b.map(Number); const [x1, y1, x2, y2] = n;
  if (b.length !== 4 || b.some(x => !x.trim()) || !coordenada(x1, 180) || !coordenada(x2, 180) || !coordenada(y1, 90) || !coordenada(y2, 90) || x1 > x2 || y1 > y2) throw erro(400, 'BBOX_INVALIDO', 'bbox deve ser minLng,minLat,maxLng,maxLat.');
  const lista = await Ocorrencia.find({ estado: { $ne: 'resolvida' }, 'localizacao.lat': { $gte: y1, $lte: y2 }, 'localizacao.lng': { $gte: x1, $lte: x2 } }).lean();
  res.set('Cache-Control', 'no-store').json(lista.map(publica));
}));
app.post('/v1/ocorrencias', protegido, asyncRoute(async (req, res) => post(req, res, async () => {
  const { categoria, descricao, localizacao: l, fotografia, recusadas = [] } = req.body || {};
  if (typeof categoria !== 'string' || !Object.hasOwn(raios, categoria)) throw erro(400, 'CATEGORIA_INVALIDA', 'Categoria inválida.');
  if (typeof descricao !== 'string' || descricao.trim().length < 10 || descricao.trim().length > 500) throw erro(400, 'DESCRICAO_INVALIDA', 'Descrição entre 10 e 500 caracteres.');
  if (!l || !coordenada(l.lat, 90) || !coordenada(l.lng, 180) || typeof l.precisao !== 'number' || !Number.isFinite(l.precisao) || l.precisao < 0) throw erro(400, 'LOCALIZACAO_INVALIDA', 'Localização inválida.');
  if (!Array.isArray(recusadas) || recusadas.some(x => typeof x !== 'string' && !Number.isInteger(x))) throw erro(400, 'RECUSADAS_INVALIDAS', 'Lista de identificadores inválida.');
  let jpeg = null;
  if (fotografia !== undefined) {
    if (typeof fotografia !== 'string' || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(fotografia)) throw erro(400, 'FOTOGRAFIA_INVALIDA', 'Fotografia JPEG em data URL inválida.');
    jpeg = Buffer.from(fotografia.split(',')[1], 'base64');
    if (jpeg.length > 300 * 1024 || jpeg.length < 3 || jpeg[0] !== 255 || jpeg[1] !== 216 || jpeg[2] !== 255) throw erro(400, 'FOTOGRAFIA_INVALIDA', 'JPEG inválido ou superior a 300 KB.');
  }
  const candidatas = await Ocorrencia.find({ categoria, estado: { $ne: 'resolvida' } }).lean();
  const semelhantes = procurarSemelhantes(categoria, l, recusadas, candidatas);
  if (semelhantes.length) return reforcar(semelhantes[0].ocorrencia.id, req.cidadao, 200);
  const id = crypto.randomUUID(); const agora = new Date();
  const v = await versaoSeguinte();
  // Buffer separado; a ocorrência só anuncia fotografia depois de a guardar.
  if (jpeg) await Fotografia.create({ ocorrenciaId: id, jpeg });
  const nova = await Ocorrencia.create({ id, categoria, descricao: descricao.trim(), localizacao: l, temFotografia: Boolean(jpeg), estado: 'aberta', comunicacoes: 1, criadaEm: agora, atualizadaEm: agora, versao: v, cidadaos: [req.cidadao] });
  return { status: 201, location: `/v1/ocorrencias/${id}`, resposta: { resultado: 'criada', ocorrencia: publica(nova) } };
})));
app.post('/v1/ocorrencias/:id/reforcos', protegido, asyncRoute(async (req, res) => post(req, res, () => reforcar(req.params.id, req.cidadao, 201))));
app.get('/v1/ocorrencias/:id/fotografia', asyncRoute(async (req, res) => {
  const foto = await Fotografia.findOne({ ocorrenciaId: req.params.id }).lean();
  if (!foto) throw erro(404, 'FOTOGRAFIA_NAO_ENCONTRADA', 'Fotografia inexistente.');
  res.set('Content-Type', 'image/jpeg').set('Cache-Control', 'no-store').send(Buffer.from(foto.jpeg.buffer || foto.jpeg));
}));
app.get('/v1/ocorrencias/alteracoes', protegido, asyncRoute(async (req, res) => {
  const s = req.query.desde;
  if (typeof s !== 'string' || !/^\d+$/.test(s) || !Number.isSafeInteger(Number(s))) throw erro(400, 'PARAMETRO_INVALIDO', 'desde deve ser inteiro não negativo.');
  const desde = Number(s);
  const resposta = await serializar(async () => {
    const lista = await Ocorrencia.find({ cidadaos: req.cidadao, versao: { $gt: desde } }).sort({ versao: 1 }).lean();
    return { alteracoes: lista.map(publica), cursor: lista.length ? lista[lista.length - 1].versao : desde };
  });
  res.set('Cache-Control', 'private, no-store').json(resposta);
}));
app.patch('/v1/admin/ocorrencias/:id', asyncRoute(async (req, res) => {
  if (!process.env.ADMIN_TOKEN || req.get('X-Admin-Token') !== process.env.ADMIN_TOKEN) throw erro(403, 'TOKEN_INVALIDO', 'Token de administração inválido.');
  const estado = req.body && req.body.estado;
  if (!['aberta', 'em-resolucao', 'resolvida'].includes(estado)) throw erro(400, 'ESTADO_INVALIDO', 'Estado inválido.');
  const resultado = await serializar(async () => {
    if (!await Ocorrencia.exists({ id: req.params.id })) throw erro(404, 'RECURSO_INEXISTENTE', 'Ocorrência inexistente.');
    const v = await versaoSeguinte();
    return Ocorrencia.findOneAndUpdate({ id: req.params.id }, { $set: { estado, versao: v, atualizadaEm: new Date() } }, { new: true }).lean();
  });
  res.set('Cache-Control', 'no-store').json(publica(resultado));
}));
// O SW decide a cache. Não permitir que a cache HTTP mascare /v1/.
app.use(express.static(path.join(__dirname, 'public'), { setHeaders(res, ficheiro) { if (/sw\.js$/.test(ficheiro)) res.set('Cache-Control', 'no-cache'); } }));
app.use((req, res) => falhar(res, 404, 'NAO_ENCONTRADO', 'Rota inexistente.'));
app.use((e, req, res, next) => {
  if (res.headersSent) return next(e);
  const status = ['entity.parse.failed', 'entity.too.large'].includes(e.type) ? 400 : e.status || 500;
  if (status === 500) console.error('Falha ao processar pedido:', e.name);
  falhar(res, status, e.codigo || (status === 400 ? 'PEDIDO_INVALIDO' : 'ERRO_INTERNO'), status === 500 ? 'Erro interno. Tente novamente.' : e.message);
});
async function iniciar() {
  const porta = Number(process.env.PORT || 3000);
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) throw new Error('PORT inválida.');
  if (!process.env.MONGODB_URI) throw new Error('Configure MONGODB_URI no .env.');
  if (!Number.isInteger(restantes503) || restantes503 < 0) throw new Error('SIMULAR_503 deve ser inteiro não negativo.');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  await Promise.all([Ocorrencia.init(), Fotografia.init(), ChaveIdempotencia.init(), Contador.init()]);
  return app.listen(porta, () => console.log(`Reporta pronto: http://localhost:${porta} — MongoDB ligado.`));
}
if (require.main === module) iniciar().catch(async () => {
  console.error('Não foi possível iniciar Reporta. Confirme PORT, SIMULAR_503, MONGODB_URI e se o MongoDB está acessível.');
  await mongoose.disconnect().catch(() => {}); process.exitCode = 1;
});
module.exports = { app, iniciar, procurarSemelhantes };
