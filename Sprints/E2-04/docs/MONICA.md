# Mónica — Sprint E2-04 (Consolidação, Registo Final, Vídeo e Entrega)

## Ficheiros desta pasta
- `registo.md` — Registo completo e consolidado para a entrega final, incluindo: diagnóstico inicial, justificação dos raios, tabela 4.1 atualizada, respostas «Antes de avançar» (4.1 e 4.2 com MongoDB), resultados `navigator.storage.persist()` (Chrome e Firefox), resultados T1–T7, cenários (a)–(j), tabela de gatilhos, documentação e explicação da etapa 4.6 (OAuth 2.0 + PKCE), respostas completas à reflexão 4.8 e instruções de arranque/entrega da secção 6.

## Checklist antes de criar a tag `entrega-final`
1. **Juntar as 4 pastas** (`dani`, `bia`, `dinis`, `monica`) no repositório principal `Reporta/` (zero conflitos de ficheiros entre as 4 pastas!).
2. **Instalar dependências:** dentro de `servidor/`, correr `npm install` e confirmar que `package.json` só tem `express`, `mongoose` e `jsonwebtoken`.
3. **Validar contrato:** colar `reporta.openapi.yaml` em [editor.swagger.io](https://editor.swagger.io/) e confirmar **0 erros**.
4. **Atualizar capturas finais** em `servidor/evidencias/` (substituindo as que mudaram e acrescentando as da 4.6):
   - `oauth-network-pkce.png` — Network com `GET /v1/auth/github/inicio` → `302` (`state`, `code_challenge`, `code_challenge_method=S256`).
   - `oauth-cookie.png` — DevTools → Application → Cookies mostrando `reporta_sessao` (`HttpOnly`, `Secure`, `SameSite=Lax`) e `document.cookie` vazio na consola.
   - `oauth-cenario-j.png` — Mesma conta GitHub no Chrome e no Firefox a reforçar a mesma ocorrência, contador sobe uma só vez.
   - `oauth-sessao-expirada.png` — Ensaio com `SESSAO_DURACAO=15s`, aviso «Entrar de novo» e envio único após reautenticação.
   - Lighthouse Accessibility Mobile (confirmar sem erros de contraste/rótulos/foco).
5. **Confirmar `navigator.storage.persist()`** no Chrome e no Firefox e ajustar a tabela da secção 5 do `registo.md` se necessário.
6. **Gravar o vídeo (≤ 3 min)** com o guião abaixo e preencher o link na secção 10.2 do `registo.md`.
7. **Ensaiar em clone limpo** e criar a tag `entrega-final`:
   ```bash
   git clone <URL_DO_REPOSITORIO> reporta-clone-limpo
   cd reporta-clone-limpo/servidor
   cp .env.exemplo .env
   # preencher .env
   npm install
   node --env-file=.env servidor.js
   # noutro terminal:
   curl -i http://localhost:3000/v1/categorias
   ```
   Estando tudo validado:
   ```bash
   git add .
   git commit -m "Sprint E2-04: OAuth 2.0 PKCE, consolidação, reflexão e entrega final"
   git push origin main
   git tag -a entrega-final -m "Entrega final Reporta — Sprint E2-04"
   git push origin entrega-final
   ```

## Guião do Vídeo de 3 Minutos (Cenários (b), (d) e (f))
- **0:00 – 0:55 · Cenário (b) Offline com fotografia:**
  - Mostrar a app em `http://localhost:3000`, ativar *Offline* nas DevTools (Network).
  - Preencher o formulário, anexar uma fotografia (mostrar compressão ≤ 300 KB), guardar.
  - Mostrar `⏳ Por enviar` na lista, recarregar a página ainda offline e mostrar que a pendente e o Blob continuam em IndexedDB.
- **0:55 – 1:55 · Cenário (d) Deteção de duplicados:**
  - Voltar a ficar online (mostrar a pendente anterior a sincronizar para `✓ Criada`).
  - Submeter nova comunicação na mesma categoria e coordenadas próximas → mostrar o painel «É o mesmo problema?».
  - Clicar em «É esta» (reforço) ou «É outra» (`recusadas`) e mostrar o resultado atualizado na lista.
- **1:55 – 2:55 · Cenário (f) Falha `503` e *backoff* exponencial:**
  - Arrancar o servidor com `SIMULAR_503=2` (no Firefox para evidenciar o Plano B).
  - Submeter uma comunicação, mostrar na consola/Network os dois `503 Service Unavailable` com `Retry-After: 2`, a mensagem de espera automática em `#estado-sync` e a confirmação automática (`201 Created`) na 3.ª tentativa sem perda de dados.

## Guia Rápido para Discussão Oral (CA1 a CA5)
- **CA1 (Offline e IndexedDB):** por que razão o Service Worker cacheia só a interface (`interface-v2`) e nunca `/v1/`; o que garante e não garante `navigator.storage.persist()`; como o IndexedDB guarda pendentes + Blob JPEG.
- **CA2 (Deduplicação e Concorrência):** raios por categoria; `procurarSemelhantes()` pura; `serializar()` + `updateOne` atómico no MongoDB + índice único em `versao`.
- **CA3 (Idempotência e Falhas):** `Idempotency-Key` fixa na pendente; coleção `ChaveIdempotencia` com TTL de 24 h; diferença entre `409` (conflito), `503` (temporário com *backoff*) e `400/404/410` (permanente retido).
- **CA4 (Pull, Estados e Acessibilidade):** cursor monotónico por identidade (`cursor:<uuid>` e `cursor:<conta>`); estados distinguíveis sem depender só da cor; usabilidade móvel.
- **CA5 (OAuth 2.0 com PKCE):** modelo BFF (token do GitHub nunca chega ao browser); `state` (anti-CSRF) vs `code_verifier`/`code_challenge` S256 (anti-interceção de `code`); cookie `HttpOnly; Secure; SameSite=Lax`; pendentes anónimas enviadas com `credentials: 'omit'` + `X-Cidadao`; comportamento em `401` (`sessao-expirada` sem perder pendentes).
