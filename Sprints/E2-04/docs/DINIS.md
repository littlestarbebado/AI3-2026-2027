# Dinis — Sprint E2-04 (Cliente PWA, Service Worker, IndexedDB, UI de Sessão e Acessibilidade)

## Ficheiros desta pasta
- `servidor/public/bd.js` — Acrescenta `lerTodasPendentes()` e `registarParticipacoes()` e permite `lerVista()` com lista de identidades (`[cidadaoAnonimo, conta]`), preservando 100% da compatibilidade com `testes/indexeddb.cjs`.
- `servidor/public/sincronizacao.js` — Implementa o envio de pendentes respeitando a identidade com que cada uma foi criada:
  - **Pendentes anónimas (UUID):** enviadas com `X-Cidadao` e `credentials: 'omit'` (não enviam o cookie de sessão mesmo que o utilizador tenha entretanto entrado).
  - **Pendentes da conta (`github:<id>`):** enviadas com `credentials: 'same-origin'` (cookie HttpOnly), sem `X-Cidadao`.
  - **Pull separado:** faz pull para `cursor:<uuid>` e também para `cursor:<conta>`.
  - **Sessão expirada (`401`):** pára a sincronização sem erro nem perda de pendentes e devolve `{ tipo: 'sessao-expirada' }`.
- `servidor/public/sw.js` — Atualiza a cache estática para `interface-v2`, mantém `/v1/` (incluindo `/v1/auth/*` e `/v1/sessao`) estritamente *network-only*, e propaga `{ tipo: 'sessao-expirada' }` para as páginas abertas.
- `servidor/public/index.html`, `estilos.css`, `app.js` — Interface de sessão («Entrar com GitHub», nome autenticado, «Sair» sem apagar pendentes/histórico, aviso «Entrar de novo» com `pedirSync(true)` após reautenticação), pedido de `navigator.storage.persist()` no arranque, última sessão guardada em `meta` para criação de pendentes offline com a conta, e revisão de acessibilidade/telemóvel (contraste AA, estados com símbolos textuais + bordas distintas, foco visível, alvos táteis ≥ 44px).

## Verificações recomendadas após integração
1. Correr `node testes/indexeddb.cjs` e `node testes/sw-respostas.cjs` (confirmar que todos passam).
2. Abrir `http://localhost:3000` no **Chrome** e no **Firefox** e anotar o resultado de `navigator.storage.persist()` (mostrado no ecrã e em `meta.persistencia-pedida`) para a Mónica registar em `registo.md`.
3. Correr a auditoria **Lighthouse → Accessibility** no Chrome DevTools (modo Mobile) e confirmar pontuação sem problemas pendentes.
4. Confirmar em DevTools → Application que nenhum token do GitHub aparece em IndexedDB, Cache Storage, `localStorage` ou `document.cookie`.

## Pontos para a discussão oral (CA1, CA4, CA5)
- **Regra das pendentes anónimas com `credentials: 'omit'`:** evita que pendentes criadas anonimamente antes do login sejam silenciosamente enviadas com o cookie de sessão, garantindo fidelidade à identidade original e evitando colisões de idempotência ou atribuição indevida de comunicações antigas à conta.
- **Persistência (`navigator.storage.persist()`):** por que razão o Chrome e o Firefox respondem de forma diferente (heurística de instalação/engajamento no Chrome vs pedido explícito/permissão no Firefox) e por que razão o armazenamento local continua a poder ser limpo pelo utilizador.
- **Recuperação de sessão expirada:** sem perder pendentes e sem duplicar pedidos graças às chaves `Idempotency-Key` preservadas em IndexedDB.
