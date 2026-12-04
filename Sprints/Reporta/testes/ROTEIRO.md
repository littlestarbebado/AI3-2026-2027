# Reprodução dos ensaios E2-03

## API automatizada (sem dependências de teste)
O script cria dados novos. Usar uma base isolada, por exemplo reporta_ensaios, e PORT=3313. Nunca apontar os ensaios para dados reais.

```powershell
# Terminal 1, dentro de Reporta/servidor, com MongoDB a correr:
$env:MONGODB_URI='mongodb://127.0.0.1:27017/reporta_ensaios'
$env:PORT='3313'
$env:ADMIN_TOKEN='apenas-ensaio-local'
$env:SIMULAR_503='0'
$env:SIMULAR_PERDA_RESPOSTA='0'
node servidor.js
```

```powershell
# Terminal 2, dentro de Reporta:
$env:ADMIN_TOKEN='apenas-ensaio-local'
$env:REPORTA_TEST_URL='http://localhost:3313'
node .\testes\api.cjs
```

Esperado: 14 grupos aprovados; incluem T1–T7 oficiais, concorrência, versões, candidatas, recusadas e validações. O histórico recebido usava outra numeração; a referência deste script é a tabela do enunciado. Os testes não apagam bases nem registos.

## Persistência e idempotência
Criar uma ocorrência com X-Cidadao e Idempotency-Key UUID. Guardar o corpo exato e a resposta. Parar e arrancar o servidor na mesma MONGODB_URI. Repetir: mesmo status, Location e corpo, Idempotent-Replayed true. No Compass verificar as quatro coleções e os índices de chave única/TTL.

## Browser: executar e registar no PC
(a) Primeira visita online e instalação no Chrome. Modo avião do sistema, abrir PWA, fotografia+GPS, guardar e capturar «Por enviar».
(b) Ainda offline, fechar o separador/janela da PWA, manter o Chrome autorizado a correr em segundo plano; voltar à rede e confirmar no servidor sem abrir a página. O agendamento pertence ao browser. Não confundir fechar o separador com terminar todo o processo Chrome.
(c) Firefox com outro UUID (outro perfil/browser), mesma posição e categoria: escolher «É esta» e capturar reforço.
(d) Outro perfil offline: guardar junto de ocorrência existente; voltar online, inspecionar pendentes/minhas/ocorrencias e capturar a associação ao id existente.
(e) Com rede escolher «É outra» em todas as candidatas apresentadas; verificar criação distinta.
(f) Servidor com SIMULAR_PERDA_RESPOSTA=1. Reforço com chave: primeira tentativa falha; replay conserva o status e traz Idempotent-Replayed. O contador sobe só uma vez. Desligar a simulação depois.
(g) Firefox com SIMULAR_503=3. Registar instantes das quatro tentativas e confirmar chave igual; intervalos próximos de 1,2,4 s com jitter. Repor SIMULAR_503=0.
(h) PATCH administrativo e esperar pelo pull (até cerca de 30 s em página visível); não recarregar.
(i) Criar reforço offline de uma ocorrência entretanto resolvida; ao voltar à rede mostrar erro 410 e «Comunicar como nova».

Nunca marcar um cenário como concluído só porque o código existe. As capturas automáticas fornecidas têm dados sintéticos e GPS simulado, não provam modo avião real ou a instalação no PC.

## Repetir percursos automáticos de browser (opcional)
O script `browser.cjs` exige Playwright instalado numa pasta de ferramentas de testes, fora de `servidor/`. Não adicionar Playwright às dependências de produção.

```powershell
$toolsReporta = Join-Path $env:TEMP 'reporta-ferramentas-teste'
npm.cmd install --prefix $toolsReporta playwright
$env:NODE_PATH = Join-Path $toolsReporta 'node_modules'
node "$toolsReporta\node_modules\playwright\cli.js" install chromium firefox
$env:REPORTA_TEST_URL='http://localhost:3313'
$env:ADMIN_TOKEN='apenas-ensaio-local'
$env:TEST_BROWSER='firefox'
node .\testes\browser.cjs
```

Usar uma base de testes nova/vazia para cada execução; estes percursos usam coordenadas fixas. Não usar a mesma base dos dados reais. O script cria comunicações sintéticas, altera o seu estado e grava capturas `reproducao-*.png`. O percurso Chromium força a ausência de Background Sync para exercitar o fallback; não prova o envio com separador fechado.

## T1–T7 via curl
Com o mesmo servidor de ensaios e as mesmas variáveis de teste, executar:
```powershell
node .\testes\curl.cjs
```
O script chama `curl.exe` no Windows e `curl` no Linux, grava JSON em ficheiros temporários para evitar problemas de aspas e verifica as respostas. Não apaga dados; usa UUIDs e coordenadas de ensaio novas.

## Testes unitários opcionais
Instalar fake-indexeddb apenas na pasta de ferramentas externa e repetir as verificações de transações e tratamento de respostas do SW:
```powershell
npm.cmd install --prefix $toolsReporta fake-indexeddb
$env:NODE_PATH = Join-Path $toolsReporta 'node_modules'
node .\testes\indexeddb.cjs
node .\testes\sw-respostas.cjs
```
São testes isolados com dados sintéticos; não substituem as demonstrações no browser.
