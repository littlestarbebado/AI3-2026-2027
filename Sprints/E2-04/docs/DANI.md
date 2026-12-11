# Dani — Sprint E2-04 (Contrato OpenAPI, Configuração e OAuth 2.0 com PKCE)

## Ficheiros desta pasta
- `reporta.openapi.yaml` — Contrato final (versão `1.0.0`) atualizado com as 4 novas operações (`/v1/auth/github/inicio`, `/v1/auth/github/retorno`, `/v1/sessao` GET e DELETE), esquemas de segurança (`SessaoCookie` em alternativa a `CidadaoHeader`) e remoção das respostas provisórias `501`.
- `servidor/package.json` — Acrescenta `jsonwebtoken` às dependências (mantendo apenas `express`, `mongoose` e `jsonwebtoken`).
- `servidor/.env.exemplo` — Variáveis de ambiente completas e sem valores reais (`OAUTH_CLIENT_ID`, `OAUTH_CLIENT_SECRET`, `OAUTH_URL_RETORNO`, `SESSAO_SEGREDO`, `SESSAO_DURACAO`, além de `PORT`, `MONGODB_URI`, `ADMIN_TOKEN`, `SIMULAR_PERDA_RESPOSTA`, `SIMULAR_503`).
- `servidor/auth.js` — Implementação do fluxo **Authorization Code com PKCE (S256)** usando apenas `node:crypto`, `fetch` nativo e `jsonwebtoken` (sem Passport nem `openid-client`).

## Como configurar a aplicação OAuth no GitHub
1. Aceder a **GitHub → Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Preencher:
   - **Application name:** `Reporta (ESTGV)`
   - **Homepage URL:** `http://localhost:3000`
   - **Authorization callback URL:** `http://localhost:3000/v1/auth/github/retorno`
3. Guardar o **Client ID** e gerar um **Client Secret**.
4. No ficheiro `servidor/.env` (nunca commitado no Git), preencher:
   ```env
   OAUTH_CLIENT_ID=<client_id>
   OAUTH_CLIENT_SECRET=<client_secret>
   OAUTH_URL_RETORNO=http://localhost:3000/v1/auth/github/retorno
   SESSAO_SEGREDO=<segredo-aleatorio-32-bytes>
   ```
   *(Gerar segredo com: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)*

## Como integrar no repositório
Copiar os ficheiros desta pasta para a raiz do repositório `Reporta/`, correr `npm install` dentro de `servidor/`, validar `reporta.openapi.yaml` no Swagger Editor (https://editor.swagger.io/) sem erros, e fazer commit na tua branch.

## Pontos para a discussão oral (CA5)
- Porque é que o modelo é **Backend for Frontend (BFF)**: o `access_token` do GitHub é trocado e usado apenas no servidor para ler `GET https://api.github.com/user` e nunca sai para o browser nem para o JWT.
- O que previne o `state` (ataques CSRF / *login CSRF* no callback) e o `code_verifier`/`code_challenge` (interceção do *authorization code* no redirecionamento).
- Porque é que o cookie de sessão usa `HttpOnly; Secure; SameSite=Lax` (invisível a `document.cookie`, protegido contra XSS e CSRF em pedidos cross-site).
