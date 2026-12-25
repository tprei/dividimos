# Dividimos

![Dividimos: quem divide, multiplica](.github/banner.svg)

Lê a nota, cada um marca o que comeu, e a galera paga no Pix pelo app do banco.

[Web](https://www.dividimos.ai) · [Android (em desenvolvimento)](https://play.google.com/store/apps/details?id=ai.dividimos.app)

[![CI](https://github.com/tprei/dividimos/actions/workflows/ci.yml/badge.svg)](https://github.com/tprei/dividimos/actions/workflows/ci.yml) [![Android Build](https://github.com/tprei/dividimos/actions/workflows/android.yml/badge.svg)](https://github.com/tprei/dividimos/actions/workflows/android.yml) [![Vercel](https://vercelbadge.vercel.app/api/tprei/dividimos)](https://vercel.com/tprei/dividimos)

O Splitwise virou pago. E mesmo quando era grátis, nunca entendeu o Brasil: não gera Pix, não lê cupom fiscal, não sabe o que é couvert, e cobra em dólar. A gente queria algo que funcionasse do jeito que a galera racha conta aqui: tira foto do cupom, cada um marca o que consumiu, o app gera o QR Code Pix e pronto.

Dividimos é feito por quem racha conta pra quem racha conta. Sem assinatura, sem paywall, sem monetização em cima do seu Pix.

## Como funciona

1. Entre com Google ou Apple.
2. Crie um grupo e convide quem divide a conta pelo `@handle`.
3. Registre a conta por foto, voz, texto ou sala de itens.
4. Veja o saldo de cada pessoa e pague pelo Pix.

## Funcionalidades

- **Foto do cupom.** Escaneie a nota. A revisão oferece **Dividir manualmente** ou **Criar sala de divisão**.
- **Por voz.** Diga "Uber com João, 25 reais" e receba um rascunho editável.
- **Por texto no chat.** O modo IA entende "pizza 80 com João" e monta a conta.
- **Sala de itens.** Quem tem o link entra pelo próprio celular e marca o que consumiu. Cabem até 50 pessoas.
- **Frações de item.** Metade, um terço ou quantidades exatas dividem sem arredondar.
- **Taxa de serviço.** A taxa de serviço segue o consumo. Couvert e taxas fixas são divididos igualmente.
- **Pix.** Cada transferência abre um QR Code com o valor certo, montado no aparelho de quem paga.
- **Cobrança Pix avulsa.** Cobre sem grupo: digite o valor, compartilhe o QR e marque o pagamento como recebido.
- **Grupos com aceite.** Só quem aceita lê saldos, contas e chat do grupo.
- **Convidados sem conta.** Quem ainda não tem conta entra como convidado, com nome.
- **Conversas 1-a-1.** Mensagens diretas com o saldo entre vocês no topo.
- **Apps nativos.** Android e iOS via Capacitor.

## Como o saldo fecha

Não existe saldo no banco. Cada aparelho confere as assinaturas e calcula os saldos a partir dos fatos.

Exemplo: jantar de R$ 350. Carlos pagou R$ 200 e Bia pagou R$ 150. Cinco pessoas consumiram: Carlos (R$ 50), Bia (R$ 70), Dan (R$ 90), Ana (R$ 80) e Eva (R$ 60).

O saldo de cada um é só o que pagou menos o que consumiu. Carlos recebe R$ 150 e Bia recebe R$ 80. Dan deve R$ 90, Ana deve R$ 80 e Eva deve R$ 60.

Sem simplificar, são 8 dívidas cruzadas. Na leitura, o cálculo cruza o maior devedor com o maior credor e resulta em 4 transferências:

- Dan paga R$ 90 a Carlos.
- Ana paga R$ 60 a Carlos.
- Ana paga R$ 20 a Bia.
- Eva paga R$ 60 a Bia.

Isso é uma heurística: usa no máximo uma transferência a menos que o número de saldos diferentes de zero. Não é um mínimo garantido.

## Arquitetura

```mermaid
flowchart TB
    telas["Telas<br/>React"] -->|ações| sync["application<br/>uma função por ação"]
    telas -.->|lê| store[("Store local<br/>Zustand + IndexedDB")]
    sync -->|grava| store
    sync -->|fetch| api["Vercel: rotas de API<br/>IA, push, busca por handle"]
    sync -->|"rpc()"| rpc["Supabase: RPCs SECURITY DEFINER<br/>checam membership"]
    sync -.->|assina tópicos privados| rt["Supabase Realtime<br/>group: user: assignment:"]
    api -->|service role| pg[("Postgres<br/>fatos cifrados, keyrings, group_events")]
    rpc --> pg
    pg -->|realtime.send| rt
    api --> ext["Gemini, Web Push e FCM"]
```

- **Local-first.** As telas leem o store em `src/store/app-store.ts` e nunca chamam o Supabase. A rede fica nas pastas `application` e `infrastructure` de cada conceito.
- **O banco decide.** Membership, posse, época, sequência e concorrência ficam nos RPCs `SECURITY DEFINER`, que guardam os bytes cifrados como vieram. Valores e conteúdo só abrem no aparelho.
- **O banco avisa.** Os RPCs chamam `realtime.send` em tópicos privados. Nenhuma tabela está na publicação do Realtime.
- **Notificações.** Todo RPC financeiro ou de membros grava uma linha em `group_events`. O cliente manda o id para `/api/notify`, que dispara Web Push e FCM.
- **Rotas de API só para segredo.** IA, push, busca por `@handle` e credencial Apple.
- **Cifra no aparelho.** `src/shared/backend/server-secrets.ts` (AES-256-GCM) protege só os segredos do servidor. As chaves e a cifra ficam em `src/keys/`, e o cofre Pix em `src/settlements/infrastructure/pix-key-format.ts`.

Respostas de RPC, mensagens de tempo real e dados do armazenamento local são validados com schemas do `zod/mini` na entrada. Os decodificadores de RPC retornam `ValidationResult<T, WireIssue>`; o código interno recebe valores já tipados.

## Modelo de dados

As tabelas ficam no schema `public`, todas com RLS e sem acesso direto. O schema completo está em `supabase/migrations/`, e os tipos gerados ficam em `src/shared/backend/database.ts`. Conversas 1-a-1 são linhas de `groups` com `kind = 'dm'`.

```mermaid
erDiagram
    groups ||--o{ group_events : "eventos"
    groups ||--o{ ledger_expenses : "contas"
    ledger_expenses ||--|{ ledger_expense_versions : "versões"
    groups ||--o{ ledger_settlements : "pagamentos"
```

## Stack

| Camada | Tecnologia |
|--------|------------|
| Framework | Next.js 16 (App Router), proxy em `src/proxy.ts` |
| UI | React 19, Tailwind CSS v4, shadcn/ui, Framer Motion |
| Estado | Zustand 5 (local-first, persistido em IndexedDB) |
| Backend | Supabase: Postgres, Auth e Realtime, com acesso só via RPCs `SECURITY DEFINER` |
| IA | Gemini 2.5 Flash-Lite via `@google/genai`: cupom, voz e texto |
| Push | Web Push (VAPID) e FCM HTTP v1 |
| Mobile | Capacitor 8 (Android e iOS) |
| Testes | Vitest 4, fast-check, Playwright |
| Linguagem | TypeScript 5 |

## Estrutura

Uma pasta por conceito do produto, direto em `src/`. Cada pasta só importa das que estão acima dela nesta lista, e o lint barra o contrário.

| Pasta | O que tem |
|-------|-----------|
| `shared/kernel` | Centavos, quantidade, taxa, divisão de centavos, `Result`, leitura de dados de fora |
| `shared/backend` | `rpc()`, sessão atual, limites de uso, clientes do Supabase |
| `shared/device` | Área visível, vibração, câmera, área de transferência, compartilhar, Capacitor |
| `shared/ui` | Componentes do design system |
| `people` | Perfis, `@handle`, nomes, avatares, contatos do celular |
| `keys` | Chaves da conta e do grupo, cifra, backup, aprovação de aparelho |
| `ledger` | Fatos assinados, verificação, saldos, transferências, gravação de um fato |
| `notifications` | Inscrição de push, prévia cifrada, aviso de um evento |
| `groups` | Membros, convites, convidados, perfil do grupo, quem deve no grupo |
| `expenses` | Rascunho, divisão, cupom, voz e texto, criar, editar, apagar e restaurar conta |
| `settlements` | Pagar, cobrar, chave Pix, desfazer pagamento |
| `rooms` | Salas de itens |
| `conversations` | Conversas, mensagens, denúncias |
| `account` | Entrar, abrir o app, atualizações ao vivo, configurações, apagar a conta |
| `shell` | Moldura do app, início, atividade, busca, páginas do grupo e da pessoa |
| `marketing` | Página inicial pública |
| `app` | Rotas do Next.js e rotas de API |

`store/` fica fora da ordem: monta o store com as fatias (`*-slice.ts`) de cada conceito, e qualquer conceito pode ler dele. Quando um conceito de baixo precisa chamar um de cima, a chamada é uma `connection`, ligada em `src/account/application/connect-contexts.ts`.

Dentro de cada conceito:

| Pasta | O que tem |
|-------|-----------|
| `domain` | Regras e tipos, em funções puras |
| `infrastructure` | RPCs, leitura e cifra dos dados, armazenamento no aparelho |
| `application` | Um arquivo por ação do usuário, e a fatia do store |
| `ui` | Componentes e hooks |
| `server` | Código que só roda no servidor |

Cada arquivo em `src/` tem até 400 linhas e cada função até 150, sem contar testes. O lint barra o que passa disso.

### Onde eu mudo isso?

Os caminhos partem de `src/`.

| Quero mudar | Vá em |
|-------------|-------|
| Como o valor de uma conta é dividido | `expenses/domain/division.ts` |
| O total com taxa de serviço e couvert | `expenses/domain/expense-total.ts` |
| Quem pode editar, apagar ou restaurar uma conta | `expenses/domain/expense-policy.ts` |
| O que acontece ao salvar uma conta | `expenses/application/save-expense.ts` |
| Os passos do assistente de nova conta | `shell/ui/bill-wizard/` e, para os formulários, `expenses/ui/wizard/` |
| A leitura do cupom, da voz ou do texto pela IA | `expenses/server/` |
| Quem paga quem | `ledger/domain/transfers.ts` |
| Quais fatos assinados valem | `ledger/domain/fact-rules.ts` |
| Quem pode convidar, remover ou arquivar no grupo | `groups/domain/group-policy.ts` |
| O QR do Pix | `settlements/domain/pix-code.ts` |
| Quem pode mexer numa sala | `rooms/domain/room-policy.ts` |
| O que um toque num item da sala faz | `rooms/domain/pick-line.ts` |
| Como uma escolha da sala é salva | `rooms/application/save-item-edits.ts` |
| Quanto cada um paga na sala | `rooms/domain/room-division.ts` |
| O texto de uma notificação | `notifications/domain/notification-copy.ts` |
| O texto de um erro do servidor | `shared/kernel/request-error.ts` |
| O que carrega quando o app abre | `account/application/start-up.ts` |
| O que chega em tempo real | `account/application/live-updates.ts` |
| O login, o limite e a leitura do corpo nas rotas de API | `shared/backend/api-route.ts` |

### Uma palavra por ideia

| Ideia | Palavra no código |
|-------|-------------------|
| Como uma conta ou um item é dividido | `DivisionMethod`: `equal`, `percentage` ou `fixed` |
| Como um item da sala é escolhido | `ClaimMode`: `per_unit` ou `shared` |
| Conta sendo editada | `ExpenseDraft` |
| Alguém com conta no app | `Person` |
| Alguém dentro de uma conta, com ou sem cadastro | `Participant` |
| Erro que veio do servidor ou da rede | `RequestError` |
| Quem está com a sessão aberta agora | `Session`, com `isCurrent()` e `assertCurrent()` |
| Buscar no servidor | `load…` |
| Versão da chave do grupo | `epoch` |

Fora de `src/`: `supabase/migrations` tem as migrations do banco, `e2e` os testes E2E, e `android` e `ios` os projetos nativos.

## Desenvolvimento local

```bash
./scripts/dev-setup.sh       # detecta Docker → Supabase local; sem Docker, remoto
npm run dev                  # sobe o servidor de dev
```

- **Com Docker** (Supabase local completo): o script roda `supabase start` e escreve o `.env.local`.
- **Sem Docker** (Supabase remoto): defina `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` antes de rodar o script. Sem elas, ele escreve valores de exemplo e só as páginas públicas funcionam.
- **Parsing com IA**: cupom, voz e chat precisam de `GEMINI_API_KEY`. Sem ela, essas rotas respondem 503 e o resto do app funciona.
- **Migrations**: `supabase/migrations/` é a fonte da verdade. `supabase db reset --local` recria o banco local a partir delas.
- **Login de teste**: `POST /api/dev/login` só responde com `NODE_ENV` em `development` ou `test`.
- **Segredos do servidor**: `SERVER_SECRET_KEYS` é o keyset que cifra no banco as inscrições de push e as credenciais Apple. O script cria um pro ambiente local e nunca sobrescreve o que já existe.

Veja `CONTRIBUTING.md` para o fluxo de contribuição, as regras de revisão, o login de teste e os builds mobile.

## Comandos

| Comando | O que faz |
|---------|-----------|
| `npm run dev` | Servidor de desenvolvimento (`next dev`) |
| `npm run build` | Build de produção (`next build`) |
| `npm run lint` | ESLint com `--max-warnings 0` |
| `npm test` | Testes unitários (`vitest run`) |
| `npm run test:integration` | Testes de integração (`vitest.integration.config.mts`) |
| `npm run test:synthetic` | E2E sintético com Playwright (projeto `synthetic`) |
| `npm run test:e2e` | Suíte E2E com Playwright |
| `npm run check:migrations` | Checagem de segurança das migrations |
| `npm run db:assert-ref` | Confere se o projeto Supabase linkado é o esperado |
| `npm run cap:sync` | `npx cap sync`: copia o build web para os projetos nativos |

## Configuração de produção

O que é preciso configurar pra remontar a produção, sem valores. Os valores ficam só na Vercel, no GitHub e no dashboard do Supabase.

| Onde | Variáveis |
|------|-----------|
| Vercel | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SERVER_SECRET_KEYS`, `APPLE_TEAM_ID`, `APPLE_SIGN_IN_KEY_ID`, `APPLE_SIGN_IN_PRIVATE_KEY`, `APPLE_APP_ID_PREFIX`, `FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_EMAIL`, `FCM_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `GEMINI_API_KEY`, `ALERT_TELEGRAM_BOT_TOKEN`, `ALERT_TELEGRAM_CHAT_ID`, `NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID` |
| Secrets do GitHub Actions | `GOOGLE_SERVICES_JSON`, `DEV_LOGIN_SECRET` (só para o sintético da CI) |
| Ambiente `android-release` | `ANDROID_RELEASE_KEYSTORE_BASE64`, `ANDROID_RELEASE_STORE_PASSWORD`, `ANDROID_RELEASE_KEY_ALIAS`, `ANDROID_RELEASE_KEY_PASSWORD` |
| Ambiente `ios-release` | `IOS_TEAM_ID`, `APPLE_APP_ID_PREFIX`, `IOS_GOOGLE_URL_SCHEME` |

- `DEV_LOGIN_SECRET` nunca é definido em produção.
- As três variáveis da key de Sign in with Apple são só de servidor, nunca `NEXT_PUBLIC_`.
- `APPLE_APP_ID_PREFIX` na Vercel alimenta `/.well-known/apple-app-site-association`. Sem ela, os links universais do iOS param de abrir o app.
- `FINANCIAL_MAINTENANCE=true` liga o modo de manutenção: usuários logados que abrem rotas não públicas, e a página de uma sala, são redirecionados para `/manutencao`. Com outro valor, ou sem a variável, o app segue normal.
- O Supabase fica na região `sa-east-1`, com os provedores Google e Apple. Como configurar Supabase Auth, Google OAuth, Apple e Firebase está em `CONTRIBUTING.md`, seção "Production configuration".
- Rotação do keyset, migrations em produção, denúncias e releases mobile também estão em `CONTRIBUTING.md`. Os secrets do monitor de produção (ambiente `ambient`) e do explorador semanal (ambiente `explorer`) estão em `TESTING.md`.
- Os ambientes `android-release`, `ambient` e `explorer` só aceitam a branch `main`. Um secret que dá acesso à produção ou assina o app fica num ambiente assim, porque um secret do repositório pode ser lido por um workflow de qualquer branch.

## CI

Os workflows ficam em `.github/workflows`.

| Workflow | O que roda |
|----------|------------|
| `ci.yml` | Typecheck, lint, testes unitários, testes do checador de migrations e build |
| `integration.yml` | Testes de integração (`npm run test:integration`) |
| `migrations.yml` | Checagem de segurança das migrations |
| `android.yml`, `ios.yml` | Builds dos apps nativos |
| `soak.yml` | Soak do ledger, todo dia às 06:00 UTC |
| `ambient.yml` | Testes sintéticos contra a produção, a cada 6 horas |

## Testes

- **Unitários** rodam com Vitest (`npm test`).
- **Integração** roda contra um Supabase local real.
- **Sintéticos e E2E** rodam com Playwright.
- **Ambient** roda contra a produção.

Veja `TESTING.md` para detalhes.

## Conceitos-chave

| Termo | Significado |
|-------|-------------|
| Grupo | Pessoas que dividem contas. Convite por `@handle`, e o membro precisa aceitar. Quem entrou numa sala de itens com a conta vira membro quando a conta é registrada. |
| Conta | Despesa de um grupo. Tipo `single_amount` (total dividido) ou `itemized` (itens por pessoa). |
| Fato | Entrada do ledger assinada pelo autor, como versão de conta, pagamento ou anulação. |
| Saldo | O que a pessoa pagou menos o que consumiu. Positivo recebe, negativo deve. |
| Pagamento | Registro de quem pagou ou recebeu. Pode ser desfeito. |
| Handle | O `@` único de cada pessoa. Encontrar alguém exige o `@handle` exato. |
| Sala de itens | Sala em que cada pessoa marca o que consumiu, pelo link ou pelo grupo. |

## Licença

Privado. Todos os direitos reservados. O código está visível no GitHub, mas nenhuma permissão de uso, cópia, modificação ou distribuição é concedida. Os ícones em `public/item-icons/` são de terceiros, sob MIT.
