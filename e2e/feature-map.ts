export type ProofKind = "unit" | "integration" | "synthetic" | "ambient" | "acceptance";

export interface Proof {
  kind: ProofKind;
  file: string;
  title: string;
}

export interface Reach {
  route: string;
  controls: string[];
}

export type Area =
  | "landing"
  | "access"
  | "keys"
  | "home"
  | "groups"
  | "expenses"
  | "rooms"
  | "guests"
  | "settlements"
  | "conversations"
  | "people"
  | "profile"
  | "notifications"
  | "account"
  | "support";

export interface Feature {
  id: string;
  name: string;
  area: Area;
  reach: Reach[];
  proofs: Proof[];
}

export interface NotFeature {
  route: string;
  reason: string;
}

function synthetic(spec: string, title: string): Proof {
  return { kind: "synthetic", file: `e2e/synthetic/${spec}.spec.ts`, title };
}

function vitest(file: string, title: string): Proof {
  if (file.endsWith(".integration.test.ts")) return { kind: "integration", file, title };
  return { kind: "unit", file, title };
}

function ambient(file: string, title: string): Proof {
  return { kind: "ambient", file: `ambient/${file}`, title };
}

function acceptance(scenario: string): Proof {
  return { kind: "acceptance", file: "TESTING.md", title: scenario };
}

export const features: Feature[] = [
  {
    id: "landing.home",
    name: "Página inicial pública",
    area: "landing",
    reach: [{ route: "/", controls: ["Bora rachar", "Entrar", "Ver quem comeu o quê", "Já escolhi tudo", "Ver de novo", "Mudar pro modo escuro", "Baixar na App Store"] }],
    proofs: [
      vitest("src/marketing/ui/landing-demos.test.tsx", "charges the visitor for exactly what they marked"),
      vitest("src/marketing/ui/landing-demos.test.tsx", "stops playing by itself once the visitor touches the phone"),
      vitest("src/marketing/ui/landing-demos.test.tsx", "changes the key when someone leaves the group"),
      vitest("src/marketing/ui/lights.test.ts", "flips the theme synchronously under reduced motion"),
      vitest("src/marketing/ui/closing-section.test.tsx", "links to the iPhone app on the App Store"),
      vitest("src/marketing/ui/hero.test.tsx", "offers the iPhone app right after the button that opens the web app"),
    ],
  },
  {
    id: "access.intro",
    name: "Ver como funciona antes de entrar",
    area: "access",
    reach: [{ route: "/auth", controls: ["Próximo", "Bora começar", "Pular"] }],
    proofs: [
      vitest("src/account/ui/intro/use-auto-advance.test.tsx", "waits for the scene to settle, then advances after the delay"),
      vitest("src/account/ui/intro/table-story.test.tsx", "recounts the bill when a dish changes hands and holds the story"),
    ],
  },
  {
    id: "access.sign-in",
    name: "Entrar com Google ou Apple",
    area: "access",
    reach: [{ route: "/auth", controls: ["Continuar com o Google", "Continuar com a Apple"] }],
    proofs: [
      vitest("src/account/ui/sign-in/auth-panel.test.tsx", "routes a sign-in through the onboarding decision, keeping the destination"),
      vitest("src/account/ui/sign-in/auth-panel.test.tsx", "renders Apple button above Google on iOS"),
      vitest("src/app/auth/popup/page.test.tsx", "continues to the onboarding decision with the destination it stored"),
      ambient("probes.ambient.test.ts", "gets the /auth/popup redirect accepted by google"),
      acceptance("Scenario 1: Google Sign-In with a Real Account"),
    ],
  },
  {
    id: "access.onboarding",
    name: "Criar perfil com nome, @ e chave Pix",
    area: "access",
    reach: [{ route: "/auth/onboard", controls: ["Seu nome completo", "seu_handle", "Continuar", "Usar outra conta", "Chave", "Colar", "Usar meu e-mail", "Pular por agora"] }],
    proofs: [
      vitest("src/account/ui/onboarding/onboard-form-vault.test.tsx", "saves the Pix key through keyed onboarding and leaves"),
      vitest("src/account/ui/onboarding/onboard-form-vault.test.tsx", "skips the Pix key through keyed onboarding"),
      vitest("src/account/ui/onboarding/onboard-form-vault.test.tsx", "routes a taken handle back to the profile step"),
      synthetic("invite-link-keyring", "someone whose first sign-up save lost its answer keeps the Pix key typed next and lands on the invite"),
      vitest("src/app/auth/onboard/page.test.tsx", "renders Nome and Handle together on the profile step"),
      vitest("src/app/auth/onboard/page.test.tsx", "discards the unfinished account and returns to auth with the original destination"),
      vitest("src/app/auth/onboard/server-page.test.tsx", "does not render the form when the profile is already onboarded"),
    ],
  },
  {
    id: "access.first-tour",
    name: "Apresentação de Grupos e Nova conta na primeira vez",
    area: "access",
    reach: [{ route: "/app", controls: ["Próximo", "Pular", "Entendi"] }],
    proofs: [
      vitest("src/account/ui/onboarding/onboarding-tour.test.tsx", "walks from Grupos to Nova and ends"),
      vitest("src/account/ui/onboarding/onboarding-tour.test.tsx", "can be skipped from the first step"),
      vitest("src/account/ui/onboarding/onboarding-tour.test.tsx", "gives way to an invite that arrives while it is on"),
      vitest("src/account/ui/onboarding/use-onboarding-tour.test.tsx", "shows the tour to a new account and counts it as seen at once"),
    ],
  },
  {
    id: "access.sign-out",
    name: "Sair da conta neste aparelho",
    area: "access",
    reach: [
      { route: "/app/profile", controls: ["Perfil", "Sair", "Sair da conta?"] },
    ],
    proofs: [
      synthetic("release-owned-keystore-browser-proof", "local sign-out keeps each account's keys; removing Ana's leaves Bruno's"),
      vitest("src/app/app/profile/page.test.tsx", "signs out only after the confirmation, then goes to /auth"),
      vitest("src/app/app/profile/page.test.tsx", "does not sign out when the confirmation is cancelled"),
    ],
  },
  {
    id: "keys.passkey-backup",
    name: "Guardar as chaves numa chave de acesso",
    area: "keys",
    reach: [
      { route: "/app/groups/[id]", controls: ["Criar chave de acesso"] },
      { route: "/app/settings", controls: ["Perfil", "Configurações", "Adicionar chave de acesso", "Adicionar outra chave"] },
      { route: "/auth/unlock", controls: ["Usar chave de acesso"] },
    ],
    proofs: [
      synthetic("passkey-recovery", "a second backup leaves the original passkey able to restore a browser without keys"),
      synthetic("passkey-recovery", "a browser without the backup passkey stays locked and registers nothing"),
      vitest("src/keys/ui/backup/backup-offer-card.test.tsx", "creates a passkey with one tap"),
      vitest("src/account/ui/settings/security-settings.test.tsx", "counts saved passkeys and offers another"),
      vitest("src/keys/ui/unlock/unlock-accounts-screen.test.tsx", "leads with the passkey and sends each choice to its own callback"),
    ],
  },
  {
    id: "keys.device-approval",
    name: "Aprovar um aparelho novo pelo aparelho antigo",
    area: "keys",
    reach: [
      { route: "/auth/unlock", controls: ["Aprovar em outro aparelho"] },
      { route: "/app", controls: ["Notificações", "Novo aparelho quer acessar suas contas"] },
    ],
    proofs: [
      synthetic("device-approval", "an approved request registers the new device and opens the group"),
      synthetic("device-approval", "declining closes the request for the new device and registers nothing"),
      synthetic("device-approval", "leaving the wait keeps the request and a reload resumes it with the same code"),
      vitest("src/keys/application/approve-device.test.ts", "consumes only once and opens the bundle with the committed ephemeral key"),
      vitest("src/shell/ui/activity/notifications-sheet.test.tsx", "puts device approval first and opens it explicitly"),
    ],
  },
  {
    id: "keys.recovery-without-backup",
    name: "Recuperar os grupos sem backup com a ajuda de outro membro",
    area: "keys",
    reach: [
      { route: "/auth/unlock", controls: ["Continuar sem backup"] },
      { route: "/app/bill/[id]", controls: ["Pedir acesso"] },
    ],
    proofs: [
      synthetic("keyring-recovery", "a member releases the group keys to the user who started without a backup"),
      synthetic("keyring-recovery", "the group keys reach the user who started without a backup live, with no action from the other member"),
      synthetic("keyring-recovery", "a waiting bill opens by itself once another member opens the app"),
      vitest("src/account/ui/sign-in/unlock-page-client.test.tsx", "starts without backup and continues once after the recovery action completes"),
    ],
  },
  {
    id: "keys.devices",
    name: "Ver e desconectar aparelhos",
    area: "keys",
    reach: [{ route: "/app/settings", controls: ["Perfil", "Configurações", "Segurança", "Desconectar <aparelho>", "Desconectar"] }],
    proofs: [
      synthetic("device-security", "disconnecting another device ends its session and keeps this device's group history"),
    ],
  },
  {
    id: "home.balances",
    name: "Quem te deve e a quem você deve",
    area: "home",
    reach: [{ route: "/app", controls: ["Início", "<pessoa>", "Abrir conversa"] }],
    proofs: [
      synthetic("dm-nav-and-deep-link", "a regular-group debt card navigates and creates a DM with the counterparty"),
      synthetic("dm-nav-and-deep-link", "an existing DM debt card navigates straight to the conversation"),
      vitest("src/shell/ui/home/dashboard-content.test.tsx", "lists what to pay before what to collect, each with its action"),
      vitest("src/settlements/ui/balances/counterparty-dialog.test.tsx", "only offers a receipt while the guest has a live positive edge to me"),
    ],
  },
  {
    id: "home.phone",
    name: "Gestos e abertura no celular",
    area: "home",
    reach: [{ route: "/app", controls: ["Início", "Grupos", "Conversas", "Perfil"] }],
    proofs: [
      vitest("src/shell/ui/frame/nav-bar.test.tsx", "goes to the top when the open tab is tapped again"),
      vitest("src/shell/ui/frame/screen-slide.test.tsx", "stays put after a swipe that already moved the page"),
      vitest("src/shell/infrastructure/native-start.test.tsx", "is off while something would ask before closing"),
      vitest("src/shared/device/boot-splash.test.tsx", "releases the native splash on time when the phone draws no frame"),
      vitest("src/shared/device/use-text-scale.test.tsx", "follows a larger system text size, up to one and a half times"),
      vitest("src/shared/device/share.test.ts", "opens the phone's share menu"),
    ],
  },
  {
    id: "home.update",
    name: "Atualizar um app que ficou aberto",
    area: "home",
    reach: [{ route: "/app", controls: ["Início"] }],
    proofs: [
      vitest("src/shell/ui/frame/use-app-update.test.tsx", "reloads when the person comes back to it, and not while it is the live version"),
      vitest("src/shell/ui/frame/use-app-update.test.tsx", "reloads twice for one version at most, and again for the next one"),
    ],
  },
  {
    id: "home.search",
    name: "Buscar grupos, contas e pessoas",
    area: "home",
    reach: [{ route: "/app/search", controls: ["Início", "Buscar", "Buscar grupos, contas, pessoas..."] }],
    proofs: [
      synthetic("search", "finds a seeded group, a bill by title, and a person, and navigates on tap"),
      vitest("src/shell/ui/search/search-content.test.tsx", "filters groups by name and links to /app/groups/<id>"),
    ],
  },
  {
    id: "home.activity",
    name: "Histórico de atividade",
    area: "home",
    reach: [{ route: "/app/activity", controls: ["Início", "Notificações", "Ver atividade"] }],
    proofs: [
      synthetic("settlement-void", "payer undoes a recorded payment and the group debt comes back"),
      vitest("src/shell/ui/activity/activity-content.test.tsx", "shows a retry instead of an empty history when the first read failed"),
    ],
  },
  {
    id: "groups.create",
    name: "Criar grupo",
    area: "groups",
    reach: [
      { route: "/app/groups", controls: ["Grupos", "Novo grupo", "Nome do grupo"] },
      { route: "/app/bill/new", controls: ["Nova", "Criar um novo grupo", "Nome do grupo"] },
    ],
    proofs: [
      synthetic("pending-invitee-expense", "the wizard creates a group and its first expense before the invitee accepts"),
      synthetic("bill-draft", "a draft with a new group keeps its group and people after leaving"),
      synthetic("itemized-participants-step", "keeps a typed new group when an itemized bill has one other person"),
      vitest("src/groups/ui/list/groups-list-content.test.tsx", "creates a group and navigates to its detail"),
      vitest("src/expenses/application/create-expense-with-group.test.ts", "creates the group with its proven epoch before saving the expense under the draft ids"),
    ],
  },
  {
    id: "groups.invite-by-handle",
    name: "Convidar alguém pelo @",
    area: "groups",
    reach: [{ route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Membros", "Convidar", "Buscar pessoas", "Convidar <pessoa>"] }],
    proofs: [
      synthetic("group-invite-accept", "creator invites by handle → invitee sees and accepts → appears as member"),
      synthetic("group-invite-accept", "invited member shows as pending in the group members section"),
      synthetic("security-abuse-limits", "an inviter already holding ten pending invitations to someone is refused the eleventh"),
    ],
  },
  {
    id: "groups.invite-recent",
    name: "Convidar uma pessoa recente",
    area: "groups",
    reach: [{ route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Membros", "Convidar", "Convidar <pessoa>"] }],
    proofs: [
      vitest("src/groups/ui/members/group-members-section.test.tsx", "invites a recent DM contact without typing or looking up a handle"),
    ],
  },
  {
    id: "groups.invitation-response",
    name: "Aceitar ou recusar convite de grupo",
    area: "groups",
    reach: [
      { route: "/app/groups", controls: ["Grupos", "Aceitar convite para <grupo>", "Recusar convite"] },
      { route: "/app", controls: ["Início", "Aceitar convite para <grupo>", "Recusar convite"] },
      { route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Aceitar", "Recusar", "Recusar convite"] },
    ],
    proofs: [
      synthetic("group-invite-accept", "invitee declines invite → group disappears from list"),
      synthetic("security-undeclinable-invite", "a stranger made payer on a bill next to a departed member still declines the invitation"),
      synthetic("pending-invitee-expense", "declining the invitation keeps the invitee's bill active"),
      vitest("src/groups/ui/list/invitations-card.test.tsx", "passes the invitation to the accept and decline actions"),
      vitest("src/groups/ui/list/use-invitation-actions.test.tsx", "declines only after the question, holding it open until the server answers"),
    ],
  },
  {
    id: "groups.invite-link",
    name: "Convidar para o grupo por link, QR code ou WhatsApp",
    area: "groups",
    reach: [
      { route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Membros", "Compartilhar link e QR code do grupo", "Copiar link", "Mandar no WhatsApp", "Novo link", "Desativar link"] },
      { route: "/join/[token]", controls: ["Entrar no grupo"] },
    ],
    proofs: [
      synthetic("invite-link-keyring", "a friend gets in with the link the invite screen made, and its secret never leaves their phone"),
      synthetic("invite-link-keyring", "a joiner opens the link's keyring and keeps their own wraps"),
      synthetic("keyed-link-whatsapp", "guest and group links go through the clipboard or the share sheet"),
      synthetic("security-invite-links", "a removed member's invite link stops admitting anyone"),
      vitest("src/groups/ui/invite/group-invite-modal.test.tsx", "shows the link already sent instead of making one that would turn it off"),
      vitest("src/account/ui/links/join-actions.test.tsx", "joins through the sync mutation and redirects to the joined group"),
      acceptance("Scenario 3: Contacts Permission and WhatsApp Invite Flow"),
    ],
  },
  {
    id: "groups.scan-invite",
    name: "Abrir convite pela câmera ou colando o link",
    area: "groups",
    reach: [{ route: "/app/scan-invite", controls: ["Notificações", "Abrir convite", "Link ou código", "Colar link"] }],
    proofs: [
      vitest("src/app/app/scan-invite/page.test.tsx", "opens a pasted invitation without a camera and rejects unrelated text"),
      vitest("src/app/app/scan-invite/page.test.tsx", "joins the group and navigates to it when a group invite is scanned"),
      vitest("src/app/app/scan-invite/page.test.tsx", "asks for the complete link when the scanned invite has no fragment"),
    ],
  },
  {
    id: "groups.profile",
    name: "Perfil do grupo",
    area: "groups",
    reach: [{ route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Ver perfil do grupo"] }],
    proofs: [
      synthetic("group-profile", "opens from the header and shows what the group has spent"),
      synthetic("group-profile", "the browser back button closes the profile"),
      synthetic("group-profile", "a deliberate pull opens the profile and a second pull closes it"),
      vitest("src/shell/ui/group-page/group-profile-view.test.tsx", "shows the group identity and what the group has spent"),
    ],
  },
  {
    id: "groups.swipe-sections",
    name: "Deslizar entre as abas do grupo e de Minhas contas",
    area: "groups",
    reach: [
      { route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Saldos", "Contas", "Membros"] },
      { route: "/app/bills", controls: ["Perfil", "Minhas contas", "Contas", "Cobranças"] },
    ],
    proofs: [
      vitest("src/shared/ui/swipe-tabs.test.tsx", "goes to the next tab on a swipe left and back on a swipe right, from anywhere in the box"),
      vitest("src/shell/ui/group-page/group-detail-content.test.tsx", "swipes between Saldos, Contas and Membros"),
      vitest("src/shell/ui/history/history-content.test.tsx", "swipes to Cobranças, except from a row whose swipe opens its delete action"),
    ],
  },
  {
    id: "groups.edit",
    name: "Mudar o nome e a foto do grupo",
    area: "groups",
    reach: [{ route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Ver perfil do grupo", "Editar grupo", "Nome", "Escolher foto", "Usar iniciais"] }],
    proofs: [
      vitest("src/groups/ui/profile/group-avatar-editor.test.tsx", "saves a picture as soon as it is chosen"),
      vitest("src/groups/ui/profile/group-avatar-editor.test.tsx", "saves the name when the panel closes and keeps it for another try after a failure"),
    ],
  },
  {
    id: "groups.members",
    name: "Sair do grupo, remover membros e arquivar",
    area: "groups",
    reach: [{ route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Membros", "Mais opções para <pessoa>", "Remover do grupo", "Sair do grupo", "Arquivar grupo"] }],
    proofs: [
      synthetic("keyring-rotation", "the next member to open the group moves it to a key the leaver never had"),
      synthetic("keyring-rotation", "a member already on the group screen rotates as soon as someone leaves"),
      vitest("src/groups/ui/members/group-members-section.test.tsx", "shows Leave group and not Delete for a non-creator member"),
      vitest("src/groups/ui/members/group-members-section.test.tsx", "only offers member removal to the creator in the member list"),
      vitest("src/conversations/ui/thread/group-chat-client.test.tsx", "shows the archived banner and unarchives through the mutation"),
    ],
  },
  {
    id: "groups.chat",
    name: "Conversa do grupo",
    area: "groups",
    reach: [{ route: "/app/groups/[id]/chat", controls: ["Grupos", "<grupo>", "Conversa", "Mensagem", "Enviar mensagem"] }],
    proofs: [
      synthetic("group-chat", "delivers message between members in real time and clears input"),
      synthetic("group-chat", "group chat keeps the composer reachable and receives another member's message"),
      synthetic("security-abuse-limits", "the 31st chat message in a minute is refused with the flood copy and never stored"),
      ambient("troupe.ambient.test.ts", "round-trips chat messages"),
      vitest("src/conversations/ui/thread/group-chat-client.test.tsx", "renders the group timeline and identity"),
    ],
  },
  {
    id: "expenses.single-amount",
    name: "Registrar conta de valor único",
    area: "expenses",
    reach: [{ route: "/app/bill/new", controls: ["Nova", "Nome da conta", "Valor total", "OK", "<grupo>", "Pagou", "Divide", "Salvar conta"] }],
    proofs: [
      vitest("src/app/app/bill/new/new-bill.test.tsx", "is saved with a group in three taps after the name and the amount"),
      synthetic("expense-lifecycle", "wizard holds the draft locally until submit creates one active expense"),
      synthetic("fixed-split-exact", "three participants drive exact fixed inputs and activate"),
      synthetic("payer-percent-amounts", "completes the other payer and names both amounts"),
      synthetic("mobile-interactions", "split percentages preview each person's amount and keep the total at 100%"),
      ambient("web.spec.ts", "bot_ana spends and settles through the app"),
    ],
  },
  {
    id: "expenses.itemized",
    name: "Conta com vários itens",
    area: "expenses",
    reach: [{ route: "/app/bill/new", controls: ["Nova", "Por item", "Preço unitário", "Taxa de serviço (%)", "Continuar", "<grupo>", "Tudo igual pra todos", "Salvar conta"] }],
    proofs: [
      synthetic("itemized-participants-step", "one tap on a group answers who, and the items are handed out next"),
      synthetic("itemized-participants-step", "turns a conversation into a group as soon as a second person comes in"),
    ],
  },
  {
    id: "expenses.receipt-scan",
    name: "Escanear a nota fiscal",
    area: "expenses",
    reach: [
      { route: "/app", controls: ["Início", "Escanear nota"] },
      { route: "/app/bill/new", controls: ["Nova", "Ler a nota", "Galeria", "Processar", "Editar <item>", "Adicionar item", "Dividir manualmente", "Continuar com <nome>", "Salvar conta"] },
    ],
    proofs: [
      synthetic("scan-camera-first", "shows no Camera/Galeria chooser page"),
      synthetic("receipt-review-participants", "a scan without a group asks who shared it before splitting by hand"),
      vitest("src/expenses/ui/receipt/scanned-items-review.test.tsx", "adds a typed item to the total and to the bill"),
      vitest("src/expenses/ui/wizard/type-step.test.tsx", "offers typing the items when the photo cannot be read"),
      vitest("src/expenses/application/replace-draft-with-scan.test.ts", "creates an itemized expense with merchant name"),
      vitest("src/app/api/receipt/ocr/route.test.ts", "processes JSON body with base64 image"),
      acceptance("Scenario 2: Camera and Gallery Receipt Capture"),
      acceptance("Scenario 5: AI / OCR Provider Results Reviewed Before Saving"),
    ],
  },
  {
    id: "expenses.shared-image",
    name: "Dividir a conta de uma imagem compartilhada por outro app",
    area: "expenses",
    reach: [{ route: "/app/share", controls: ["Uma conta", "Ver a imagem inteira", "Fechar"] }],
    proofs: [
      synthetic("shared-image", "reads the bill of a screenshot shared by another app"),
      vitest("src/shell/ui/frame/share-target.test.ts", "waits on the device for the page, without reaching the server"),
      vitest("src/shared/device/native-shared-image.test.tsx", "is read from the app that has it"),
      vitest("src/shell/infrastructure/native-start.test.tsx", "opens its page, a new one for each image"),
      vitest("src/app/app/share/page.test.tsx", "is asked about before anything is done with it"),
      vitest("src/app/app/bill/new/shared-image.test.tsx", "is only sent to be read after the person allows it"),
      vitest("src/app/app/bill/new/shared-image.test.tsx", "is read right away, without the camera, and the image is dropped when the bill has its items"),
      vitest("src/shared/device/compress-image.test.tsx", "keeps the short side readable in $image"),
      acceptance("Scenario 7: Image Shared from Another App"),
    ],
  },
  {
    id: "expenses.receipt-fees-discounts",
    name: "Corrigir taxas, descontos e a diferença para o total da nota",
    area: "expenses",
    reach: [
      { route: "/app/bill/new", controls: ["Ler a nota", "Processar", "Adicionar desconto", "Adicionar taxa", "Remover <linha>", "Faltou um item", "Faltou uma taxa", "Faltou um desconto", "Corrigir um item"] },
    ],
    proofs: [
      synthetic("receipt-saving", "saves a receipt with a voucher and keeps every share when only the name changes"),
      synthetic("group-room-finalize", "records a room opened from a receipt with a voucher and a delivery fee"),
      vitest("src/expenses/ui/receipt/scanned-items-review.test.tsx", "shows each printed line by its name and adds up to the printed total"),
      vitest("src/expenses/ui/receipt/scanned-items-review.test.tsx", "suggests the missing item first and opens it with the difference filled in"),
      vitest("src/expenses/ui/receipt/scanned-items-review.test.tsx", "explains a difference made of two lines one at a time"),
      vitest("src/expenses/ui/receipt/scanned-items-review.test.tsx", "goes on without charging anyone for a difference nobody explained"),
      vitest("src/expenses/server/read-receipt.test.ts", "keeps every printed line in order, without a free delivery or a line it cannot read"),
    ],
  },
  {
    id: "expenses.receipt-combine-lines",
    name: "Combinar linhas iguais do recibo",
    area: "expenses",
    reach: [{ route: "/app/bill/new", controls: ["Ler a nota", "Processar", "Combinar", "Manter separado", "2 pedidos combinados", "Separar", "Criar sala de divisão"] }],
    proofs: [
      vitest("src/expenses/domain/receipt-lines.test.ts", "groups lines whose descriptions differ only by case"),
      vitest("src/expenses/domain/receipt-lines.test.ts", "sums quantity and total and keeps unit price, description and icon from the first line"),
      vitest("src/expenses/ui/receipt/scanned-items-review.test.tsx", "asks whether to combine lines that match"),
      vitest("src/expenses/ui/receipt/scanned-items-review.test.tsx", "combines matching lines into one line with their summed quantity and total"),
      vitest("src/expenses/ui/receipt/scanned-items-review.test.tsx", "offers the quiet combine action after the host keeps matching lines separate"),
      vitest("src/expenses/ui/receipt/scanned-items-review.test.tsx", "offers the quiet combine action on the plain line a combined line now matches"),
      vitest("src/expenses/ui/receipt/scanned-items-review.test.tsx", "restores the original lines in their order when separated"),
      vitest("src/expenses/ui/receipt/scanned-items-review.test.tsx", "does not offer to combine lines whose unit prices differ"),
      synthetic("item-assignment-room", "combines matching receipt lines before creating the room"),
    ],
  },
  {
    id: "expenses.voice",
    name: "Registrar conta falando",
    area: "expenses",
    reach: [{ route: "/app/bill/new", controls: ["Nova", "Falar", "Gravar conta", "Confirmar"] }],
    proofs: [
      synthetic("voice-expense", "transcribed speech fills the wizard through the parse route"),
      vitest("src/expenses/ui/voice/voice-review.test.tsx", "auto-resolves high-confidence member matches and confirms them"),
      vitest("src/expenses/ui/voice/voice-review.test.tsx", "blocks confirm and warns while participants are unresolved"),
      vitest("src/expenses/ui/voice/voice-review.test.tsx", "finishes a typed amount with its own OK"),
      vitest("src/app/api/voice/parse/route.test.ts", "returns 200 with parsed result on success"),
      acceptance("Scenario 4: Speech Input Flow"),
    ],
  },
  {
    id: "expenses.draft",
    name: "Rascunho da conta guardado",
    area: "expenses",
    reach: [{ route: "/app/bill/new", controls: ["Nova", "Fechar", "Sair e guardar", "Descartar rascunho"] }],
    proofs: [
      synthetic("bill-draft", "resumes a named draft with its values after leaving the wizard"),
      synthetic("bill-draft", "discarding the draft resets the wizard"),
      synthetic("bill-draft", "resumes a draft after a hard reload / PWA cold start"),
      synthetic("bill-draft", "keeping the draft in the discard dialog leaves it in place"),
      synthetic("bill-draft", "typing another bill over a draft asks before replacing it"),
      synthetic("bill-draft", "a resumed draft keeps its edited title and value after a reload"),
      synthetic("bill-draft", "a total that cannot be read waits to be corrected when the bill moves to another group"),
    ],
  },
  {
    id: "expenses.edit",
    name: "Editar conta e resolver edição simultânea",
    area: "expenses",
    reach: [
      { route: "/app/bill/[id]", controls: ["<conta>", "Editar conta"] },
      { route: "/app/bill/new", controls: ["Mudar <conta>", "OK", "Salvar alterações", "Carregar versão mais recente"] },
    ],
    proofs: [
      synthetic("expense-conflict", "saving after a concurrent edit surfaces the conflict panel"),
      synthetic("expense-payer-cleanup", "a stale editor cannot overwrite a newer expense version (#495 item 23)"),
      ambient("troupe.ambient.test.ts", "rejects a stale edit"),
      vitest("src/app/app/bill/new/edit-base-version.test.tsx", "submits the version the wizard loaded, not a later one, until the conflict is accepted"),
      vitest("src/expenses/ui/wizard/expense-conflict-panel.test.tsx", "focuses the conflict and loads the latest version only on request"),
    ],
  },
  {
    id: "expenses.delete",
    name: "Excluir e restaurar conta",
    area: "expenses",
    reach: [
      { route: "/app/bills", controls: ["Perfil", "Minhas contas", "Mostrar ações da conta", "Excluir conta", "Desfazer", "Restaurar"] },
      { route: "/app/bill/[id]", controls: ["<conta>", "Mais opções", "Excluir conta", "Desfazer", "Restaurar"] },
    ],
    proofs: [
      synthetic("swipe-actions", "delete stays reachable without the gesture and remains reversible"),
      synthetic("swipe-actions", "swiping a row left reveals the delete action"),
      synthetic("bill-payment", "a paid bill can only be deleted after its payment is undone"),
      vitest("src/settlements/ui/pay/use-delete-bill.test.tsx", "keeps the deletion locked until the server kept the undo of every payment"),
      vitest("src/settlements/ui/pay/use-delete-bill.test.tsx", "stays locked on another screen while an undo from the last one has no answer"),
      vitest("src/settlements/domain/bill-deletion.test.ts", "names whoever left and would end with an open balance"),
    ],
  },
  {
    id: "expenses.history",
    name: "Minhas contas",
    area: "expenses",
    reach: [{ route: "/app/bills", controls: ["Perfil", "Minhas contas", "Contas", "Buscar contas"] }],
    proofs: [
      synthetic("bills-and-charges", "bills list shows seeded bills, filters by title, and switches tabs"),
      vitest("src/app/app/profile/page.test.tsx", "renders Minhas contas link leading to /app/bills"),
    ],
  },
  {
    id: "expenses.detail",
    name: "Detalhe da conta",
    area: "expenses",
    reach: [{ route: "/app/bill/[id]", controls: ["Perfil", "Minhas contas", "<conta>", "Mais opções", "Ver sala"] }],
    proofs: [
      synthetic("expense-lifecycle", "active expense settles once the debtor records the payment"),
      synthetic("notification-actions", "opening a notification navigates to its bill and marks it read"),
      synthetic("group-room-finalize", "records a room opened in an existing group"),
      vitest("src/expenses/ui/detail/expense-detail.test.tsx", "leads with what the viewer lent and lists every share"),
      vitest("src/shell/ui/room-page/room-from-bill.test.tsx", "opens the room on a phone that was not used in it"),
    ],
  },
  {
    id: "rooms.enter",
    name: "Entrar na sala pela câmera ou por um número de 4 dígitos",
    area: "rooms",
    reach: [
      { route: "/sala", controls: ["Ler o QR code", "<número>", "Apagar número", "Tentar de novo"] },
      { route: "/auth", controls: ["Entrar em sala"] },
      { route: "/app", controls: ["Entrar em sala"] },
      { route: "/room/[roomId]", controls: ["Convidar", "Novo número"] },
    ],
    proofs: [
      vitest("src/shell/ui/enter-room/enter-room-page.test.tsx", "opens the room by itself at the fourth digit"),
      vitest("src/shell/ui/enter-room/enter-room-page.test.tsx", "opens the room from its QR code on the same screen"),
      vitest("src/shell/ui/enter-room/enter-room-page.test.tsx", "says when a number is wrong or expired and starts over at the next digit"),
      vitest("src/rooms/application/room-number.test.ts", "leads whoever types the number to the same link as the QR code, and says whose bill it is"),
      vitest("src/rooms/application/room-number.test.ts", "makes another number after five minutes"),
      vitest("src/rooms/ui/join/room-join.test.tsx", "says whose bill a typed number led to, with a way back to type another"),
      vitest("src/shell/ui/room-page/use-room-number.test.tsx", "stops showing a number when its time is up, and makes another only when asked"),
      vitest("src/test/database/rooms/assignment-room-number.integration.test.ts", "opens a room for someone without an account, and only the host gives it a number"),
    ],
  },
  {
    id: "rooms.assignment-room",
    name: "Sala para cada um marcar o que consumiu",
    area: "rooms",
    reach: [
      { route: "/app/bill/new", controls: ["Início", "Escanear nota", "Processar", "Criar sala de divisão", "Copiar link", "Mandar no WhatsApp", "Novo link"] },
      { route: "/room/[roomId]", controls: ["Seu nome", "Entrar na sala", "Convidar", "Marcar <item>", "<nome>", "Todos", "Dividir <item> entre <nomes>", "<item>, de <nomes>", "Dividir igual", "Repetir em todos os <n> itens", "Desfazer", "Dividir o resto por <n>", "Já escolhi tudo", "Como funciona", "Tirar da sala", "Novo link", "Fechar conta"] },
      { route: "/app/scan-invite", controls: ["Notificações", "Abrir convite", "Link ou código", "Colar link"] },
    ],
    proofs: [
      synthetic("item-assignment-room", "feels like everyone's using the same client"),
      synthetic("item-assignment-room", "goes back to equal parts when someone joins an uneven item"),
      synthetic("assignment-room-mobile", "brings an account and a guest in from the first screen"),
      synthetic("assignment-room-mobile", "shares one item between two people with one tap each"),
      synthetic("assignment-room-mobile", "keeps a third exact and refuses the last unit twice"),
      vitest("src/rooms/ui/open/use-open-room-from-draft.test.tsx", "opens one item per unit for lines of several units"),
      vitest("src/rooms/domain/pick-line.test.ts", "splits R$ 8,50 by three into 2,84, 2,83 and 2,83 with no tick left"),
      vitest("src/app/room/[roomId]/page.test.tsx", "redirects every visitor when the financial compatibility gate is closed"),
      vitest("src/shell/ui/room-page/room-page-client.test.tsx", "joins with the one-time fragment and starts room recovery with the member capability"),
      vitest("src/shell/ui/room-page/room-page-picks.test.tsx", "marks an item for the host with one tap before the server answers"),
      vitest("src/shell/ui/room-page/room-page-picks.test.tsx", "marks an item for the one person lit in the rail"),
      vitest("src/shell/ui/room-page/room-page-picks.test.tsx", "joins a taken item from the guest's own row"),
      vitest("src/shell/ui/room-page/room-page-picks.test.tsx", "asks the guest to call the host on an unevenly split item"),
      vitest("src/shell/ui/room-page/room-page-picks.test.tsx", "saves an adjusted split without a save button"),
      vitest("src/shell/ui/room-page/room-page-picks.test.tsx", "waits for pending edits before closing the bill"),
      vitest("src/app/app/scan-invite/page.test.tsx", "opens an assignment room without attempting a group join"),
      vitest("src/test/database/rooms/assignment-room-finalize.integration.test.ts", "adds a joiner to an existing keyed group and leaves members alone"),
      vitest("src/rooms/ui/board/people-rail.test.tsx", "lights any number of faces and tells who already finished"),
      vitest("src/rooms/domain/pick-line.test.ts", "gives the next free unit to several lit people together"),
      vitest("src/rooms/ui/board/pick-list.test.tsx", "opens a shared item from its row instead of taking people off, and still adds who is missing"),
      vitest("src/rooms/ui/board/split-panel.test.tsx", "takes from everyone else what one of three people gains"),
      vitest("src/rooms/ui/board/split-panel.test.tsx", "says what is being split and offers Dividir igual only while uneven"),
      vitest("src/rooms/ui/board/pick-list.test.tsx", "offers Repetir only on the row that was just marked"),
      vitest("src/rooms/domain/pick-line.test.ts", "fills only the free units when other people have some"),
      synthetic("assignment-room-mobile", "undoes a repeat in one step and keeps the unit that was shared before it"),
    ],
  },
  {
    id: "rooms.undo",
    name: "Desfazer na sala as últimas marcações",
    area: "rooms",
    reach: [{ route: "/room/[roomId]", controls: ["Desfazer"] }],
    proofs: [
      synthetic("assignment-room-mobile", "undoes a repeat in one step and keeps the unit that was shared before it"),
      vitest("src/rooms/domain/pick-undo.test.ts", "takes a repeat over 11 free beers back as one action"),
      vitest("src/rooms/domain/pick-undo.test.ts", "skips an item another person changed and restores the others"),
      vitest("src/shell/ui/room-page/room-page-picks.test.tsx", "takes back a tap made after dividing first, then the division"),
      vitest("src/rooms/ui/board/room-board.test.tsx", "undoes from the bar while a guest is still choosing, not after"),
    ],
  },
  {
    id: "rooms.guide",
    name: "Ver como a sala funciona na primeira vez ou quando quiser",
    area: "rooms",
    reach: [{ route: "/room/[roomId]", controls: ["Como funciona", "Mais", "Próximo", "Começar", "Pular"] }],
    proofs: [
      synthetic("assignment-room-mobile", "shows the guide to a guest on a new phone and not again after they skip it"),
      vitest("src/rooms/ui/guide/room-guide.test.tsx", "never shows a participant how to divide between several people or in uneven parts"),
      vitest("src/shell/ui/room-page/room-page-guide.test.tsx", "holds the invite dialog until the guide closes"),
      vitest("src/shell/ui/room-page/room-page-guide.test.tsx", "opens from the participant header"),
      vitest("src/rooms/ui/board/room-board.test.tsx", "opens the guide from a guest's header and from the host's menu"),
    ],
  },
  {
    id: "rooms.hold-new-bill",
    name: "Segurar o botão de nova conta para escanear, criar sala ou entrar em uma",
    area: "rooms",
    reach: [
      { route: "/app", controls: ["Nova conta (segurar)", "Escanear nota", "Criar sala", "Entrar em sala"] },
      { route: "/app/bill/new", controls: ["<grupo>", "Criar um novo grupo", "Processar", "Criar sala de divisão"] },
    ],
    proofs: [
      synthetic("hold-new-bill", "holding the plus and sliding to a new room asks the group, reads the receipt and opens the room"),
      synthetic("hold-new-bill", "a new room goes straight to the camera for someone without groups"),
      synthetic("hold-new-bill", "a tap on the plus still opens the bill form"),
      synthetic("hold-new-bill", "Início says the plus can be held, and the next tap goes through and clears it"),
      vitest("src/shell/ui/frame/use-hold-hint.test.tsx", "shows once to someone who had the tour before, until the next tap"),
      vitest("src/shell/ui/frame/new-bill-item.test.tsx", "opens the menu when held and goes nowhere when the finger lifts"),
    ],
  },
  {
    id: "rooms.pick-group",
    name: "Escolher o grupo da sala",
    area: "rooms",
    reach: [
      { route: "/app/bill/new", controls: ["Escanear nota", "Processar", "Criar sala de divisão", "<grupo>", "Criar um novo grupo", "Nome do grupo", "Criar sala"] },
    ],
    proofs: [
      synthetic("group-room-finalize", "opens a room for a group picked after the receipt, with no code to share"),
      synthetic("group-room-finalize", "records the bill in a new group with the name given before the room opened"),
      synthetic("group-room-finalize", "records a room opened in an existing group"),
      vitest("src/rooms/domain/room-joiners.test.ts", "finds only the signed-in people who aren't members yet"),
      vitest("src/rooms/ui/review/room-review.test.tsx", "explains on the new member's avatar that saving adds them, without touching who paid"),
      vitest("src/shell/ui/bill-wizard/use-room-company.test.tsx", "shows no group to tap until every name is open"),
    ],
  },
  {
    id: "rooms.divide-rest",
    name: "Dividir na sala o que ninguém pegou",
    area: "rooms",
    reach: [{ route: "/room/[roomId]", controls: ["Dividir o resto por <n>", "Desfazer"] }],
    proofs: [
      vitest("src/shell/ui/room-page/room-page-picks.test.tsx", "divides the rest among everyone at the revisions on screen"),
      vitest("src/shell/ui/room-page/room-page-picks.test.tsx", "puts the leftovers back when the host undoes"),
      synthetic("item-assignment-room", "divides the leftovers and tracks who finished"),
      synthetic("item-assignment-room", "stops the division when the leftovers changed"),
    ],
  },
  {
    id: "rooms.guest-done",
    name: "Marcar na sala que já escolheu tudo",
    area: "rooms",
    reach: [{ route: "/room/[roomId]", controls: ["Já escolhi tudo"] }],
    proofs: [
      vitest("src/shell/ui/room-page/room-page-client.test.tsx", "sends the guest's done choice to the open room"),
      vitest("src/shell/ui/room-page/room-page-client.test.tsx", "shows the room-closed message when the done write is rejected"),
      vitest("src/shell/ui/room-page/room-page-client.test.tsx", "sends one done write while the first is still pending"),
      synthetic("item-assignment-room", "divides the leftovers and tracks who finished"),
    ],
  },
  {
    id: "rooms.known-guests",
    name: "Dizer quem da sala já é convidado do grupo",
    area: "rooms",
    reach: [{ route: "/room/[roomId]", controls: ["Fechar conta", "Quem é <nome>?", "<convidado do grupo>", "Registrar conta"] }],
    proofs: [
      synthetic("group-room-finalize", "records somebody who comes into the room without an account as the guest the host picks, who then has nothing to claim there"),
      vitest("src/shell/ui/room-page/room-reviewing.test.tsx", "records everybody as somebody new with only the save tapped, told apart from a guest called the same"),
      vitest("src/shell/ui/room-page/room-reviewing.test.tsx", "ties somebody to a guest of the group only when the host picks them, and to one person only"),
      vitest("src/shell/ui/room-page/room-reviewing.test.tsx", "asks again about the one person whose guest made an account during the review"),
      vitest("src/rooms/application/finalize-room.integration.test.ts", "makes another Ana when the host only records the bill, and leaves the first one as she was"),
      vitest("src/test/database/rooms/room-guest-claims.integration.test.ts", "refuses the phone of somebody tied to a guest from before the room, whose own link still takes every bill once"),
    ],
  },
  {
    id: "guests.add-to-bill",
    name: "Incluir na conta quem não usa o app",
    area: "guests",
    reach: [
      { route: "/app/bill/new", controls: ["Nova", "Outra pessoa", "Adicionar pessoas", "Adicionar <nome> como convidado", "Continuar com <nome>"] },
      { route: "/app/bill/new", controls: ["Nova", "<grupo>", "Novo convidado", "Adicionar", "Continuar com <número> pessoas"] },
      { route: "/app/bill/new", controls: ["Nova", "<grupo>", "<convidado>", "Continuar com <número> pessoas"] },
      { route: "/app/bill/new", controls: ["Nova", "<grupo>", "Adicionar pessoa", "Adicionar pessoas", "Adicionar <convidado>, convidado existente"] },
      { route: "/app/groups/[id]", controls: ["Adicionar conta por voz", "Gravar conta", "Atribuir <nome>", "Confirmar"] },
      { route: "/app/groups/[id]/chat", controls: ["Adicionar", "Dividir conta", "<convidado>", "Dividir conta"] },
    ],
    proofs: [
      vitest("src/app/app/bill/new/voice-from-group.test.tsx", "uses the guest the group already has instead of creating another one"),
      vitest("src/conversations/ui/quick-actions/quick-split-sheet.test.tsx", "starts with who it is told to, offers the others, and never lets a guest pay"),
      vitest("src/app/app/bill/new/from-chat.test.tsx", "start with the same people when the last bill $last"),
      vitest("src/app/app/bill/new/group-guests.test.tsx", "comes with who was on the last one, as the same guest, who needs no new link"),
      vitest("src/app/app/bill/new/group-guests.test.tsx", "waits to know who was on the last one before it can be saved"),
      vitest("src/app/app/bill/new/group-guests.test.tsx", "hands a link only to the guest who is new in the group"),
      vitest("src/expenses/ui/wizard/group-people.test.tsx", "suggests the group's guests apart from its members"),
      vitest("src/expenses/ui/wizard/group-people.test.tsx", "creates a new guest, even with the name of one the group has"),
      vitest("src/expenses/ui/wizard/people-picker.test.tsx", "offers the group's guests with the typed name, told apart, and always a new one"),
      vitest("src/app/app/bill/new/draft-without-amount.test.tsx", "can be saved in the group it was opened from, with a guest"),
      synthetic("bill-draft", "resumes a named draft with its values after leaving the wizard"),
      synthetic("guest-journey", "a guest goes from a new bill to their own account"),
      synthetic("expense-payer-cleanup", "removing a guest deletes guest/share references and preserves the valid registered payer when total is unchanged (#495 item 25)"),
    ],
  },
  {
    id: "guests.animal",
    name: "Reconhecer cada convidado pelo seu bicho",
    area: "guests",
    reach: [
      { route: "/app/bill/new", controls: ["Nova", "<grupo>", "Novo convidado"] },
      { route: "/room/[roomId]", controls: ["Seu nome", "Entrar na sala"] },
      { route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Saldos"] },
      { route: "/claim", controls: ["Confirmar minha parte"] },
    ],
    proofs: [
      vitest("src/people/domain/guest-look.test.ts", "follows from the id alone, so it is the same on every device"),
      vitest("src/expenses/application/draft-store.test.ts", "gives each new guest an animal that nobody on the bill or in its group has"),
      vitest("src/shell/ui/room-page/room-page-picks.test.tsx", "shows two guests as different animals, even when both came in with the same one"),
      vitest("src/rooms/ui/board/claimer-avatars.test.tsx", "shows a guest's initials, because the room may have given them another animal"),
      vitest("src/rooms/domain/room-bill.test.ts", "keep the animal and the color they had in the room, under a new id"),
      vitest("src/rooms/domain/room-bill.test.ts", "get another animal when a guest of the group already has theirs"),
    ],
  },
  {
    id: "guests.correct-payment",
    name: "Corrigir o pagamento do convidado que ficou pago a mais",
    area: "guests",
    reach: [
      { route: "/app/bill/new", controls: ["Mudar <conta>", "OK", "Salvar alterações", "Salvar"] },
      { route: "/app/bill/[id]", controls: ["<conta>", "Mais opções", "Excluir conta"] },
      { route: "/app/bills", controls: ["Mostrar ações da conta", "Excluir conta"] },
    ],
    proofs: [
      synthetic("guest-journey", "a guest goes from a new bill to their own account"),
      synthetic("guest-trip", "a guest goes through a trip as one person, and is on every bill with an account at the end"),
      vitest("src/app/app/bill/new/guest-paid-more.test.tsx", "gives a guest back what a lowered bill no longer asks, and saves it with their payment corrected"),
      vitest("src/settlements/ui/pay/use-guest-correction.test.tsx", "gives back what somebody else received in the same write, and says who will owe"),
      vitest("src/settlements/ui/pay/use-delete-bill.test.tsx", "corrects the payment and deletes in one write, and changes neither when it fails"),
      vitest("src/settlements/ui/pay/use-delete-bill.test.tsx", "gives back what somebody else received in the same write, and says who will owe"),
      vitest("src/test/oracle/guest-refund.property.test.ts", "is found exactly when the app would not send the change, which any viewer gets through with the whole refund"),
    ],
  },
  {
    id: "guests.invite",
    name: "Mandar ao convidado o link da parte dele",
    area: "guests",
    reach: [
      { route: "/app/bill/[id]", controls: ["<conta>", "Convidar", "Gerar link", "Copiar link", "Mandar no WhatsApp", "Novo link", "Desativar link"] },
      { route: "/app/bill/new", controls: ["Salvar conta", "Mandar link pra <nome>", "Mandar no WhatsApp"] },
      { route: "/app", controls: ["Início", "<convidado>", "Convidar"] },
    ],
    proofs: [
      vitest("src/shell/ui/bill-wizard/saved-bill-screen.test.tsx", "shows each guest's part, waits for the saved bill and then makes the link asked for"),
      synthetic("guest-invite-qr", "offers a QR code alongside the link actions"),
      synthetic("keyed-link-whatsapp", "guest and group links go through the clipboard or the share sheet"),
      vitest("src/expenses/ui/detail/guest-invite-dialog.test.tsx", "copies the exact full claim URL without ever printing it"),
      vitest("src/expenses/ui/detail/guest-invite-dialog.test.tsx", "renews a saved link when its invite opens, and the link stays the same"),
      vitest("src/settlements/ui/balances/counterparty-dialog.test.tsx", "exposes an invite action for a guest counterparty that opens the invite dialog"),
      acceptance("Scenario 3: Contacts Permission and WhatsApp Invite Flow"),
    ],
  },
  {
    id: "guests.claim",
    name: "Assumir a parte de convidado com a própria conta",
    area: "guests",
    reach: [{ route: "/claim", controls: ["Entrar pra confirmar", "Confirmar minha parte"] }],
    proofs: [
      synthetic("guest-journey", "a guest goes from a new bill to their own account"),
      ambient("guest.spec.ts", "a guest goes from a new bill to a bot's account"),
      synthetic("guest-claim-keyring", "a claimer opens the link's keyring and keeps their own wraps"),
      synthetic("guest-claim-keyring", "somebody claims a guest while the host is adding their account and is charged once"),
      vitest("src/app/app/bill/new/claimed-guest-account.test.tsx", "saves the bill with the account of the second of three guests, who shared one dish and its service fee"),
      vitest("src/account/ui/links/claim-page-client.test.tsx", "speaks for the group once the guest is on several bills, and takes them there"),
      vitest("src/account/ui/links/claim-page-client.test.tsx", "stages only on explicit sign-in and claims once on the marked return"),
      vitest("src/account/ui/links/claim-page-client.test.tsx", "explains an incomplete link and offers neither sign-in nor claim"),
    ],
  },
  {
    id: "settlements.plan",
    name: "Saldos do grupo e plano de quem paga quem",
    area: "settlements",
    reach: [{ route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Saldos", "Ver dívidas originais", "Ver plano simplificado"] }],
    proofs: [
      synthetic("settlement-graph", "collapses the raw debts into the simplified plan and replays on demand"),
      synthetic("settlement-flow", "three-user expense shows simplification and settles correctly"),
      synthetic("same-name-members", "same-name members remain distinct across balances and graph"),
      ambient("realtime.spec.ts", "bot_bruno sees ana's new expense after the ledger broadcast without reloading"),
      ambient("troupe.ambient.test.ts", "conserves balances and derives consistent transfers"),
    ],
  },
  {
    id: "settlements.record-payment",
    name: "Registrar pagamento",
    area: "settlements",
    reach: [
      { route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Saldos", "Pagar <pessoa>", "Registrar pagamento"] },
      { route: "/app/groups/[id]/chat", controls: ["Conversa", "Adicionar", "Registrar pagamento", "Com quem?", "Você pagou", "Tudo", "Metade", "Outro", "Registrar <valor>"] },
      { route: "/app/groups/[id]/chat", controls: ["Conversa", "Pagar <valor>", "Cobrar <valor>", "<pessoa>", "Registrar pagamento"] },
    ],
    proofs: [
      synthetic("settlement-flow", "debtor sees the pay row on the group balances"),
      synthetic("settlement-flow", "creditor sees a charge row and can record the receipt"),
      synthetic("group-register-payment", "records a payment from group chat without a bill and moves the balance"),
      synthetic("group-register-payment", "settles with the counterparty picked from the avatars, not the preselected one"),
      vitest("src/settlements/ui/pay/group-register-payment-sheet.test.tsx", "starts at what is owed to the person and stops at all the payer owes in the group"),
      ambient("web.spec.ts", "bot_ana spends and settles through the app"),
      ambient("troupe.ambient.test.ts", "records one settlement"),
    ],
  },
  {
    id: "settlements.shared-comprovante",
    name: "Registrar um Pix pelo comprovante compartilhado",
    area: "settlements",
    reach: [
      { route: "/app/share", controls: ["Eu mandei um Pix para…", "<pessoa>", "Tudo", "Metade", "Outro", "Registrar <valor>"] },
      { route: "/app/share", controls: ["Eu recebi um Pix de…", "Outra pessoa", "<pessoa>", "Registrar <valor>"] },
      { route: "/app/share", controls: ["Eu mandei um Pix para…", "Não, eu recebi"] },
    ],
    proofs: [
      synthetic("shared-image", "registers the Pix of a comprovante shared by the bank's app"),
      vitest("src/app/app/share/page.test.tsx", "registers a Pix I sent, says so and leaves the device"),
      vitest("src/app/app/share/page.test.tsx", "registers a Pix I got, from someone in the group or from a guest"),
      vitest("src/app/app/share/page.test.tsx", "goes to the other side in one tap, and back to the question from there"),
      vitest("src/settlements/domain/pix-people.test.ts", "puts first who I just copied a Pix from, once, and only for a Pix I sent"),
      acceptance("Scenario 7: Image Shared from Another App"),
    ],
  },
  {
    id: "settlements.pay-bill",
    name: "Pagar uma conta pela página dela",
    area: "settlements",
    reach: [
      {
        route: "/app/bill/[id]",
        controls: ["Perfil", "Minhas contas", "<conta>", "Pagar <valor> pra <pessoa>", "Cobrar <valor> de <pessoa>", "Cobrar de <número> pessoas", "Cobrar de quem?", "Acertar no grupo", "Já paguei", "Já recebi"],
      },
      { route: "/room/[roomId]", controls: ["Pagar <valor> pra <pessoa>", "Cobrar <valor> de <pessoa>", "Acertar no grupo", "Já paguei", "Ver conta"] },
    ],
    proofs: [
      synthetic("bill-payment", "the debtor pays each bill's own amount from its page"),
      synthetic("bill-payment", "a bill reads paid on every device and offers the button again after an undo"),
      synthetic("bill-payment", "a bill paid in two halves reads paid after the second"),
      vitest("src/settlements/domain/bill-payment.test.ts", "sends to the group when less than the bill part is open"),
      vitest("src/settlements/ui/pay/bill-payment.test.tsx", "asks who to charge and limits the charge to that person's part"),
      vitest("src/settlements/ui/pay/pix-qr-modal.test.tsx", "offers and records no more than the bill limit when more is open"),
      vitest("src/shell/ui/room-page/room-finished.test.tsx", "offers somebody with an account who owes to pay their part"),
      vitest("src/shell/ui/room-page/room-finished.test.tsx", "offers nothing to a guest without an account"),
    ],
  },
  {
    id: "settlements.pix-pay",
    name: "Pagar via Pix com QR code ou copia e cola",
    area: "settlements",
    reach: [
      { route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Saldos", "Pagar <pessoa>", "Tudo", "Metade", "Outro", "Copiar Pix de <valor>", "Mostrar QR code", "Já paguei"] },
      { route: "/app", controls: ["Início", "<pessoa>", "Pagar via Pix", "Pagou <valor> pra <pessoa>?"] },
    ],
    proofs: [
      synthetic("settlement-flow", "debtor opens the Pix QR code from the pay row"),
      synthetic("settlement-flow", "a copied Pix waits on Início until the person says it was paid"),
      synthetic("pix-dialog-compact", "keeps the pay-mode actions reachable on a short screen"),
      vitest("src/shared/device/use-wake-lock.test.tsx", "holds the screen while the code is open and lets go on close"),
      vitest("src/store/app-store.durability.test.ts", "keeps a copied Pix amount sealed through an app restart"),
      vitest("src/settlements/ui/pay/pix-qr-modal.test.tsx", "shows the recipient missing-key card with an out-of-band register CTA"),
      vitest("src/settlements/application/pix-keys.vault.integration.test.ts", "publishes a group-epoch ciphertext another accepted member opens"),
    ],
  },
  {
    id: "settlements.open-bank",
    name: "Abrir o app do banco depois de copiar o Pix",
    area: "settlements",
    reach: [
      { route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Saldos", "Pagar <pessoa>", "Copiar Pix de <valor>", "Abrir banco", "<banco>", "Abrir <banco>", "Trocar"] },
    ],
    proofs: [
      synthetic("settlement-flow", "a copied Pix opens the person's bank and asks if it was paid on the way back"),
      vitest("src/settlements/ui/pay/pix-qr-modal.test.tsx", "opens the bank only after copying and remembers it on this phone"),
      vitest("src/settlements/ui/pay/pix-qr-modal.test.tsx", "asks to copy again when the debt shrinks after the copy"),
    ],
  },
  {
    id: "settlements.charge",
    name: "Cobrar alguém via Pix",
    area: "settlements",
    reach: [{ route: "/app", controls: ["Início", "<pessoa>", "Cobrar via Pix", "Mudar valor", "Tudo", "Metade", "Outro", "Já recebi"] }],
    proofs: [
      synthetic("pix-dialog-compact", "keeps the footer reachable and labels amount shortcuts"),
      synthetic("pix-dialog-compact", "keeps the counterparty and editable amount visible on a short screen"),
      synthetic("home-quick-charge", "a charge can be slid to and typed as an exact amount"),
    ],
  },
  {
    id: "settlements.quick-charge",
    name: "Cobrança rápida via Pix",
    area: "settlements",
    reach: [{ route: "/app", controls: ["Início", "Cobrar rápido", "Adicionar R$20", "Gerar QR", "Copiar código", "Já recebi"] }],
    proofs: [
      synthetic("home-quick-charge", "quick charge is a top-level home action gated on a Pix key"),
      synthetic("home-quick-charge", "the charge stays clear of its button and fits without scrolling once the QR appears"),
      synthetic("quick-charge-compact", "keeps amount, description and generation reachable in a short viewport"),
      vitest("src/settlements/ui/charge/quick-charge-modal.test.tsx", "generates QR code and upserts recorded charge into store"),
    ],
  },
  {
    id: "settlements.charge-history",
    name: "Histórico de cobranças",
    area: "settlements",
    reach: [
      { route: "/app/bills", controls: ["Perfil", "Minhas contas", "Cobranças"] },
      { route: "/app/charges", controls: [] },
    ],
    proofs: [
      synthetic("bills-and-charges", "bills list shows seeded bills, filters by title, and switches tabs"),
      synthetic("bills-and-charges", "charges page shows the empty state for a fresh user"),
    ],
  },
  {
    id: "settlements.nudge",
    name: "Lembrar quem te deve",
    area: "settlements",
    reach: [{ route: "/app", controls: ["Início", "<pessoa>", "Lembrar"] }],
    proofs: [
      synthetic("nudge-feedback", "settles on a disabled Lembrete enviado after one tap"),
      vitest("src/app/api/notify/route.integration.test.ts", "pushes a nudge to an archived accepted member as the only target"),
    ],
  },
  {
    id: "settlements.void",
    name: "Desfazer pagamento",
    area: "settlements",
    reach: [{ route: "/app/activity", controls: ["Início", "Notificações", "Ver atividade", "<pagamento>", "Desfazer pagamento", "Desfazer"] }],
    proofs: [
      synthetic("settlement-void", "payer undoes a recorded payment and the group debt comes back"),
      vitest("src/settlements/ui/balances/void-settlement-dialog.test.tsx", "calls onSkipFutureConfirmations before onConfirm when checkbox is checked"),
      vitest("src/app/app/settings/page.test.tsx", "persists turning off the void-settlement confirmation for the signed-in user"),
    ],
  },
  {
    id: "conversations.list",
    name: "Lista de conversas",
    area: "conversations",
    reach: [{ route: "/app/conversations", controls: ["Conversas"] }],
    proofs: [
      synthetic("dm-conversation-list", "shows the empty state when the user has no conversations"),
      synthetic("dm-conversation-list", "lists accepted conversations once with their latest message"),
      synthetic("dm-nav-and-deep-link", "bottom nav has a Conversations tab and no Bills tab"),
      synthetic("dm-nav-and-deep-link", "clicking the Conversations tab switches at once and shows its skeleton until the list loads"),
      vitest("src/conversations/ui/list/conversations-list-content.test.tsx", "watches a DM once the viewer accepts it"),
    ],
  },
  {
    id: "conversations.archive",
    name: "Arquivar uma conversa",
    area: "conversations",
    reach: [{ route: "/app/conversations/[counterpartyId]", controls: ["Conversas", "<pessoa>", "Mais opções", "Arquivar conversa", "Desarquivar conversa"] }],
    proofs: [
      vitest("src/shell/ui/person-page/conversation-archive-button.test.tsx", "archives a settled conversation"),
      vitest("src/shell/ui/person-page/conversation-archive-button.test.tsx", "asks to settle first while money is open"),
    ],
  },
  {
    id: "conversations.start",
    name: "Começar uma conversa com alguém",
    area: "conversations",
    reach: [
      { route: "/app/conversations/[counterpartyId]", controls: ["Início", "<pessoa>", "Abrir conversa"] },
      { route: "/u/[handle]", controls: ["Mandar mensagem"] },
      { route: "/app/people/[userId]", controls: ["Mensagem"] },
    ],
    proofs: [
      synthetic("dm-auto-creation", "opening a conversation creates one DM with a canonical user pair"),
      synthetic("dm-auto-creation", "idempotent — repeated opens return the same DM group"),
      synthetic("dm-nav-and-deep-link", "a regular-group debt card navigates and creates a DM with the counterparty"),
      vitest("src/shell/ui/person-page/public-person.test.tsx", "opens the conversation, creating it when there is none"),
    ],
  },
  {
    id: "conversations.consent",
    name: "Aceitar ou recusar uma conversa nova",
    area: "conversations",
    reach: [{ route: "/app/conversations/[counterpartyId]", controls: ["Conversas", "<pessoa>", "Aceitar", "Recusar", "Recusar convite"] }],
    proofs: [
      synthetic("dm-consent", "initiator sees an awaiting-acceptance conversation without payment affordances"),
      synthetic("dm-consent", "invitee sees only the invitation, never messages or money"),
      synthetic("dm-consent", "accepting makes the conversation usable for both sides"),
      synthetic("dm-consent", "declining removes the conversation from the invitee's list"),
      synthetic("dm-consent", "opens the selected closed conversation even after the pair starts a new one"),
    ],
  },
  {
    id: "conversations.messages",
    name: "Mensagens na conversa",
    area: "conversations",
    reach: [{ route: "/app/conversations/[counterpartyId]", controls: ["Conversas", "<pessoa>", "Mensagem", "Enviar mensagem"] }],
    proofs: [
      synthetic("dm-text-message", "shows a sent text message in the sender's thread"),
      synthetic("dm-text-message", "delivers a message to the counterparty over realtime"),
      synthetic("dm-text-message", "does not send a message that is empty or whitespace only"),
      synthetic("dm-text-message", "loads pre-existing messages when the thread opens"),
      vitest("src/shell/ui/conversation-page/conversation-page-client.test.tsx", "timeline merges messages and events by createdAt"),
    ],
  },
  {
    id: "conversations.split",
    name: "Dividir uma conta na conversa",
    area: "conversations",
    reach: [
      { route: "/app/conversations/[counterpartyId]", controls: ["Conversas", "<pessoa>", "Adicionar", "Dividir conta", "Nome da conta", "Valor total", "Quem pagou?"] },
      { route: "/app/groups/[id]/chat", controls: ["Conversa", "Adicionar", "Dividir conta", "Nome da conta", "Valor total", "Quem pagou?"] },
    ],
    proofs: [
      synthetic("dm-split-sheet-close", "a saved split closes the form"),
      synthetic("group-chat", "splits a bill between some of the group from its chat"),
      synthetic("dm-split-sheet-close", "Cancelar on a filled form asks before discarding and closes when accepted"),
      synthetic("dm-first-expense", "wizard creates expense and its event appears in thread"),
      synthetic("dm-first-expense", "both users see the expense event via fresh page load"),
      vitest("src/conversations/application/quick-expense-attempts.test.ts", "does not send twice while a request is in flight"),
    ],
  },
  {
    id: "conversations.ai-draft",
    name: "Registrar conta escrevendo para a IA",
    area: "conversations",
    reach: [{ route: "/app/conversations/[counterpartyId]", controls: ["Conversas", "<pessoa>", "Adicionar", "Conta com IA", "Descrever conta com IA", "Editar"] }],
    proofs: [
      synthetic("dm-ai-parse", "submitting in AI mode with a mocked parse shows the draft card"),
      synthetic("dm-ai-parse", "the Edit button navigates to the wizard with prefilled parameters"),
      synthetic("dm-ai-parse", "the Confirm button creates the expense via confirmChatDraft"),
      vitest("src/app/api/chat/parse/route.test.ts", "returns 200 with parsed result on success"),
      acceptance("Scenario 5: AI / OCR Provider Results Reviewed Before Saving"),
    ],
  },
  {
    id: "conversations.settle",
    name: "Pagar ou cobrar dentro da conversa",
    area: "conversations",
    reach: [{ route: "/app/conversations/[counterpartyId]", controls: ["Conversas", "<pessoa>", "Pagar <valor>", "Cobrar <valor>", "Registrar pagamento"] }],
    proofs: [
      synthetic("dm-settlement", "shows the Pay button when the user owes money"),
      synthetic("dm-settlement", "recording applies the payment to balances immediately"),
      synthetic("dm-settlement", "reconciles a committed payment after the first response is lost"),
      synthetic("dm-settlement", "creditor marks the payment as received and the balance clears"),
      synthetic("dm-settlement", "hides the payment button once the debt is fully settled"),
    ],
  },
  {
    id: "people.public-profile",
    name: "Perfil público pelo @",
    area: "people",
    reach: [{ route: "/u/[handle]", controls: ["Mandar mensagem", "Dividir uma conta"] }],
    proofs: [
      synthetic("public-profile", "shows name and handle, and every action leads somewhere real"),
      synthetic("profile-lookup", "searching by exact handle finds the profile through the route"),
      synthetic("profile-lookup", "an unknown handle is not found and leaks nothing"),
      synthetic("profile-lookup", "the browser cannot call the lookup RPC directly"),
      vitest("src/app/u/[handle]/page.test.tsx", "shows another signed-in person's page inside the app"),
    ],
  },
  {
    id: "people.person",
    name: "Saldo e grupos em comum com uma pessoa",
    area: "people",
    reach: [{ route: "/app/people/[userId]", controls: ["Grupos", "<grupo>", "Membros", "<pessoa>"] }],
    proofs: [
      vitest("src/shell/ui/person-page/person-profile.test.tsx", "never reads as settled before every shared group opens"),
      vitest("src/shell/ui/person-page/person-profile.test.tsx", "offers a retry for the groups that failed, without an amount"),
    ],
  },
  {
    id: "people.settle",
    name: "Pagar ou cobrar pela página da pessoa",
    area: "people",
    reach: [{ route: "/app/people/[userId]", controls: ["Grupos", "<grupo>", "Membros", "<pessoa>", "Pagar <valor>", "Cobrar <valor>"] }],
    proofs: [
      vitest("src/shell/ui/person-page/person-profile.test.tsx", "charges the one group with money open and records who paid whom"),
      vitest("src/shell/ui/person-page/person-profile.test.tsx", "asks which group to settle when money is open in more than one"),
    ],
  },
  {
    id: "people.first-bill",
    name: "Começar a dividir com alguém novo",
    area: "people",
    reach: [{ route: "/app/people/[userId]", controls: ["Dividir uma conta", "Mandar mensagem", "Convidar <pessoa> pra <grupo>"] }],
    proofs: [
      vitest("src/shell/ui/person-page/person-profile.test.tsx", "offers a first bill and the groups to join when nothing is shared yet"),
    ],
  },
  {
    id: "people.block",
    name: "Bloquear pessoa",
    area: "people",
    reach: [
      { route: "/app/people/[userId]", controls: ["Mais opções", "Bloquear pessoa", "Desbloquear pessoa"] },
      { route: "/u/[handle]", controls: ["Mais opções", "Bloquear pessoa", "Desbloquear pessoa"] },
    ],
    proofs: [
      synthetic("security-invite-links", "a user blocked by the group creator cannot enter through another member's link"),
      ambient("security.ambient.test.ts", "keeps a creator's block effective on side doors and uncapped settlements"),
      vitest("src/shell/ui/person-page/public-person.test.tsx", "blocks only after confirmation"),
      vitest("src/shell/ui/room-page/room-page-client.test.tsx", "replaces the invite with a dead end when the room refuses this account"),
      vitest("src/app/api/notify/blocking.integration.test.ts", "suppresses a queued pre-block event at dispatch while delivering to an allowed recipient"),
    ],
  },
  {
    id: "people.report",
    name: "Denunciar pessoa ou mensagem",
    area: "people",
    reach: [
      { route: "/app/people/[userId]", controls: ["Mais opções", "Denunciar pessoa"] },
      { route: "/u/[handle]", controls: ["Mais opções", "Denunciar pessoa"] },
      { route: "/app/groups/[id]/chat", controls: ["<mensagem>", "Denunciar mensagem"] },
    ],
    proofs: [
      vitest("src/conversations/ui/report/report-content-action.test.tsx", "requires a reason before submission and allows optional details"),
      vitest("src/conversations/ui/report/report-content-action.test.tsx", "opens reporting from the message menu and restores focus on close"),
      vitest("src/app/api/reports/route.integration.test.ts", "reports a person without a shared conversation or message evidence"),
    ],
  },
  {
    id: "profile.edit",
    name: "Editar nome e @",
    area: "profile",
    reach: [{ route: "/app/profile", controls: ["Perfil", "Editar perfil", "Nome", "Handle", "Pronto"] }],
    proofs: [
      vitest("src/app/app/profile/page.test.tsx", "saves the name when the person leaves the field, never while typing"),
      vitest("src/app/app/profile/page.test.tsx", "sends a handle only after finding out it is free"),
      vitest("src/app/app/profile/page.test.tsx", "keeps a taken handle on screen and stays open until it is solved"),
      synthetic("profile-edit", "the old name typed back after a lost answer is the one other people see"),
    ],
  },
  {
    id: "profile.pix-key",
    name: "Cadastrar ou trocar a chave Pix",
    area: "profile",
    reach: [{ route: "/app/profile", controls: ["Perfil", "Chave Pix", "Telefone", "Chave", "Colar", "Usar meu e-mail"] }],
    proofs: [
      synthetic("pix-key-dialog", "changing the key type keeps the dialog in place and saves the new key"),
      synthetic("pix-key-dialog", "another user's profile page never shows the key or its hint"),
      vitest("src/app/app/profile/page.test.tsx", "submits the phone key with a +55 prefix and shows the success toast"),
      vitest("src/settlements/application/pix-keys.vault.integration.test.ts", "re-shares the saved key to every accepted group after the save"),
    ],
  },
  {
    id: "profile.share",
    name: "Compartilhar meu perfil",
    area: "profile",
    reach: [
      { route: "/app/profile", controls: ["Perfil", "Compartilhar perfil", "Copiar link", "Mandar no WhatsApp"] },
      { route: "/app/conversations", controls: ["Conversas", "Nova conversa", "Compartilhar meu perfil", "Copiar link", "Mandar no WhatsApp"] },
    ],
    proofs: [
      vitest("src/app/app/profile/page.test.tsx", "opens ProfileShareModal when QR button is clicked"),
      vitest("src/account/ui/profile/profile-share-modal.test.tsx", "displays user name and handle"),
      vitest("src/conversations/ui/list/conversation-share-modal.test.tsx", "opens WhatsApp with the profile link"),
    ],
  },
  {
    id: "profile.dark-mode",
    name: "Modo escuro",
    area: "profile",
    reach: [{ route: "/app/profile", controls: ["Perfil", "Modo escuro"] }],
    proofs: [
      synthetic("theme-persistence", "boot honors the system scheme and an explicit choice survives reloads"),
      vitest("src/app/app/profile/page.test.tsx", "applies the dark class on <html> and stores the choice when switched on"),
    ],
  },
  {
    id: "profile.celebrations",
    name: "Comemorações",
    area: "profile",
    reach: [{ route: "/app/profile", controls: ["Perfil", "Comemorações"] }],
    proofs: [
      synthetic("celebrations", "the toast waits behind the payment dialog and plays once it closes"),
      synthetic("celebrations", "nothing animates when celebrations are switched off"),
      synthetic("celebrations", "the empty groups list plays its art"),
      synthetic("celebrations", "the empty groups list still works when its art cannot be downloaded"),
      synthetic("celebrations", "a first open without a connection shows the phone booth and recovers"),
      synthetic("celebrations", "the empty groups list art rests when animations are switched off"),
      vitest("src/app/app/profile/page.test.tsx", "turns celebrations off on <html> and stores the choice, then restores them"),
    ],
  },
  {
    id: "profile.sounds",
    name: "Sons",
    area: "profile",
    reach: [{ route: "/app/profile", controls: ["Perfil", "Sons"] }],
    proofs: [
      vitest("src/app/app/profile/page.test.tsx", "turns sounds off in the Android app and stores the choice, then restores them"),
      vitest("src/shared/ui/miniature.test.tsx", "plays its sound when the art lands, and only then"),
    ],
  },
  {
    id: "notifications.inbox",
    name: "Notificações no app",
    area: "notifications",
    reach: [{ route: "/app", controls: ["Início", "Notificações", "<notificação>", "Descartar", "Descartar todas"] }],
    proofs: [
      synthetic("notification-actions", "discarding a row removes it and the discard outlives a reload"),
      synthetic("notification-actions", "discarding all empties the preview and stays empty after reopening"),
      synthetic("notification-actions", "a full swipe discards the row"),
      synthetic("notification-actions", "a short swipe reveals Descartar and a touch on it discards the row"),
      vitest("src/shell/ui/activity/notifications-sheet.test.tsx", "discards a row: it leaves the preview and stops counting as unread"),
    ],
  },
  {
    id: "notifications.push",
    name: "Notificações push no celular",
    area: "notifications",
    reach: [
      { route: "/app", controls: ["Início", "Me avise", "Ativar"] },
      { route: "/app/groups/[id]", controls: ["Grupos", "<grupo>", "Me avise", "Ativar"] },
      { route: "/app/settings", controls: ["Perfil", "Notificações", "Receber neste aparelho", "Ativar"] },
    ],
    proofs: [
      vitest("src/shell/ui/home/prompt-row.test.tsx", "explains first and asks the phone only after Ativar"),
      vitest("src/shell/ui/home/prompt-row.test.tsx", "stays closed for 30 days across visits, then comes back"),
      vitest("src/app/app/settings/page.test.tsx", "explains what the notifications are for before the phone asks"),
      vitest("src/notifications/server/notify-user.test.ts", "sends to all valid web subscriptions"),
      vitest("src/notifications/infrastructure/service-worker.push.test.ts", "shows notification with JSON payload"),
      vitest("src/app/api/notify/route.integration.test.ts", "pushes a money event to an archived accepted member and leaves the archive in place"),
      acceptance("Scenario 6: Push Notification Delivery and Deep Linking"),
    ],
  },
  {
    id: "notifications.install",
    name: "Pôr o app na tela de início",
    area: "notifications",
    reach: [
      { route: "/app", controls: ["Início", "Instalar"] },
      { route: "/app/groups", controls: ["Grupos", "Instalar"] },
      { route: "/app/conversations", controls: ["Conversas", "Instalar"] },
      { route: "/app/profile", controls: ["Perfil", "Instalar no celular"] },
    ],
    proofs: [
      vitest("src/shell/ui/home/dashboard-content.test.tsx", "keeps install available before a bill and after the one-time hint"),
      vitest("src/shell/ui/frame/install-prompt.test.tsx", "opens install guide when no native prompt available"),
      vitest("src/shell/ui/frame/install-prompt.test.tsx", "opens the App Store from Safari on an iPhone"),
    ],
  },
  {
    id: "notifications.preferences",
    name: "Escolher quais notificações receber",
    area: "notifications",
    reach: [{ route: "/app/settings", controls: ["Perfil", "Configurações", "Contas", "Pagamentos", "Lembretes", "Grupos", "Mensagens"] }],
    proofs: [
      vitest("src/app/app/settings/page.test.tsx", "renders notification preference switches seeded from me"),
      vitest("src/app/app/settings/page.test.tsx", "sends a single-key delta, never the whole preference object"),
      vitest("src/app/app/settings/page.test.tsx", "restores only the toggled key and shows a toast when the save fails"),
      vitest("src/app/api/notify/route.integration.test.ts", "suppresses a money push to an archived member who turned expense notifications off"),
    ],
  },
  {
    id: "account.delete",
    name: "Excluir minha conta",
    area: "account",
    reach: [
      { route: "/app/settings", controls: ["Perfil", "Configurações", "Excluir sua conta do Dividimos", "Entendi e quero excluir minha conta do Dividimos.", "Excluir minha conta do Dividimos", "Excluir mesmo assim"] },
      { route: "/excluir-conta", controls: ["Entrar para excluir minha conta"] },
    ],
    proofs: [
      synthetic("account-deletion", "settles, deletes, wipes this device, and preserves another member's history"),
      synthetic("account-deletion", "warns about a group it cannot verify and deletes only after a second confirmation"),
      synthetic("account-deletion", "opens the public deletion page without auth and preserves the settings return link"),
      synthetic("account-deletion", "resumes a deletion whose application transaction already committed"),
      vitest("src/app/api/account/delete/route.integration.test.ts", "requires a session and a confirmation bound to the signed-in account"),
    ],
  },
  {
    id: "support.help",
    name: "Página de suporte",
    area: "support",
    reach: [
      { route: "/app/profile", controls: ["Perfil", "Suporte"] },
      { route: "/suporte", controls: ["Voltar", "<e-mail de contato>", "como excluir sua conta e o que é mantido"] },
    ],
    proofs: [],
  },
];

export const notFeatures: NotFeature[] = [
  { route: "/auth/continue", reason: "Server redirect after sign-in: sends an unfinished profile to onboarding and everyone else to the requested page. Nobody acts here; access.sign-in covers it." },
  { route: "/auth/popup", reason: "Google OAuth return page that finishes the sign-in and redirects. Nobody acts here; access.sign-in covers it." },
  { route: "/design", reason: "Component catalog for contributors: every reusable component as live examples. No product feature lives here." },
  { route: "/design/frame", reason: "Renders one catalog example alone, for the catalog's previews and the `test:design` layout checks. No product feature lives here." },
  { route: "/design/screen", reason: "Renders one app screen alone with sample data, for the flows and screens in the catalog and for `npm run preview`. No product feature lives here." },
  { route: "/manutencao", reason: "Maintenance notice the proxy and room page redirect to while FINANCIAL_MAINTENANCE=true closes the financial gate. Nothing to do on it." },
  { route: "/privacy", reason: "Static privacy policy, linked from the profile and the support page." },
  { route: "/terms", reason: "Static terms of use, linked from the profile and the support page." },
];
