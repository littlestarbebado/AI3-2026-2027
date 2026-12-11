# Bia — Sprint E2-04 (Identidade por Conta no Servidor e Testes T1–T7 / OAuth)

## Ficheiros desta pasta
- `servidor/servidor.js` — Integra `montarAuth(app)` e atualiza o middleware `protegido` para identificar o cidadão pela ordem obrigatória:
  1. Cookie de sessão válido → `req.cidadao = "github:<id>"` (conta);
  2. Cookie de sessão inválido ou expirado → `401 SESSAO_INVALIDA` (nunca faz fallback para `X-Cidadao`);
  3. Sem cookie de sessão → cabeçalho `X-Cidadao` (UUID anónimo).
- `servidor/testes/oauth.cjs` — Bateria de testes automatizados para a etapa 4.6 (PKCE, `state` alterado -> 400, `access_denied`, `GET/DELETE /v1/sessao`, contagem única por conta em dois dispositivos, pull por conta e 401 em sessão expirada).

## Como executar os testes
Com o servidor a correr (depois de juntar os ficheiros do `dani` e da `bia`):
```bash
# Testes T1–T7 + concorrência + validações (contra base de testes)
node --env-file=.env testes/api.cjs

# Testes OAuth 2.0 + PKCE + Sessão + Conta
node --env-file=.env testes/oauth.cjs
```
*(Se o servidor estiver na porta 3000, definir `REPORTA_TEST_URL=http://localhost:3000` antes de correr `api.cjs`.)*

## Pontos para a discussão oral (CA2, CA3, CA5)
- Porque é que uma sessão expirada devolve `401` em vez de recair silenciosamente para `X-Cidadao`: se recaísse, um pedido que o utilizador pensava estar associado à conta seria gravado anonimamente, quebrando a contagem por conta e escondendo a expiração da sessão.
- Como a mesma estrutura de MongoDB (`Ocorrencia.cidadaos` e `ChaveIdempotencia.cidadao`) suporta simultaneamente UUIDs anónimos e identidades `github:<id>` sem colisão de formatos.
- Como `serializar()` + atualização atómica (`$addToSet` + `$inc` com filtro `cidadaos: { $ne: cidadao }`) garantem contagem exata mesmo em pedidos concorrentes da mesma conta.
