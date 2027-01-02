# Dividimos

<p><picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/banner-dark.webp">
  <img src=".github/readme/banner-light.webp" width="1280" alt="Dividimos: quem divide, multiplica. Ao lado, três telas do app: os itens de uma sala, o saldo na home e o QR Code do Pix.">
</picture></p>

App para dividir contas. Você tira foto da nota, cada um marca o que consumiu e o app gera o Pix de quem está devendo.

[![CI](https://github.com/tprei/dividimos/actions/workflows/ci.yml/badge.svg)](https://github.com/tprei/dividimos/actions/workflows/ci.yml)

https://www.dividimos.ai

<table align="left">
<tr><th>Leitura da nota</th></tr>
<tr><td><picture><source media="(prefers-color-scheme: dark)" srcset=".github/readme/telas/nota-dark.webp"><img src=".github/readme/telas/nota-light.webp" width="380" alt="Nota lida pelo app: picanha R$ 89,90, fritas R$ 32,00, 6 chopps R$ 77,40, 2 caipirinhas R$ 36,00 e guaraná R$ 7,50. Com 10% de serviço, o total é R$ 267,08."></picture></td></tr>
</table>
<table align="left">
<tr><th>Cada um marca o que consumiu</th></tr>
<tr><td><picture><source media="(prefers-color-scheme: dark)" srcset=".github/readme/telas/sala-dark.webp"><img src=".github/readme/telas/sala-light.webp" width="380" alt="Sala do Boteco da Barra. Bruno e Carla marcaram a picanha de R$ 89,90, Ana marcou as fritas de R$ 32,00 e cada um marcou um dos 6 chopps de R$ 12,90."></picture></td></tr>
</table>
<table align="left">
<tr><th>Saldos do grupo</th></tr>
<tr><td><picture><source media="(prefers-color-scheme: dark)" srcset=".github/readme/telas/grupo-saldos-dark.webp"><img src=".github/readme/telas/grupo-saldos-light.webp" width="380" alt="Saldos de um grupo de 4 pessoas. Ana deve R$ 172,80 para Bruno, Diego deve R$ 391,20 e Carla deve R$ 304,80. Bruno recebe R$ 868,80."></picture></td></tr>
</table>
<table align="left">
<tr><th>Pagamento por Pix</th></tr>
<tr><td><picture><source media="(prefers-color-scheme: dark)" srcset=".github/readme/telas/pix-dark.webp"><img src=".github/readme/telas/pix-light.webp" width="380" alt="Tela Pagar Bruno Lima, com o QR Code de R$ 172,80 e o botão Copiar Pix de R$ 172,80."></picture></td></tr>
</table>
<br clear="all">

## Features

- Leitura da nota por foto, com itens, preços, taxas e descontos
- Menu de compartilhar do celular: um print do pedido vira uma conta e um comprovante de Pix vira um pagamento (no iPhone, só no app nativo)
- Registro de contas por voz ou texto, por exemplo "Uber com João, 25 reais"
- Salas de até 50 pessoas, onde cada um entra pelo link e marca o que consumiu (não precisa ter conta no app)
- Divisão de um mesmo item entre várias pessoas, sem perder centavos no arredondamento
- QR Code e Pix copia e cola. O app não tem integração com o banco, então depois de pagar você precisa marcar como pago
- Cobrança avulsa por Pix, sem precisar criar um grupo
- Edição, exclusão e restauração de contas, e também dá para desfazer pagamentos
- Grupos com chat e convite por link ou `@handle`. Quem entra logado em uma sala do grupo vira membro quando a conta é registrada

## Como funciona

O Dividimos é local-first. Valores, títulos e mensagens são criptografados no celular (E2EE) e o servidor guarda apenas o ciphertext. Por isso não existe saldo no banco de dados: cada celular baixa o ledger do grupo e calcula os saldos localmente.

Por exemplo, quando a Ana registra uma conta em um grupo com o Bruno:

<p><picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/caminho-dark.svg">
  <img src=".github/readme/caminho-light.svg" width="640" alt="A conta fica criptografada no servidor e cada celular calcula os saldos. O celular da Ana criptografa e assina a conta, faz o optimistic update e envia para o Supabase. O Supabase valida se a Ana é do grupo e avisa o celular do Bruno via broadcast, que busca o que falta, recebe a conta criptografada, valida a assinatura, descriptografa e recalcula os saldos.">
</picture></p>

| Passo | O que acontece | Arquivo |
|---|---|---|
| 1 | Criptografa e assina a conta | `src/ledger/infrastructure/fact-envelope.ts` |
| 2 | Optimistic update na UI | `src/ledger/application/append-fact.ts` |
| 3 | Chama a RPC `append_expense_version` | `src/expenses/application/append-expense.ts` |
| 4 | A RPC valida se a Ana é do grupo | `supabase/migrations/20261231000014_baseline_ledger.sql` |
| 5 | Broadcast no canal do grupo | `src/account/application/live-updates.ts` |
| 6 e 7 | Busca os facts novos com `get_ledger_since` | `src/ledger/application/load-ledger.ts` |
| 8 | Valida a assinatura e descriptografa | `src/ledger/infrastructure/fact-envelope.ts` |
| 9 | Faz o fold dos facts e recalcula os saldos | `src/ledger/domain/fold.ts`, `src/ledger/domain/group-balances.ts` |

Observações:

- As telas só leem do store (`src/store/app-store.ts`) e nunca chamam o Supabase diretamente. Caso a RPC retorne erro, o optimistic update é desfeito.
- O payload do broadcast tem apenas o id do grupo, a versão do ledger e o id do evento.
- Edição, exclusão e pagamentos seguem o mesmo fluxo.

### Saldos

O saldo de cada pessoa é o que ela pagou menos a parte dela. Para definir quem paga quem, o app pega a pessoa que mais deve e a que mais tem a receber, gera um pagamento entre elas e repete até zerar todos os saldos. Com isso, um grupo de 4 pessoas é resolvido com no máximo 3 Pix. O código está em `src/ledger/domain/transfers.ts`.

### Convidados

Um convidado é alguém que está nas contas mas ainda não tem cadastro. Ele é do grupo, e não de uma conta: qualquer conta do grupo pode incluir o mesmo convidado, e o que ele deve se soma. Quem estava na última conta já vem na próxima, e os outros convidados do grupo ficam a um toque. Em uma sala, quem entrou sem conta é sempre um convidado novo, mesmo que o grupo já tenha alguém com esse nome, a não ser que quem fecha a conta escolha um convidado do grupo. Se esse convidado criar a conta dele antes do registro, o app pergunta de novo só sobre ele. Uma segunda Ana é gravada como "Ana 2" na conta, então todo aparelho mostra o mesmo nome. Pelo celular que estava na sala só dá para assumir um convidado que nasceu naquela sala, porque assumir leva todas as contas dele e não tem volta: quem foi ligado a um convidado de antes assume pelo link que recebe. Se a pessoa já estiver em outras contas do grupo, a página diz em quantas, e confirma só as que mostrou. Quando a pessoa assume o convidado pelo link, ela passa a contar em todas essas contas como se tivesse cadastro desde o início, inclusive para editar, apagar e receber.

O link do convidado é um só, e vale pra todas as contas dele no grupo, inclusive as que forem criadas depois. Ele dura 30 dias, contados da última vez que o convite foi aberto no celular que gerou o link, e para de funcionar antes disso se alguém desativar, gerar outro ou sair do grupo. O servidor não lê valores, então eles vão cifrados no link. Quem abre vê quanto falta acertar se nada mudou desde que o convite foi aberto pela última vez. Se mudou, a página diz em quantas contas a pessoa está e deixa os valores pro grupo. Confirmar vale só pras contas que a página mostrou: se alguma mudou nesse meio-tempo, ela mostra de novo antes.

A única diferença é que ninguém consegue pagar um convidado. Por isso o app recusa a mudança que deixaria um convidado com dinheiro a receber. Quem muda a conta devolve a diferença inteira por fora, em uma confirmação só. O que essa pessoa tinha recebido do convidado é corrigido no próprio pagamento, e o que outra pessoa recebeu vira uma devolução: uma conta comum, "Devolução pra João", paga por quem devolveu e com o valor todo como parte do convidado, que não entra no total gasto do grupo. Quem ficou com o dinheiro pode passar a dever pra quem devolveu, e nesse caso o app diz quem é e quanto antes de confirmar. A mudança, as correções e a devolução são gravadas juntas, em uma operação só. As regras estão em `src/ledger/domain/new-fact-rules.ts`. Elas só valem pra mudança nova: o que já foi assinado continua contando como sempre contou.

### Criptografia

Cada usuário tem uma account key, que fica no celular e é usada para abrir a group key de cada grupo. Quando alguém sai do grupo a group key é rotacionada, então essa pessoa não consegue ler nada que for criado depois.

Nem tudo é criptografado:

| | Dados |
|---|---|
| Criptografado | Valor, título e itens das contas, valor dos pagamentos, de qual conta saiu cada pagamento, mensagens, nome e foto do grupo, chave Pix, nome e preço dos itens das salas |
| Visível para o servidor | Nome, `@handle`, e-mail e foto de perfil, quem participa de cada grupo, conta e pagamento (e quando), se um pagamento saiu de uma conta (não qual), quantidades dos itens das salas e quanto cada um marcou, texto das mensagens denunciadas |
| Enviado para o Gemini | Foto da nota, áudio, texto digitado, nome e quantidade dos itens da nota, nome e `@handle` dos membros do grupo |

Todas as tabelas têm RLS habilitado e nenhuma policy, ou seja, o client só acessa o banco via RPC.

## Estrutura

Stack: Next.js 16, React 19, TypeScript, Tailwind CSS 4, Zustand 5, Supabase (Postgres, Auth e Realtime), Gemini 2.5 Flash-Lite e Capacitor 8 para Android e iOS.

O código é separado por domínio, com uma pasta para cada um dentro de `src/`. A ordem abaixo é importante, pois uma pasta só pode importar das que vêm antes dela (o lint falha caso contrário):

```
shared/kernel     centavos, quantidade, taxa, Result, validação de dados externos
shared/backend    rpc(), sessão, rate limit, clients do Supabase
shared/device     câmera, haptics, clipboard, share, viewport
shared/ui         design system, com exemplos em /design
people            perfis, @handle, avatares, contatos
keys              account key, group key, backup, device approval
ledger            facts assinados, fold, saldos, transferências
notifications     push subscriptions e envio de notificações
groups            membros, convites, convidados
expenses          draft, divisão, leitura por IA, criação e edição de contas
settlements       pagamentos, cobranças, chave Pix
rooms             salas
conversations     chat e denúncias
account           login, startup, live updates, configurações
shell             layout do app, home, atividade, busca
marketing         landing page
app               rotas do Next.js e API routes
```

Cada uma dessas pastas é dividida em:

```
domain            regras de negócio e tipos, somente funções puras
infrastructure    RPCs, criptografia, storage local
application       um arquivo por ação do usuário e o slice do store
ui                componentes e hooks
server            código que só roda no servidor
```

A pasta `store/` não segue essa ordem. Ela junta os slices (`*-slice.ts`) de todos os domínios e pode ser importada por qualquer um deles. Caso um domínio precise chamar outro que vem depois dele, utilize uma connection em `src/account/application/connect-contexts.ts`.

As migrations ficam em `supabase/migrations/`, os testes E2E em `e2e/` e os projetos nativos em `android/` e `ios/`.

### Onde fica cada coisa

Os caminhos são relativos a `src/`.

| O que | Onde |
|---|---|
| Divisão do valor de uma conta | `expenses/domain/division.ts` |
| Total com taxa de serviço, couvert e desconto | `expenses/domain/expense-total.ts` |
| Bicho e cor de cada convidado | `people/domain/guest-look.ts` |
| Permissão para editar, excluir ou restaurar uma conta | `expenses/domain/expense-policy.ts` |
| Salvar uma conta | `expenses/application/save-expense.ts` |
| Wizard de nova conta | `shell/ui/bill-wizard/` e `expenses/ui/wizard/` |
| Prompts e parsing do Gemini | `expenses/server/` |
| Taxas e descontos lidos da nota | `expenses/domain/receipt-charges.ts` |
| Diferença entre a nota e os itens lidos | `expenses/domain/receipt-review.ts` |
| Imagem compartilhada por outro app | `shell/ui/shared-image/` e `shared/device/shared-image.ts` |
| Convidados do grupo em uma conta nova | `expenses/domain/group-guest.ts` |
| Devolução a um convidado que pagou a mais | `settlements/domain/guest-refund.ts` |
| Quem paga quem | `ledger/domain/transfers.ts` |
| Validação dos facts | `ledger/domain/fact-rules.ts` |
| Permissões do grupo | `groups/domain/group-policy.ts` |
| Geração do Pix | `settlements/domain/pix-code.ts` |
| Permissões da sala | `rooms/domain/room-policy.ts` |
| Toque em um item da sala | `rooms/domain/pick-line.ts` |
| Salvar o que foi marcado na sala | `rooms/application/save-item-edits.ts` |
| Quanto cada um paga na sala | `rooms/domain/room-division.ts` |
| Quem da sala já é convidado do grupo | `rooms/domain/room-guests.ts` |
| Texto das notificações | `notifications/domain/notification-copy.ts` |
| Mensagens de erro | `shared/kernel/request-error.ts` |
| Startup do app | `account/application/start-up.ts` |
| Eventos do Realtime | `account/application/live-updates.ts` |
| Auth, rate limit e body das API routes | `shared/backend/api-route.ts` |

### Glossário

| Termo | Significado |
|---|---|
| `expense` | Conta. Pode ser `single_amount` ou `itemized` |
| `ExpenseDraft` | Conta que ainda está sendo editada |
| `DivisionMethod` | Como a conta é dividida: `equal`, `percentage` ou `fixed` |
| `room` | Sala onde cada um marca o que consumiu |
| `ClaimMode` | Como um item da sala é marcado: `per_unit` ou `shared` |
| `settlement` | Pagamento. Quando é desfeito vira um `void` |
| `fact` | Registro do ledger, como uma conta ou um pagamento |
| `fold` | Função que aplica os facts em ordem e gera o estado do grupo |
| `balance` | Saldo. Positivo tem a receber, negativo está devendo |
| `epoch` | Versão da group key |
| `Person` | Usuário com conta no app |
| `Participant` | Quem faz parte de uma conta, com ou sem cadastro |
| `Session` | Usuário logado, com `isCurrent()` e `assertCurrent()` |
| `RequestError` | Erro do servidor ou de rede |
| `load…` | Prefixo das funções que buscam dados do servidor |

## Rodando o projeto

Você vai precisar do Node.js 22 e do Docker. Depois de clonar o repositório, rode:

```bash
./scripts/dev-setup.sh
npm run dev
```

O script instala as dependências, sobe o Supabase local e cria o `.env.local`. O app fica disponível em http://localhost:3000.

Caso não queira usar Docker, defina `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` antes de rodar o script para utilizar um projeto remoto. Sem essas variáveis só as páginas públicas funcionam.

Observações:

- Com Docker, o script sobrescreve o `.env.local` toda vez que é executado e mantém apenas o `SERVER_SECRET_KEYS`. Se você adicionou outras variáveis, salve antes.
- Para testar a leitura de nota, voz e texto, adicione uma `GEMINI_API_KEY`. Sem ela essas rotas retornam 503.
- Para logar sem o Google, defina `DEV_LOGIN_SECRET` e use o `POST /api/dev/login`, que só responde com `NODE_ENV` em `development` ou `test`. Tem um exemplo no [CONTRIBUTING.md](CONTRIBUTING.md#dev-login).
- A flag `--reset-server-secret-keys` gera um novo `SERVER_SECRET_KEYS`. Cuidado, pois as push subscriptions e credenciais da Apple que já estão no banco não poderão mais ser lidas.

Outros comandos úteis:

```bash
npm run lint
npx tsc --noEmit
npm run build
npx supabase db reset --local   # apaga o banco local e roda todas as migrations
npm run db:assert-ref           # verifica se o projeto linkado é o de produção
npm run cap:sync                # sincroniza os projetos Android e iOS
```

## Testes e CI

```bash
npm test                    # unitários
npm run test:integration    # integração, precisa do Supabase local rodando
npm run test:synthetic      # E2E com Playwright, também precisa do Supabase local
npm run test:design         # verifica o layout dos exemplos de /design
```

Mais detalhes no [TESTING.md](TESTING.md). Os workflows da CI são:

| Workflow | Quando roda | O que faz |
|---|---|---|
| `ci.yml` | PR e `main` | Typecheck, lint, testes unitários e build |
| `integration.yml` | PR e `main` | Testes de integração |
| `synthetic.yml` | PR e `main` | E2E em desktop, iPhone e Android |
| `design.yml` | PR e `main` | Layout dos exemplos de `/design` |
| `webkit-crypto.yml` | PR e `main` | Testes de criptografia no WebKit |
| `migrations.yml` | PR com SQL | Safety check das migrations e replay em um banco novo |
| `migration-history.yml` | PR e `main` | Impede alterações em migrations já aplicadas |
| `formal.yml` | Semanal e PR em `formal/` | Model checking do protocolo de escrita em TLA+ (`formal/write-protocol/`) |
| `android.yml` | PR e `main` | Build de debug no PR e release assinada na `main` |
| `ios.yml` | PR e manual | Build no PR e release para o TestFlight quando rodado manualmente |
| `soak.yml` | Diário | Property tests do ledger com muito mais execuções |
| `ambient.yml` | A cada 6 horas | Testes sintéticos em produção |
| `explorer.yml` | Semanal | Um LLM usa o app em ambiente local e abre uma issue com os problemas |
| `retarget-stack.yml` | Merge de PR | Atualiza a base dos PRs em stack |

## Configuração de produção

Variáveis necessárias para configurar a produção do zero. Os valores ficam apenas na Vercel, no GitHub e no dashboard do Supabase.

| Onde | Variáveis |
|---|---|
| Vercel | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SERVER_SECRET_KEYS`, `APPLE_TEAM_ID`, `APPLE_SIGN_IN_KEY_ID`, `APPLE_SIGN_IN_PRIVATE_KEY`, `APPLE_APP_ID_PREFIX`, `FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_EMAIL`, `FCM_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `GEMINI_API_KEY`, `ALERT_TELEGRAM_BOT_TOKEN`, `ALERT_TELEGRAM_CHAT_ID`, `NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID` |
| Secrets do GitHub Actions | `GOOGLE_SERVICES_JSON`, `ANDROID_KEYSTORE_BASE64`, `KEYSTORE_STORE_PASSWORD`, `KEYSTORE_KEY_ALIAS`, `KEYSTORE_KEY_PASSWORD`, `DEV_LOGIN_SECRET` (usado apenas no `synthetic.yml`) |
| Environments `ambient` e `explorer` | Secrets listados no [TESTING.md](TESTING.md#environment-variables) |
| Environment `ios-release` | `IOS_TEAM_ID`, `APPLE_APP_ID_PREFIX`, `IOS_GOOGLE_URL_SCHEME` e os secrets de assinatura listados no [CONTRIBUTING.md](CONTRIBUTING.md#ios-release) |

- Nunca defina `DEV_LOGIN_SECRET` em produção.
- `APPLE_TEAM_ID`, `APPLE_SIGN_IN_KEY_ID` e `APPLE_SIGN_IN_PRIVATE_KEY` são apenas do servidor, nunca use o prefixo `NEXT_PUBLIC_`.
- `APPLE_APP_ID_PREFIX` é usado em `/.well-known/apple-app-site-association`. Sem ele, os universal links do iOS param de abrir o app.
- `FINANCIAL_MAINTENANCE=true` ativa o modo de manutenção. Usuários logados em rotas não públicas e quem abrir uma sala são redirecionados para `/manutencao`. Com qualquer outro valor o app funciona normalmente.
- As rotas de API rodam na Vercel em São Paulo (`gru1`, definido em `vercel.json`), perto do banco.
- O projeto do Supabase fica em `sa-east-1` e usa os providers Google e Apple. O passo a passo para configurar Supabase Auth, Google OAuth, Apple e Firebase está no [CONTRIBUTING.md](CONTRIBUTING.md#production-configuration).
- Rotação do keyset, migrations em produção, denúncias e releases mobile também estão no [CONTRIBUTING.md](CONTRIBUTING.md).
- Os environments `ambient` e `explorer` só aceitam a branch `main`. Secrets com acesso à produção precisam ficar em um environment assim, pois um secret do repositório pode ser lido por um workflow de qualquer branch.

## Licença

Privado. Todos os direitos reservados. O código está visível no GitHub, mas nenhuma permissão de uso, cópia, modificação ou distribuição é concedida. Os ícones em `public/item-icons/` são de terceiros, sob MIT. Os de `public/images/banks/` são marcas dos respectivos bancos, que não têm vínculo com o Dividimos.
