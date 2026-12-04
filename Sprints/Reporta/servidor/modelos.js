'use strict';
const mongoose = require('mongoose');
const { Schema } = mongoose;
const localizacao = new Schema({ lat: Number, lng: Number, precisao: Number }, { _id: false });
const ocorrencia = new Schema({
  id: { type: String, required: true, unique: true },
  categoria: { type: String, required: true }, descricao: String, localizacao,
  temFotografia: Boolean, estado: String, comunicacoes: Number,
  criadaEm: Date, atualizadaEm: Date, versao: { type: Number, required: true, unique: true },
  cidadaos: { type: [String], default: [], select: false }
}, { versionKey: false });
ocorrencia.index({ categoria: 1, estado: 1 });
ocorrencia.index({ cidadaos: 1, versao: 1 });
const fotografia = new Schema({ ocorrenciaId: { type: String, required: true, unique: true }, jpeg: { type: Buffer, required: true } }, { versionKey: false });
const chave = new Schema({
  cidadao: { type: String, required: true }, chave: { type: String, required: true },
  pedido: { type: String, required: true }, status: Number, location: String,
  resposta: Schema.Types.Mixed, criadaEm: { type: Date, required: true, default: Date.now }
}, { versionKey: false });
chave.index({ cidadao: 1, chave: 1 }, { unique: true });
chave.index({ criadaEm: 1 }, { expireAfterSeconds: 86400 });
const contador = new Schema({ _id: String, valor: { type: Number, default: 0 } }, { versionKey: false });
module.exports = {
  mongoose,
  Ocorrencia: mongoose.model('Ocorrencia', ocorrencia),
  Fotografia: mongoose.model('Fotografia', fotografia),
  ChaveIdempotencia: mongoose.model('ChaveIdempotencia', chave),
  Contador: mongoose.model('Contador', contador)
};
