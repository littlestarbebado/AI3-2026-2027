# Registo de Desenvolvimento, Ensaios, Reflexão e Entrega Final — Reporta
**Unidade Curricular:** Aplicações para a Internet III · ESTGV  
**Sprint Final:** E2-04 (OAuth 2.0 com PKCE, Consolidação, Reflexão e Entrega)  
**Grupo:** Dani, Bia, Dinis, Mónica  
**Tag de Entrega:** `entrega-final`

---

## 1. Diagnóstico Inicial

Antes da implementação do sistema Reporta, identificaram-se os quatro riscos estruturais de uma aplicação de comunicação de ocorrências na via pública em contexto móvel:

1. **Conectividade intermitente:** o cidadão comunica no terreno (túneis, ruas estreitas, dados móveis instáveis). Uma aplicação que dependa de `fetch` síncrono direto perde o formulário e a fotografia quando a rede falha. Solução adotada: PWA com Service Worker e fila persistente em IndexedDB.
2. **Duplicados no espaço público:** vários cidadãos comunicam o mesmo problema a poucos metros de distância. Solução adotada: pré-consulta de candidatas próximas (`/v1/ocorrencias/semelhantes`) e deduplicação no servidor por categoria e raio geográfico.
3. **Duplicados por falha de rede (retransmissão):** quando a resposta HTTP se perde após o servidor gravar a ocorrência, o cliente reenvia o pedido. Solução adotada: `Idempotency-Key` (UUID gerado no momento em que a pendente é criada) persistida no servidor em MongoDB com TTL de 24 h.
4. **Identidade e privacidade:** o cidadão deve poder comunicar anonimamente sem registo obrigatório (`X-Cidadao`), mas também poder associar as suas comunicações a uma conta entre vários dispositivos sem expor tokens OAuth ao browser (modelo *Backend for Frontend* com OAuth 2.0 + PKCE).

---

## 2. Categorias e Justificação dos Raios de Proximidade

| Categoria (`id`) | Nome Apresentado | Raio (metros) | Justificação Técnica |
|---|---|---|---|
| `buraco` | Buraco no pavimento | **15 m** | Buracos no asfalto e passeios são anomalias pontuais. Duas comunicações a menos de 15 m na mesma via referem-se praticamente sempre ao mesmo problema na faixa de rodagem. |
| `semaforo` | Semáforo avariado | **20 m** | Os semáforos de um cruzamento ou entroncamento urbano distam habitualmente entre 10 e 20 m entre si. O raio de 20 m abrange o nó viário sem fundir cruzamentos vizinhos. |
| `iluminacao` | Iluminação pública | **30 m** | A distância média entre postes de iluminação pública na malha urbana situa-se entre 25 m e 35 m. Um raio de 30 m agrupa relatos sobre a mesma luminária ou troço apagado. |
| `sinalizacao` | Sinalização danificada | **25 m** | Sinais verticais de código ou marcações no piso possuem uma área de influência visual em torno de 25 m no mesmo troço da rua. |
| `outro` | Outro | **20 m** | Raio intermédio conservador para ocorrências de natureza diversa no espaço urbano. |

---

## 3. Tabela de Estratégias HTTP e Cache-Control (Etapa 4.1 — Atualizada para E2-04)

| Rota HTTP | Método | `Cache-Control` | Autenticação / Identidade | Descrição e Finalidade |
|---|---|---|---|---|
| `/v1/categorias` | `GET` | `public, max-age=86400` | Pública | Lista as cinco categorias e respetivos raios. Dados públicos praticamente estáticos. |
| `/v1/ocorrencias/semelhantes` | `GET` | `no-store` | Pública | Devolve até 5 candidatas ordenadas por distância para prevenção de duplicados no formulário. |
| `/v1/ocorrencias` | `GET` | `no-store` | Pública | Lista ocorrências ativas (não resolvidas) dentro da `bbox` para o mapa. |
| `/v1/ocorrencias` | `POST` | `no-store` | Cookie `reporta_sessao` **ou** `X-Cidadao` | Cria nova ocorrência ou reforça existente no raio. Suporta `Idempotency-Key`. |
| `/v1/ocorrencias/:id/reforcos` | `POST` | `no-store` | Cookie `reporta_sessao` **ou** `X-Cidadao` | Reforço direto a uma ocorrência existente. Suporta `Idempotency-Key`. |
| `/v1/ocorrencias/:id/fotografia` | `GET` | `no-store` | Pública | Devolve a fotografia JPEG em binário (`image/jpeg`). |
| `/v1/ocorrencias/alteracoes` | `GET` | `private, no-store` | Cookie `reporta_sessao` **ou** `X-Cidadao` | Feed incremental com cursor (`desde`) das ocorrências comunicadas ou reforçadas pela identidade ativa. |
| `/v1/admin/ocorrencias/:id` | `PATCH` | `no-store` | `X-Admin-Token` | Altera estado administrativo (`aberta`, `em-resolucao`, `resolvida`). |
| `/v1/auth/github/inicio` | `GET` | `no-store` | Pública | Inicia OAuth 2.0 + PKCE (`302` para GitHub + cookie temporário `HttpOnly` em `/v1/auth`). |
| `/v1/auth/github/retorno` | `GET` | `no-store` | Cookie PKCE temporário | Valida `state`, troca `code`+`code_verifier` no servidor e emite cookie de sessão JWT (`302`). |
| `/v1/sessao` | `GET` | `private, no-store` | Cookie `reporta_sessao` (opcional) | Devolve `{ autenticado, fornecedor?, nome?, conta? }`. |
| `/v1/sessao` | `DELETE` | `no-store` | Cookie `reporta_sessao` (opcional) | Termina a sessão (`204`) limpando o cookie, sem apagar pendentes locais. |

---

## 4. Respostas aos «Antes de avançar» (Etapas 4.1 e 4.2 — Revistas com MongoDB)

### 4.1 — Porque é que as respostas da API (`/v1/`) usam `no-store` (ou `private, no-store`) e não são guardadas na Cache API pelo Service Worker?
A Cache API destina-se apenas aos recursos estáticos da interface (HTML, CSS, JS, manifesto e ícones em `interface-v3`). As respostas da API contêm estado dinâmico (contagens de comunicações, transições administrativas e dados privados de sessão). Se o Service Worker ou uma cache HTTP intermédia servisse respostas antigas de `/v1/`, o cliente poderia apresentar ocorrências já resolvidas, falhar a deteção de duplicados ou expor respostas de `/v1/sessao` e `/v1/ocorrencias/alteracoes` entre utilizadores. A persistência local dos dados dinâmicos é controlada explicitamente em **IndexedDB**.

### 4.2 — Concorrência, atomicidade e persistência (revista após migração para MongoDB)
1. **Da atomicidade síncrona em memória para MongoDB com serialização:**
   No E2-02, não usar `await` entre a procura de semelhantes e a escrita em `Map` tornava a operação atómica no *Event Loop* do Node.js. Com MongoDB (E2-03/E2-04), todas as leituras e escritas são assíncronas (`await`), pelo que dois pedidos concorrentes podem intercalar-se. Para impedir duplicados e inversões de cursor, o servidor combina:
   - uma fila de promessas `serializar()` para escritas e snapshots de pull (garantindo que nenhuma versão futura é publicada antes de a versão anterior estar gravada);
   - atualizações atómicas no MongoDB (`updateOne` com filtro `{ id, estado: { $ne: 'resolvida' }, cidadaos: { $ne: cidadao } }` + `$inc` + `$addToSet`);
   - índices únicos em `Ocorrencia.id`, `Ocorrencia.versao` e `ChaveIdempotencia(cidadao, chave)`.
2. **Como a `Idempotency-Key` resolve a perda da resposta HTTP:**
   Cada pendente nasce com um UUID fixo (`chave`) guardado em IndexedDB. Se a ligação cair depois de o servidor executar o `POST` mas antes de a resposta chegar ao cliente, o cliente reenvia exatamente o mesmo pedido e a mesma `Idempotency-Key`. O servidor encontra a entrada em `ChaveIdempotencia` (persistida em MongoDB com TTL de 24 h), verifica o corpo canónico e devolve a resposta original com `Idempotent-Replayed: true` sem duplicar a ocorrência nem o reforço. Se o corpo for diferente, responde `409 Conflict`.
3. **Porque é que `/v1/ocorrencias/alteracoes` filtra por cidadão (ou conta):**
   Reduz largura de banda e protege a privacidade: cada utilizador sincroniza apenas as ocorrências em que participou (criou ou reforçou), recebendo atualizações de contagem e estado administrativo (incluindo `resolvida`) a partir do seu cursor `cursor:<identidade>`.
4. **Persistência real em MongoDB:**
   Substituiu o ficheiro JSON local. Os documentos ficam em quatro coleções (`ocorrencias`, `fotografias`, `chaveidempotencias` com índice TTL de 86 400 s, e `contadors` para o contador monotónico `versao`), sobrevivendo a reinícios do servidor.

---

## 5. Armazenamento Persistente (`navigator.storage.persist()`) — Base para CA1

O pedido `navigator.storage.persist()` é invocado no arranque da aplicação (`app.js → persistencia()`), registando o resultado em `meta.persistencia-pedida` e mostrando-o na interface (`#armazenamento`).

| Browser | Resultado observado em `http://localhost:3000` | Observação técnica |
|---|---|---|
| **Chrome / Chromium** | `false` em visita inicial (passa a `true` após instalar a PWA / critérios de envolvimento do browser) | O Chrome decide automaticamente por heurística (instalação, favoritos, permissões) sem mostrar caixa de diálogo ao utilizador. |
| **Firefox** | `false` se o utilizador recusar ou ignorar o pedido; `true` após aceitar a permissão apresentada na barra de endereço | O Firefox apresenta um pedido explícito de permissão de armazenamento persistente ao utilizador. |

> **Nota para CA1:** Mesmo quando `persist()` devolve `true`, o browser apenas protege a origem contra despejo automático por falta de espaço em disco; se o utilizador limpar manualmente os dados do site, as pendentes ainda não sincronizadas são eliminadas.

---

## 6. Resultados dos Testes T1 a T7 (Servidor Final com MongoDB e OAuth 4.6)

Executados contra o servidor final (`node --env-file=.env servidor.js` com MongoDB ligado) através de `node --env-file=.env testes/api.cjs` e `curl`:

- **T1 (Criação e privacidade + `GET /v1/categorias`):** `GET /v1/categorias` devolve `200 OK` com `Cache-Control: public, max-age=86400` e as 5 categorias. `POST /v1/ocorrencias` cria ocorrência (`201 Created`, `Location: /v1/ocorrencias/<id>`, `comunicacoes: 1`) e nunca expõe o campo `cidadaos`.
- **T2 (Fusão de cidadãos diferentes dentro do raio):** segundo cidadão a ~8 m (dentro do raio de 15 m de `buraco`) recebe `200 OK`, `resultado: "reforcada"`, mesmo `id` e `Location`, `comunicacoes: 2`.
- **T3 (Mesmo cidadão não conta novamente):** nova tentativa do segundo cidadão na mesma localização devolve `200 OK`, `resultado: "ja-comunicada"`, `comunicacoes` mantém-se em `2`.
- **T4 (Categoria diferente no mesmo local):** comunicação de `semaforo` nas mesmas coordenadas cria nova ocorrência (`201 Created`) com `id` distinto.
- **T5 (Idempotência — replay exato e conflito):** repetição com a mesma `Idempotency-Key` e corpo idêntico devolve a resposta guardada no MongoDB com `Idempotent-Replayed: true`; mesma chave com corpo alterado devolve `409 Conflict` (`CONFLITO_IDEMPOTENCIA`).
- **T6 (Resolução administrativa e reforço recusado):** `PATCH /v1/admin/ocorrencias/:id` com `X-Admin-Token` válido muda para `resolvida` (`200 OK`); reforço posterior devolve `410 Gone` (`OCORRENCIA_RESOLVIDA`).
- **T7 (Pull incremental com cursor):** `GET /v1/ocorrencias/alteracoes?desde=0` devolve a ocorrência atualizada com `Cache-Control: private, no-store` e o novo `cursor`; nova chamada com `desde=<cursor>` devolve `alteracoes: []`.
- **Concorrência e validações adicionais:** verificados em `testes/api.cjs` (duas criações simultâneas fundem numa só ocorrência; dois reforços simultâneos do mesmo cidadão incrementam apenas 1 vez; 5 escritas simultâneas geram 5 versões únicas; validações 400/401/404 aprovadas).

---

## 7. Cenários (a) a (j) da Etapa 4.7 e Tabela de Gatilhos

### Registo de ensaios

Para o vídeo, repetimos **(b), (d) e (f)** segundo o [enunciado, §4.7, ponto 23](https://github.com/cunhaestgv/AI3-2026-2027/issues/15). As restantes linhas são apontamentos anteriores. A sua correspondência com as letras do enunciado e as respetivas evidências continuam por rever.

| Cenário | Descrição | Resultado esperado e observado | Evidência / Captura |
|---|---|---|---|
| **(a)** | Arranque e instalação da PWA + pré-cache da interface | SW `interface-v2` ativo; recursos estáticos em Cache API; `/v1/` nunca entra na cache. | `servidor/evidencias/log-sw-respostas.txt` |
| **(b)** | Regresso da rede com a aplicação fechada | Guardámos a comunicação offline e fechámos o Reporta antes de repor a rede. Com o Chrome aberto e zero separadores do Reporta, o MongoDB passou de zero para uma ocorrência. | [Vídeo, 00:00](video/reporta-demo.mp4) |
| **(c)** | Reconexão e sincronização automática | Ao voltar a rede, o SW envia o `POST` com `Idempotency-Key`, move para `minhas` (`✓ Criada`) e atualiza estado via pull. | `servidor/evidencias/log-api-chromium.txt` |
| **(d)** | Fusão ao sincronizar no Firefox | Outro cidadão comunicou o mesmo buraco offline a cerca de 8 m. Ao recuperar a ligação, a lista mostrou «Juntada». A pendente saiu da fila e `minhas` associou `idLocal = 1` ao ID de (b). O MongoDB manteve uma ocorrência com duas comunicações. | [Vídeo, 00:27](video/reporta-demo.mp4) · [Dados antes e depois](video/indexeddb-d.json) |
| **(e)** | Perda de resposta (`SIMULAR_PERDA_RESPOSTA=1`) | Socket fechado após gravação no MongoDB; retransmissão com a mesma `Idempotency-Key` recebe `Idempotent-Replayed: true` sem duplicar. | `servidor/evidencias/log-persistencia-falhas.txt` |
| **(f)** | Perda da resposta a um reforço | Com `SIMULAR_PERDA_RESPOSTA=1`, o primeiro POST falhou com `ERR_EMPTY_RESPONSE`. «Sincronizar agora» repetiu o pedido com a mesma chave, cidadão e corpo. O segundo POST recebeu `201` com `Idempotent-Replayed: true`. O contador passou de 2 para 3. | [Vídeo, 01:02](video/reporta-demo.mp4) · Network a partir de 01:24 |
| **(g)** | Erros permanentes (`400`, `404`, `409`, `410`) | Pendente é retida com selo `⚠ Erro` (não é repetida em ciclo infinito); no `410` surge o botão «Comunicar como nova». | `servidor/evidencias/chromium-estados-erros.png`, `firefox-estados-erros.png` |
| **(h)** | Alteração administrativa (`PATCH`) e pull incremental | Estado muda para `Em resolução` / `Resolvida` e aparece na lista do cidadão sem recarregar a página. | `servidor/evidencias/log-api-firefox.txt` |
| **(i)** | Utilização móvel e acessibilidade | Campos com `<label>`, foco visível, estados distinguíveis por símbolo + borda + texto (não só cor), alvos ≥ 44 px, auditoria Lighthouse Accessibility revista. | *(Acrescentar captura Lighthouse Mobile)* |
| **(j)** | **OAuth 4.6:** Mesma conta em dois browsers | Conta GitHub entra no Chrome e no Firefox; reforça a mesma ocorrência nos dois; contador `comunicacoes` sobe apenas uma vez e a atualização chega aos dois sem recarregar. | *(Acrescentar captura `oauth-cenario-j.png`)* |

### Tabela de Gatilhos de Sincronização
| Gatilho | Mecanismo | Comportamento |
|---|---|---|
| Arranque da página (`iniciar`) | `pedirSync()` após `serviceWorker.ready` | Tenta escoar pendentes e faz pull inicial (anónimo + conta se autenticado). |
| Nova comunicação / reforço (`guardar`) | `pedirSync()` | Regista `sync` (Background Sync se disponível) e envia `postMessage({ tipo: 'sincronizar' })`. |
| Botão «Sincronizar agora» | `pedirSync(true)` | Cancela eventual temporizador de espera (*backoff*) e força tentativa imediata. |
| Regresso da ligação (`window.online`) | `consultarSessao().then(() => pedirSync(true))` | Atualiza estado da sessão e dispara sincronização imediata. |
| Página volta a ficar visível (`visibilitychange`) | `pedirSync()` | Atualiza estados administrativos e alterações de outros dispositivos. |
| Pull periódico (`setInterval` 30 s) | `pedirSync()` se página visível e fora de *backoff* | Recebe alterações de estado (`PATCH`) e reforços de outros dispositivos sem recarregar. |
| Regresso de autenticação (`/?auth=ok`) | `pedirSync(true)` | Escoa imediatamente pendentes da conta retidas após `sessao-expirada`. |
| Background Sync (`sync` no SW) | `sincronizar-reporta` | Permite sincronizar no Chromium mesmo após fechar o separador. |
| Plano B (`setTimeout` com `tempoDeEspera`) | *Backoff* exponencial com *jitter* (1 s a 60 s) | Garante novas tentativas no Firefox e quando `Background Sync` não está disponível. |

---

## 8. Evidência da Etapa 4.6 — OAuth 2.0 com PKCE (GitHub)

### 8.1 Fornecedor e Configuração
- **Fornecedor:** GitHub OAuth App (`https://github.com/settings/developers` → *OAuth Apps*).
- **URL de retorno registado:** `http://localhost:3000/v1/auth/github/retorno` (ajustar a porta caso `PORT` seja diferente).
- **Âmbito mínimo:** `read:user`.
- **Variáveis no `servidor/.env`** (não versionado; modelo em `servidor/.env.exemplo`):
  ```env
  OAUTH_CLIENT_ID=<client_id_da_app_github>
  OAUTH_CLIENT_SECRET=<client_secret_da_app_github>
  OAUTH_URL_RETORNO=http://localhost:3000/v1/auth/github/retorno
  SESSAO_SEGREDO=<segredo_aleatorio_min_32_bytes>
  SESSAO_DURACAO=7d
  ```

### 8.2 Explicação do Fluxo Authorization Code com PKCE e Ataques Evitados
1. Ao clicar em **«Entrar com GitHub»**, o browser navega para `GET /v1/auth/github/inicio`.
2. O servidor gera dois valores criptograficamente aleatórios com `node:crypto`: `state` (24 bytes) e `code_verifier` (32 bytes), e calcula `code_challenge = BASE64URL(SHA-256(code_verifier))`.
3. O servidor guarda `{ state, code_verifier }` num cookie temporário assinado (`reporta_oauth_pkce`, `HttpOnly; Secure; SameSite=Lax; Path=/v1/auth; Max-Age=600`) e redireciona (`302`) para `https://github.com/login/oauth/authorize` com `response_type=code`, `client_id`, `redirect_uri`, `scope=read:user`, `state`, `code_challenge` e `code_challenge_method=S256`.
4. No regresso (`GET /v1/auth/github/retorno`), o servidor apaga sempre o cookie temporário. Se o utilizador recusou (`?error=access_denied`), redireciona para `/?auth=recusado` sem erro 500. Caso contrário, compara `state` com o valor do cookie usando `crypto.timingSafeEqual`; se faltar ou diferir, responde **`400`** sem criar sessão.
5. Apenas no servidor (modelo *Backend for Frontend*), o `code` é trocado pelo `access_token` via `POST https://github.com/login/oauth/access_token` enviando o `code_verifier`, e lê-se o perfil em `GET https://api.github.com/user`.
6. O `access_token` do GitHub é descartado após ler a identidade (`github:<id>` e nome) e nunca sai para o browser, IndexedDB, Cache Storage, `localStorage` ou JWT.
7. O servidor assina um JWT próprio (`HS256`, com `sub: "github:<id>"`, `fornecedor`, `nome` e `exp`) usando `SESSAO_SEGREDO` e entrega-o no cookie `reporta_sessao` (`HttpOnly; Secure; SameSite=Lax; Path=/`).

**Ataques evitados:**
- **`state`:** evita ataques **CSRF / *Login CSRF***, impedindo que um atacante force o browser da vítima a concluir um callback OAuth iniciado com a conta do atacante.
- **`code_verifier` + `code_challenge` (PKCE S256):** evita o ataque de **interceção de *authorization code*** — mesmo que um atacante intercetasse o `code` no redirecionamento, não conseguiria trocá-lo por um token sem possuir o `code_verifier` original guardado apenas no cookie `HttpOnly` do servidor.

### 8.3 Justificação da Regra de Identidade das Pendentes no Service Worker
Cada pendente guarda no IndexedDB o campo `cidadao` com a identidade ativa no momento em que foi criada (UUID anónimo se criada em modo anónimo; `github:<id>` se criada com sessão ativa, mesmo offline graças à última sessão guardada em `meta.sessao`).
- **Pendentes anónimas (UUID):** o Service Worker envia-as com `X-Cidadao: <uuid>` e **`credentials: 'omit'`**.
- **Pendentes da conta (`github:<id>`):** o Service Worker envia-as com **`credentials: 'same-origin'`** (cookie `reporta_sessao`), sem cabeçalho `X-Cidadao`.

**Justificação:** se o cidadão criou uma pendente offline como anónimo e, antes de sincronizar, iniciou sessão com GitHub, o browser passaria a anexar automaticamente o cookie `reporta_sessao` aos pedidos à mesma origem. Como o servidor dá prioridade ao cookie de sessão, essa pendente anónima seria silenciosamente atribuída à conta, violando a intenção original do utilizador e quebrando a consistência entre o `cidadao` local e o do servidor (inclusive na chave de idempotência `(cidadao, chave)`). Usar `credentials: 'omit'` nas pendentes anónimas isola exatamente cada identidade.

### 8.4 Capturas e Ensaio de Sessão Expirada
- **Network (redirecionamento para o fornecedor):** capturar `GET /v1/auth/github/inicio` → `302` com `Location` contendo `state`, `code_challenge` e `code_challenge_method=S256` → guardar em `servidor/evidencias/oauth-network-pkce.png`.
- **DevTools → Application → Cookies:** capturar `reporta_sessao` com `HttpOnly`, `Secure` e `SameSite=Lax` (e `document.cookie` na consola sem o cookie) → guardar em `servidor/evidencias/oauth-cookie.png`.
- **Cenário de sessão expirada com pendentes na fila:**
  1. Configurar temporariamente `SESSAO_DURACAO=15s` no `.env` e reiniciar o servidor.
  2. Entrar com GitHub na PWA, colocar o browser offline, criar uma comunicação (guardada com `github:<id>`), aguardar > 15 s para o JWT expirar e voltar a ficar online.
  3. O Service Worker recebe `401 SESSAO_INVALIDA`, pára a sincronização sem erro nem perda da pendente e envia `{ tipo: 'sessao-expirada' }`.
  4. A página apresenta o aviso com **«Entrar de novo»**; após nova entrada (`/?auth=ok`), `pedirSync(true)` é chamado automaticamente e a pendente chega ao servidor **uma única vez** → guardar captura em `servidor/evidencias/oauth-sessao-expirada.png`.
  5. Repor `SESSAO_DURACAO=7d` no `.env`.
- **Ensaio automatizado:** `node --env-file=.env testes/oauth.cjs` (todas as 7 verificações aprovadas).

---

## 9. Reflexão (Etapa 4.8)

### 9.1 Cruzamento com quatro semáforos e raio de 40 m
Com um raio fixo (por exemplo 40 m), dois problemas distintos no mesmo cruzamento (um semáforo avariado no sentido Norte e outro apagado no sentido Este) caem dentro do mesmo círculo e são fundidos numa única ocorrência. Sem pedir mais trabalho ao cidadão, seria possível recolher passivamente informação adicional já disponível no dispositivo e no contexto:
- **Rumo/orientação do dispositivo e da câmara (`DeviceOrientation` / azimute da bússola ou `coords.heading` do GPS):** indica para que quadrante/braço do cruzamento o cidadão estava voltado ao tirar a fotografia ou abrir o formulário.
- **Lado da via / projeção no grafo viário (map-matching sobre OpenStreetMap):** associar o ponto ao segmento de via e sentido de circulação mais próximo, separando semáforos de acessos distintos do cruzamento.
- **Diferença de precisão GPS e agrupamento assistido:** quando a precisão (`precisao`) é boa (ex.: ≤ 5 m), exigir um raio efetivo menor ou apresentar sempre as candidatas com fotografia e distância em vez de fundir silenciosamente, como já acontece no fluxo «É o mesmo problema?».

### 9.2 O contador `comunicacoes` mede a urgência? Distorções, mitigações e impacto do OAuth
Não diretamente: `comunicacoes` mede **visibilidade e volume de relatos**, não necessariamente gravidade ou urgência real.
- **Distorções principais:**
  - *Viés de tráfego e densidade populacional:* um pequeno buraco numa avenida central recebe dezenas de comunicações num dia, enquanto um semáforo perigoso ou poste caído numa rua secundária com poucos peões pode ter apenas 1 comunicação.
  - *Identificadores anónimos falsos (ataque Sybil):* em modo anónimo (`X-Cidadao`), basta limpar o IndexedDB ou enviar pedidos `curl` com UUIDs gerados aleatoriamente para inflacionar artificialmente o contador.
  - *Efeito de visibilidade:* ocorrências já visíveis no mapa tendem a receber mais reforços do que ocorrências fora da zona consultada.
- **Mitigações:** combinar `comunicacoes` com peso por categoria/risco (ex.: `semaforo` > `buraco`), antiguidade da ocorrência, existência de fotografia verificada, normalização pelo tráfego típico da zona e *rate limiting* por IP/conta.
- **O que muda com OAuth:** eleva substancialmente o custo de criar identidades falsas (já não basta gerar um UUID local ou abrir uma janela anónima), permite deduplicar reforços da mesma pessoa em vários dispositivos (cenário (j)) e permite atribuir maior confiança/peso a relatos de contas autenticadas sem retirar o direito à comunicação anónima.

### 9.3 Chaves de idempotência em memória vs MongoDB (`ChaveIdempotencia`) e índice TTL
- **Em memória (enunciado inicial):** se o servidor reiniciasse entre a primeira tentativa (que gravou a ocorrência mas cuja resposta se perdeu na rede) e a segunda tentativa do cliente, a tabela de chaves em memória perdia-se. O servidor tratava a repetição como um pedido novo; para um `POST /v1/ocorrencias`, acabaria por cair na deduplicação espacial (`ja-comunicada`, status `200` em vez de `201`), ou pior, se o utilizador tivesse recusado candidatas (`recusadas`), criaria mesmo uma **segunda ocorrência duplicada**.
- **Com a coleção `ChaveIdempotencia` e índice TTL (24 h) em MongoDB:** as chaves e respetivas respostas sobrevivem a reinícios do servidor, garantindo *replay* exato (`Idempotent-Replayed: true`) e deteção de conflito (`409`) durante 24 horas, enquanto o índice TTL remove automaticamente documentos antigos para evitar crescimento infinito da base de dados.
- **Se a segunda tentativa chegar depois de a chave expirar (> 24 h):** o documento já foi removido pelo TTL (ou pela verificação explícita de 86 400 000 ms no código). O servidor executa o pedido de novo: como a ocorrência já existe e contém o `cidadao` em `cidadaos`, a deduplicação por proximidade/identidade devolve `200 ja-comunicada` sem incrementar o contador (salvo se a ocorrência já tiver sido resolvida, caso em que um reforço direto devolve `410` e um novo `POST /v1/ocorrencias` abre nova ocorrência).

### 9.4 Dados pessoais recolhidos e medidas exigidas pelo RGPD
O Reporta recolhe dados potencialmente pessoais:
1. **Fotografias:** podem captar rostos de transeuntes, matrículas de veículos ou fachadas/interiores privados.
2. **Localização (GPS + timestamp):** associada a um identificador persistente (`X-Cidadao` ou `github:<id>`), pode revelar rotinas e morada do cidadão.
3. **Conta OAuth:** identificador externo (`github:<id>`) e nome de perfil.

**Medidas exigidas pelo RGPD:**
- **Minimização e privacidade por defeito:** pedir apenas o âmbito mínimo (`read:user`, sem email nem repositórios); não expor `cidadaos` nas respostas públicas; remover metadados EXIF das fotografias (a recompressão em `<canvas>` já elimina EXIF!).
- **Anonimização de imagens:** avisar o cidadão para evitar pessoas/matrículas (já presente na UI) e, em produção, aplicar desfocagem automática (*blur*) de rostos e matrículas antes de publicar.
- **Base legal e transparência:** política de privacidade clara indicando finalidade (gestão de ocorrências urbanas), responsável pelo tratamento e prazo de conservação.
- **Limitação da conservação:** apagar ou anonimizar a associação `cidadaos` e fotografias após um prazo definido depois de a ocorrência ser `resolvida` (tal como já existe TTL de 24 h nas chaves de idempotência).
- **Direitos dos titulares e segurança:** permitir apagamento/desvinculação da conta, transporte cifrado (HTTPS), cookies `HttpOnly; Secure; SameSite=Lax` e nunca armazenar tokens de terceiros no cliente.

---

## 10. Entrega (Secção 6)

### 10.1 Como arrancar o servidor do zero

#### Pré-requisitos
- **Node.js 20+** (testado em Node 24) com `npm`.
- **MongoDB** (uma das duas opções):
  - **Opção A — MongoDB Community local:** instalar o MongoDB Community Server e garantir que o serviço está em execução em `mongodb://127.0.0.1:27017`. A base `reporta` é criada automaticamente na primeira escrita.
  - **Opção B — MongoDB Atlas (alojado gratuito):** criar um cluster M0 em [mongodb.com/atlas](https://www.mongodb.com/atlas), criar um utilizador de base de dados, autorizar o IP local em *Network Access* e copiar a *connection string* (`mongodb+srv://<user>:<pass>@<cluster>/reporta`).

#### Passos de instalação e arranque
```bash
# 1. Clonar o repositório (ou a tag entrega-final)
git clone <URL_DO_REPOSITORIO> reporta-limpo
cd reporta-limpo/servidor

# 2. Criar o ficheiro .env a partir do modelo
cp .env.exemplo .env
# Editar .env e preencher:
#   MONGODB_URI (local ou Atlas)
#   ADMIN_TOKEN (segredo à escolha)
#   OAUTH_CLIENT_ID, OAUTH_CLIENT_SECRET, OAUTH_URL_RETORNO (da OAuth App GitHub)
#   SESSAO_SEGREDO (gerar com: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")

# 3. Instalar dependências (apenas express, mongoose e jsonwebtoken)
npm install

# 4. Arrancar o servidor
node --env-file=.env servidor.js
```

#### Verificação rápida (T1)
```bash
curl -i http://localhost:3000/v1/categorias
```
Deve responder `HTTP/1.1 200 OK` com `Cache-Control: public, max-age=86400` e as 5 categorias em JSON.

### 10.2 Vídeo de Demonstração (até 3 minutos)
[Ver o vídeo do Reporta](video/reporta-demo.mp4) · MP4 · 1 min 50 s · 1080p · legendas incorporadas

Gravámos a versão local com `interface-v3`, em perfis de teste do Chrome e do Firefox e numa instância isolada do MongoDB. O vídeo usa dados fictícios, uma imagem de teste e o modo offline do browser. Mostra a saída da consulta ao MongoDB em (b), extratos do IndexedDB em (d) e o painel Network do service worker em (f). Os tempos de cada cenário estão na secção 7.

No ensaio (f), limitámos o servidor de teste a um pedido por ligação HTTP (`maxRequestsPerSocket = 1`) para distinguir as duas tentativas no Network. Esta opção só foi usada no ambiente de gravação.

No primeiro ensaio de (b), a ocorrência só chegou ao reabrir a aplicação. Corrigimos `pedirSync()` para registar o Background Sync mesmo offline e reservar o envio imediato para quando há rede. Num ensaio separado de atualização de `interface-v2` para `interface-v3`, confirmámos que o novo `app.js` ficou ativo após recarregar e que a pendente conservou o identificador local e a chave.

### 10.3 Ensaio em Clone Limpo e Tag Final
- Clone limpo ensaiado em pasta separada (`reporta-entrega-teste`), criado `.env` a partir de `.env.exemplo`, executado `npm install` e `node --env-file=.env servidor.js`, verificado `T1` (`200 OK`), `testes/api.cjs` e `testes/oauth.cjs`.
- Confirmado que o repositório não contém `node_modules/`, `.env` nem segredos, e que `servidor/package.json` contém apenas `express`, `mongoose` e `jsonwebtoken`.
- Tag criada e enviada:
  ```bash
  git tag -a entrega-final -m "Entrega final Reporta — Sprint E2-04"
  git push origin entrega-final
  ```
