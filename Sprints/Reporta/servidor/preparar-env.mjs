import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const ficheiro = fileURLToPath(new URL('.env', import.meta.url));
let atual = '';
try { atual = await readFile(ficheiro, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
if (/^(<<<<<<<|=======|>>>>>>>)/m.test(atual)) {
  console.error('O .env contém conflitos de merge. Resolva os marcadores no ficheiro local antes de arrancar; os valores existentes foram preservados.'); process.exitCode = 1;
} else {
  const faltam = [];
  for (const [nome, valor] of Object.entries({ PORT: '3000', MONGODB_URI: 'mongodb://127.0.0.1:27017/reporta', ADMIN_TOKEN: randomBytes(24).toString('hex'), SIMULAR_PERDA_RESPOSTA: '0', SIMULAR_503: '0' })) {
    if (!new RegExp('^\\s*' + nome + '\\s*=', 'm').test(atual)) faltam.push(nome + '=' + valor);
  }
  if (faltam.length) await writeFile(ficheiro, atual + (atual && !atual.endsWith('\n') ? '\n' : '') + faltam.join('\n') + '\n', { mode: 0o600 });
  console.log(faltam.length ? 'Configuração local preparada. Reveja MONGODB_URI no .env se necessário.' : 'Configuração local existente preservada.');
}
