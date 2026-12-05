<p align="center">
  <img src=".github/banner.svg" alt="Dividimos: quem divide, multiplica" width="100%" />
</p>

<p align="center">
  Lê a nota, cada um marca o que comeu, e a galera paga no Pix pelo app do banco.
</p>

<p align="center">
  <a href="https://www.dividimos.ai">Web</a> &middot;
  <a href="https://play.google.com/store/apps/details?id=ai.dividimos.app">Android (WIP)</a>
</p>

<p align="center">
  <a href="https://github.com/tprei/dividimos/actions/workflows/ci.yml"><img src="https://github.com/tprei/dividimos/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/tprei/dividimos/actions/workflows/android.yml"><img src="https://github.com/tprei/dividimos/actions/workflows/android.yml/badge.svg" alt="Android Build" /></a>
  <a href="https://vercel.com/tprei/dividimos"><img src="https://vercelbadge.vercel.app/api/tprei/dividimos" alt="Vercel" /></a>
</p>

---

O Splitwise virou pago. E mesmo quando era grátis, nunca entendeu o Brasil: não gera Pix, não lê cupom fiscal, não sabe o que é couvert, e cobra em dólar. A gente queria algo que funcionasse do jeito que a galera racha conta aqui: tira foto do cupom, cada um marca o que consumiu, o app gera o QR Code Pix e pronto.

Dividimos é código aberto, feito por quem racha conta pra quem racha conta. Sem assinatura, sem paywall, sem monetização em cima do seu Pix.

[Como funciona](#como-funciona) &middot; [Funcionalidades](#funcionalidades) &middot; [Como o saldo fecha](#como-o-saldo-fecha) &middot; [Arquitetura](#arquitetura) &middot; [Modelo de dados](#modelo-de-dados) &middot; [Desenvolvimento local](#desenvolvimento-local)

## Como funciona

<p align="center">
  <img src=".github/readme/how-it-works.svg" alt="Três passos: escaneie o cupom, cada um marca o que comeu, e cada pessoa paga sua parte com um QR Code Pix" width="100%" />
</p>

Não tem cupom? Dá pra falar a conta ou digitar do jeito que vier. A divisão pode ser feita por quem criou a conta, no wizard, ou por cada pessoa no próprio celular, numa sala de itens.

## Funcionalidades

### Entrada de dados

- **Foto do cupom.** A IA lê a foto do cupom fiscal ou da NFC-e impressa: itens, quantidade, preço unitário, total da linha e a taxa de serviço, quando ela vem impressa em percentual. O app confere a soma em centavos antes de abrir a revisão.
- **Por voz.** Em **Falar conta**, você diz "Uber com João, 25 reais" e recebe um rascunho editável. No Android usa o reconhecimento de fala nativo; no navegador, a Web Speech API.
- **Por texto, no chat.** O modo IA da conversa entende "pizza 80 com João" e monta a conta.
- **Dois tipos de conta.** **Valor único** (um total pra dividir: Uber, Airbnb, mercado) ou **Vários itens** (cada um paga o que consumiu).
- **Pessoas na conta.** Quem já divide grupos ou conversas com você aparece como sugestão recente, sem digitar o @. O campo **Nome ou @handle** filtra essas pessoas pelo nome, sem precisar de acento; um `@handle` exato busca alguém de fora. No mesmo campo, dá pra adicionar um convidado só pelo nome.
- **Contatos do celular.** Adicione gente direto da agenda no Android e nos navegadores com Contact Picker. Os contatos não saem do aparelho.

A permissão de IA é pedida no aparelho antes do primeiro uso — escanear nota, falar conta ou modo IA no chat — e fica salva por conta neste dispositivo; dá pra revogar em Configurações, e o servidor não exige essa permissão nas rotas de IA.

| Tipo | Passos do wizard |
|------|------------------|
| Valor único | Participantes &rarr; Valor e divisão &rarr; Quem pagou |
| Vários itens | Participantes &rarr; Itens &rarr; Quem consumiu &rarr; Quem pagou |

Participantes junta nome da conta, data, grupo e quem participa. Depois de escanear, a revisão da nota oferece **Dividir manualmente** (vai pro wizard de vários itens) ou **Criar sala de divisão**.

Na revisão, os ícones acompanham os itens e o total da linha fica separado da quantidade e do preço de cada unidade. Toque no item para editar: a quantidade fica ao lado do nome, e o campo **Valor total** continua sendo o total da linha.

### Sala de itens

A sala é o jeito de dividir um cupom sem passar o celular de mão em mão. O anfitrião escaneia, cria a sala e mostra o QR Code. Cada pessoa entra pelo próprio celular e marca o que consumiu.

- **Entra quem tem o link.** Quem tem conta entra com o próprio nome. Quem não tem digita um nome e vincula a conta depois. Cabem até 50 pessoas.
- **Na conversa direta também.** Escanear com uma DM selecionada cria a sala na conversa. Só vocês dois entram: o link ou QR recusa qualquer outra pessoa. Ao registrar, a conta entra na própria DM.
- **Convite que explica a sala.** Antes de entrar, a tela mostra em três passos como funciona: escolher o que consumiu, ver a parte calculada e acertar pelo Pix. Ela não mostra nada da sala antes de a pessoa entrar.
- **Frações de item.** Dá pra marcar o item inteiro, metade, um terço ou uma quantidade exata. Cada item mostra quanto ainda resta até a sala ficar com **Tudo com dono**.
- **O anfitrião divide junto.** Ao abrir um item, escolhe **Igual** para dividir entre todos ou só algumas pessoas, ou **Ajustar** para mudar proporções e unidades. Os anéis nos avatares mostram cada parte. **Salvar divisão** envia as mudanças de uma vez; se alguém mudar o item enquanto ele edita, **Atualizar** recarrega a divisão antes de salvar.
- **Ao vivo.** Cada marcação aparece pra todo mundo na hora.
- **O anfitrião fecha e registra.** Ele fecha a sala, revisa, escolhe quem pagou e registra a conta num grupo existente ou num grupo novo. Quem entrou com conta recebe convite pro grupo. Quem entrou sem conta vira convidado e pode reivindicar a parte depois.
- **Volta pra sala pela tela inicial.** **Suas salas** reúne as salas que você abriu e ainda não registrou e as salas abertas por outras pessoas nos seus grupos e conversas, da mais nova pra mais antiga. Cada linha mostra quem abriu, onde e quantos itens foram atribuídos; toque nela pra abrir. As suas salas fechadas aparecem como **Em revisão**. Vale também pra sala aberta fora de um grupo.
- **A sala acompanha a conta.** Depois de registrada, a conta mostra a sala em **Por item**, **Por pessoa** e **Histórico**, e edições na conta chegam em quem está com a sala aberta.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> open: anfitrião cria a sala
    open --> closed: tudo com dono
    closed --> finalized: anfitrião registra a conta
    open --> cancelled: anfitrião cancela
    finalized --> [*]
    cancelled --> [*]
```

### Divisão

- **Por item ou pela conta toda.** Igual, porcentagem (com sliders) ou valor fixo por pessoa.
- **Ajuste que se resolve.** Mudou a parte de alguém, o resto se redistribui. O centavo que sobra vai pros primeiros da lista.
- **Quantidade quebrada.** Até três casas decimais por item: 1,5 kg de picanha, meia pizza.
- **Vários pagadores.** Registre quem pagou quanto quando mais de uma pessoa cobriu a conta.
- **Taxa de serviço e couvert.** A taxa de serviço em percentual é distribuída na proporção do consumo. Taxas fixas, como couvert, são divididas igualmente.

### Liquidação

- **QR Code Pix.** BR Code EMV com Copia e Cola, montado no aparelho de quem paga com a chave que o cofre abriu. Dá pra pagar só uma parte.
- **Poucas transferências.** **Quem paga quem** cruza o maior devedor com o maior credor até zerar o grupo, com no máximo uma transferência a menos que o número de pessoas com saldo.
- **Registrar pagamento.** Quem pagou ou quem recebeu registra, e o saldo atualiza na hora. Errou? **Desfazer** no feed, no chat ou no detalhe do pagamento.
- **Lembrar.** Um toque manda um push pra quem te deve. Um lembrete por pessoa a cada 24h no grupo, e só se a dívida com você existir.
- **Cobrar rápido.** Cobrança Pix avulsa, sem grupo: digita o valor, compartilha o QR e marca **Pagamento recebido** quando cair. O histórico fica em **Cobranças**.

### Grupos, convites e convidados

- **Confirmação mútua.** Convide por `@handle`. A pessoa já pode entrar nas contas, mas só vê saldos e conversa do grupo depois de aceitar. Um grupo novo sai com no máximo 50 convites de uma vez.
- **Só quem tem perfil.** Só dá pra convidar, chamar ou colocar numa sala quem já completou o perfil. Quem entra numa sala antes disso entra como convidado.
- **Recusar não apaga conta.** Recusar um convite não apaga as contas dos outros: a sua parte vira um convidado com o seu nome e quem pagou pode editar ou mandar o link de claim. Se você aparece como quem pagou, a conta é anulada.
- **Link e QR de convite.** Um link ativo por grupo, com validade e limite de usos opcionais. No Android, o link abre direto no app. Um link sem chave ainda dá pra disparar no WhatsApp pra vários contatos de uma vez.
- **Convidados sem conta.** Coloque alguém na conta só pelo nome. Um link ou QR de claim guarda a parte até a pessoa criar conta, e aí o saldo passa pra ela.
- **Pagamento de convidado.** Se um convidado ainda não vinculado te pagou fora do app, registre em **Recebi do convidado**, nos saldos do grupo ou no início. O registro não movimenta dinheiro. Saldos congelados de ex-convidados continuam visíveis, sem ação de pagamento.
- **Entrar por um link com chave.** A chave sai da barra de endereço assim que o link abre. Se for preciso entrar, ela espera na mesma aba por até 30 minutos, só para voltar ao mesmo convite uma vez. Se trocar de conta ou o retorno falhar, reabra o link original.
- **Link com chave no WhatsApp.** Quando o link de convite ou de claim leva uma chave depois do `#`, a mensagem não passa pelo `wa.me` e não dá pra disparar em lote. No app do iPhone, o Dividimos tenta abrir o WhatsApp com a mensagem pronta. No navegador do celular, abre o compartilhamento do sistema. No app Android e no computador, copia a mensagem e pede pra abrir o WhatsApp sem texto, pra você colar.
- **Leitor de convite.** **Entrar em sala** abre um leitor que reconhece QR de sala, de grupo, de perfil e de convidado.
- **Página do grupo.** Avatar com emoji ou foto, **Gastos do grupo** com o total e a parte de cada um, e as abas **Saldos**, **Contas** e **Membros**.
- **Sair e remover.** Só sai do grupo quem está com saldo zerado. O criador remove membros, e quem foi removido não volta sozinho por link.
- **Arquivar só pra você.** Em **Grupos** e **Conversas**, deslize uma linha para a esquerda ou toque na pequena seta à direita para abrir suas ações e arquivar quando seu saldo estiver zerado. A seta também funciona pelo teclado; com movimento reduzido, as ações aparecem sem deslizar a linha. **Arquivadas** fica no topo da lista, mostra a quantidade e as conversas não lidas e abre na mesma página (`?view=archived`). Desarquive pela linha, pelo aviso no grupo ou pelas configurações, sem confirmação. Um novo saldo pendente traz o grupo de volta; mensagens não desarquivam.
- **Saldos de quem saiu.** Apagar, editar ou restaurar uma conta, ou desfazer um pagamento, é recusado quando mudaria o saldo de quem já saiu do grupo para outro valor diferente de zero. Para mexer nisso, convide a pessoa de volta, acertem com ela no grupo e ela sai de novo com saldo zerado. Recusar esse convite também só funciona com saldo zerado. Mudanças que levam o saldo dela a zero continuam permitidas. Saldos antigos desse tipo aparecem nos saldos do grupo e no início com o nome, o avatar e a indicação **saiu do grupo**, sem ações de Pix, pagamento ou lembrete.
- **Excluir grupo.** Só aparece para o criador quando ninguém tem saldo pendente e o grupo nunca compartilhou histórico financeiro. Depois disso, arquivar é o jeito de tirar o grupo da frente.
- **Bloquear pessoa.** Bloquear alguém corta o contato direto entre vocês: conversa 1-a-1 nova ou existente, convites de grupo novos, lembretes e push dessa pessoa param de chegar pra você, ela não pode te nomear numa sala de itens, e as mensagens dela nos grupos que vocês compartilham deixam de aparecer pra você. O bloqueio vale até você desbloquear; despesas, saldos e membros dos grupos que vocês dividem não mudam, e a outra pessoa não recebe aviso. Entre vocês, também param de valer um convite que já estava pendente, um link de convite de grupo criado por um dos dois e o resgate da parte de um convidado numa conta criada pelo outro; convites e links de outros membros continuam funcionando. Pelo link de uma sala, a pessoa bloqueada entra como convidada, sem vínculo com a conta. Recusas de conversa anteriores continuam valendo mesmo depois do desbloqueio. Bloqueie em **Bloquear pessoa** no perfil (`/u/<handle>`) e desbloqueie ali ou em Configurações > **Pessoas bloqueadas**. Enquanto você bloqueia alguém, o perfil dessa pessoa não mostra **Dividir uma conta** nem **Enviar mensagem**.

### Conversas

- **Conversas 1-a-1.** Mensagens diretas com o saldo entre vocês no topo e cards de sistema para contas e pagamentos. Conversa nova também precisa de aceite. Quem recusa uma conversa não recebe convite de novo da mesma pessoa até puxar a conversa.
- **Ações sem sair do chat.** **Nova cobrança** e **Dividir conta** (igual, % ou fixo) direto na conversa. O botão **Pagar** ou **Cobrar** abre o Pix com o saldo entre vocês e registra o pagamento.
- **Denunciar.** Mensagens de outras pessoas têm um menu com **Denunciar mensagem**; perfis têm **Denunciar pessoa**. A denúncia vai pra moderação e a pessoa denunciada não fica sabendo.
- **Perfil público.** `dividimos.ai/u/<handle>`, com QR Code pra compartilhar. Quem abre pode **Dividir uma conta** ou **Enviar mensagem**.

### Atividade e notificações

- **Feed de atividade.** Tudo que aconteceu nos seus grupos, agrupado por dia.
- **Push.** Web Push e notificação nativa (Android e iOS) para contas, pagamentos, lembretes e mudanças no grupo. Cada categoria liga e desliga nas configurações. No iOS, o token APNs vira um token FCM via Firebase Messaging antes de chegar ao servidor, que recebe o mesmo `{ token, channel: "fcm" }` do Android em `/api/push/subscribe`. Trocar de conta no aparelho destrói o token local (a linha do dono anterior para de receber); o registro da conta nova espera essa limpeza terminar e, se a exclusão do token FCM falhou, tenta de novo antes de pedir token novo. O consentimento é por conta e fica salvo antes de qualquer registro. O toque numa notificação só abre destinos conhecidos (`/app`, conta, conversa ou grupo). Enquanto o app não confirmou a sessão desta abertura, o destino fica guardado e abre quando a conta carrega, ou quando a leitura falha por outro motivo e os dados salvos continuam na tela; sem sessão, ele volta pelo login com `?next=`, e trocar de conta descarta o destino guardado.
- **Histórico de edições.** Cada edição de conta vira uma versão nova, com o resumo do que mudou. Excluir uma conta é reversível.
- **Busca.** Grupos e contas são buscados no aparelho; pessoas, também pelo `@handle` exato no servidor.

### Conta

- **Excluir a conta.** Em Configurações, “Excluir sua conta do Dividimos” abre um diálogo de consequências com confirmação explícita. Enquanto houver saldo em qualquer grupo, a exclusão é recusada e o app lista os grupos pra acertar. Confirmada, a conta é anonimizada, o acesso é encerrado e o aparelho é limpo; quem entrou com Apple também tem a autorização revogada na Apple ID antes do acesso cair. A página pública `dividimos.ai/excluir-conta` explica o passo a passo sem precisar entrar.

### App

- **Perfil no início.** O avatar fica no canto superior direito do cartão de saldo. Tocar nele abre seu perfil; **Compartilhar perfil** mostra o QR Code para outras pessoas abrirem seu perfil público.
- **Abre sem esperar a rede.** As telas leem um store local salvo em IndexedDB. O service worker serve o app do cache e mostra uma página offline quando não há conexão. A página offline (`public/offline.html`) é a mesma página do boteco do Android (`native-shell/offline.html`), só que "Tentar novamente" e a volta da conexão recarregam a página que a pessoa tentou abrir.
- **Troca de aba na hora.** Tocar numa aba da barra de navegação já marca a aba. Se a tela demora mais de 120 ms pra chegar (rede lenta ou instável), o esqueleto dela aparece no lugar da tela anterior até a rota carregar. Cada aba registra o seu esqueleto em `navItems` no `app-shell.tsx`.
- **PWA, Android e iOS.** Instalável no navegador. Os apps Android e iOS usam Capacitor e carregam o site hospedado em `https://www.dividimos.ai`. O Android tem login Google nativo, câmera, fala e contatos. O iOS tem login com a Apple e com o Google nativos, câmera e fala; a importação de contatos não existe no iOS.
- **Foto da notinha.** Ao cancelar a câmera nativa, uma nota ilustrada acompanha as opções **Tirar foto**, **Escolher da galeria** e **Voltar**. A mesma linguagem aparece na leitura e nos erros da câmera; no navegador, o enquadramento ocupa a tela e mantém galeria e captura no rodapé, respeitando a área segura do aparelho.
- **Tema.** Claro, escuro ou o do sistema.
- **Apresentação na primeira visita.** Quem abre `/auth` pela primeira vez no aparelho vê três slides animados (ler a notinha, marcar quem comeu o quê, cobrar por Pix) antes do login. Links com destino, como convites, e a volta de um login que falhou vão direto pro login. Em telas largas, a apresentação roda em loop ao lado do login.
- **Tour guiado.** Na primeira sessão, um tour apresenta **Seu saldo**, **Ações rápidas**, **Quem deve o quê** e a navegação.
- **Bots verificados.** Contas de plataforma ganham o selo **Bot verificado**, e grupos só de bots ganham selo dourado. Só o servidor liga essa marca.

### Segurança

- **Servidor passivo.** O servidor guarda, ordena e entrega bytes cifrados; ele não abre dinheiro, nomes de grupo, fotos, conversas, salas, cobranças rápidas nem chaves Pix. Ele ainda vê quem está em qual grupo, quando cada coisa acontece, o tipo de evento e o tamanho de cada cifra (que dá uma ideia do tamanho do texto ou do número de dígitos de um valor). O modelo supõe um servidor que segue o protocolo; um aparelho com as chaves da conta é confiável.
- **Chave Pix no cofre do aparelho.** A chave vive no aparelho e só sai dele como cifra: o cofre sela pra sua conta (`users.pix_ct`, aberta só pela sua chave de conta) e pra cada grupo na época vigente (`group_member_pix`). O servidor guarda os bytes, nunca a chave, e a versão mascarada que aparece na tela é derivada no aparelho. No servidor, AES-256-GCM fica pros segredos dele mesmo: inscrições de push e o token de revogação do Entrar com Apple (que só serve pra revogar a autorização na exclusão da conta).
- **Chave de grupo só na época certa.** A cópia da chave Pix de cada membro fica selada na época atual do keyring do grupo; o servidor só entrega o cifrado a quem é membro aceito, e a rotação de época invalida as cópias antigas. Compartilhar a chave com o grupo é decisão do próprio aparelho (`put_group_pix`), e o QR de pagamento sai no aparelho de quem paga, com o valor exato da transferência.
- **Acesso só via RPC.** RLS habilitado em todas as tabelas, sem políticas e sem grants para `anon`/`authenticated`. O navegador só chama funções `SECURITY DEFINER`, que checam membership (ou o token da sala, pra quem entrou sem conta). Só as rotas do servidor usam a service role.
- **Sem enumeração.** Usuários são encontrados só por `@handle` exato, por uma rota do servidor com rate limit. Alguns @ oficiais (suporte, admin, dividimos...), parecidos com eles (pix1, the_admin...) e nomes com esses termos no meio não estão disponíveis: tentar usar um deles no perfil devolve "Esse @ já está em uso.", e quem já tem um desses continua com ele. O @ automático de quem entra vem do nome, não do e-mail; se o nome já estiver em uso, entra um sufixo aleatório.
- **Bloqueio sem exposição.** Uma ação que o bloqueio recusa falha com o mesmo erro genérico das outras recusas, sem revelar a direção do bloqueio; erros de estado (já é membro, sem dívida) continuam aparecendo como sempre. A lista de bloqueados só é legível pelo próprio autor do bloqueio; os mensageiros internos de contato e de elegibilidade de push não podem ser chamados pelo navegador.
- **Tokens guardados como hash.** Os tokens de claim, de entrada na sala e de membro da sala ficam no banco só como SHA-256. Claim e entrada valem 7 dias; o de membro vale 30 dias e renova com o uso.
- **Rate limit que falha fechado.** Contadores no Postgres limitam IA, push, denúncias, credencial Apple e busca por usuário. Se o limitador cai, a rota responde 503 em vez de liberar.
- **Limite por pessoa nas trocas de chave.** Quando a ação exige uma nova chave de grupo, cada pessoa pode sair de grupos ou remover participantes até 12 vezes em 24 horas. Recusar convites ou descartá-los ao bloquear alguém tem um limite separado de 12. Bloquear continua funcionando depois do limite; o convite que ficou pendente não pode ser aceito enquanto houver bloqueio.
- **Conta excluída não volta.** Depois que a exclusão da conta grava o marcador, qualquer RPC comum dessa identidade falha com `account_deleted`, o registro de push não recria inscrição para o perfil apagado — nem disputando com a própria exclusão em transação — e uma conta apagada não registra credencial Apple nova.
- **Textos legais junto com o código.** A Política de Privacidade fica em `src/app/privacy/page.tsx` (`/privacy`), os Termos de Uso em `src/app/terms/page.tsx` (`/terms`) e as instruções públicas de exclusão em `/excluir-conta`. Mudou o que sai do aparelho, um provedor, uma permissão, o consentimento, a retenção ou a exclusão de dados? Atualize esses textos e a declaração Data safety do Google Play no mesmo PR. O aviso de aceite no login fica em `src/app/auth/auth-panel.tsx`.

## Como o saldo fecha

O banco guarda os fatos financeiros cifrados e assinados — nunca saldos. Cada aparelho confere as assinaturas e dobra os fatos na própria projeção.

```mermaid
flowchart LR
    subgraph fatos[Fatos cifrados no banco]
        ev["ledger_expense_versions<br/>money_ct e content_ct assinados"]
        st["ledger_settlements<br/>pagamentos e voids assinados"]
        mf["ledger_membership_facts<br/>entrou, aceitou, saiu"]
    end
    dev{{"Aparelho de quem lê<br/>confere assinatura e cadeia,<br/>dobra em src/lib/ledger/facts"}}
    proj[("Projeção por espectador<br/>saldos e transferências")]
    pix["QR Pix montado no aparelho"]
    ev --> dev
    st --> dev
    mf --> dev
    dev --> proj --> pix
```

- **Fatos.** `ledger_expense_versions` (uma linha por edição: `money_ct` com o dinheiro, `content_ct` com itens e partes, assinatura do autor e cadeia de hashes) e `ledger_settlements` (pagamento e anulação, cada um assinado). `ledger_membership_facts` e `ledger_guests` completam o quadro: entrada, aceite e saída viram fato, e convidado carrega saldo até o claim. Nada mais é fato financeiro — e nada disso abre no servidor: ele confere dono, época, sequência e tamanho dos bytes, nunca valores.
- **Projeção no aparelho.** Não existe tabela de saldo. Cada aparelho busca a página de fatos (`get_ledger_since`), confere assinatura e cadeia, e dobra tudo em `src/lib/ledger/facts/fold.ts` numa projeção por espectador: saldos em centavos exatos, rede de dívidas, histórico. Quem saiu continua no dobramento, com a dívida congelada de quando saiu.
- **Transferências saem na leitura, no aparelho.** `transfersFromBalances` em TypeScript (`src/lib/ledger/transfers.ts`) roda o pareamento guloso de dois ponteiros sobre os saldos dobrados, com propriedades e suites de integração próprias.
- **Conteúdo sob demanda.** Os detalhes de conta vêm de páginas de conteúdo (`get_expense_contents`) que o aparelho guarda em cache por versão e decifra só quando você abre. Quem ainda não tem a chave da época — entrou agora, sessão restaurada num aparelho novo — vê a conta travada (metadata e bytes em cache) até as wraps do grupo ou o backup da conta chegarem.
- **Chaves e recuperação.** A chave da conta mora no aparelho; as wraps pra outros aparelhos e as cópias do grupo ficam no keyring (`keyring_wraps`), com provas de época verificáveis (`get_group_keyring_state`). Aparelho novo recupera a chave por aprovação de outro aparelho (`device_approval_requests`) ou pelo backup cifrado da conta (`account_key_backups`); uma rotação de época invalida wraps e cópias Pix antigas.

#### Exemplo

Jantar de R$ 350. Carlos pagou R$ 200, Bia pagou R$ 150, e cinco pessoas consumiram.

| Pessoa | Pagou | Consumiu | Saldo |
|--------|------:|---------:|--------------------:|
| Carlos | 200 | 50 | +150 (recebe) |
| Bia | 150 | 70 | +80 (recebe) |
| Dan | 0 | 90 | -90 (deve) |
| Ana | 0 | 80 | -80 (deve) |
| Eva | 0 | 60 | -60 (deve) |

Sem simplificar, cada consumidor deve a cada pagador na proporção do que ele pagou (57% Carlos, 43% Bia). Isso dá 8 dívidas cruzadas, incluindo Carlos e Bia devendo um pro outro. O saldo de cada um é só o que pagou menos o que consumiu, então essas dívidas cruzadas nunca viram linha no banco.

Na leitura, o pareamento ordena devedores e credores uma vez e cruza o maior devedor com o maior credor:

1. Dan (-90) paga R$ 90 a Carlos (+150). Carlos fica com +60.
2. Ana (-80) paga R$ 60 a Carlos. Carlos zera, Ana fica com -20.
3. Ana paga R$ 20 a Bia (+80). Bia fica com +60.
4. Eva (-60) paga R$ 60 a Bia. Todo mundo zera.

```mermaid
graph LR
    D[Dan] -->|R$ 90| C[Carlos]
    A[Ana] -->|R$ 60| C
    A -->|R$ 20| B[Bia]
    E[Eva] -->|R$ 60| B
```

**8 dívidas cruzadas viram 4 Pix.** Cada transferência abre um QR Code com o valor certo, montado no aparelho de quem paga a partir dos saldos dobrados.

## Arquitetura

```mermaid
flowchart TB
    telas["Telas<br/>React"] -->|ações| sync["src/lib/sync<br/>bootstrap, refresh, mutations"]
    telas -.->|lê| store[("Store local<br/>Zustand + IndexedDB")]
    sync -->|grava| store
    sync -->|fetch| api["Vercel: rotas de API<br/>IA, push, avatar, busca por handle"]
    sync -->|"rpc()"| rpc["Supabase: RPCs SECURITY DEFINER<br/>checam membership"]
    sync -.->|assina tópicos privados| rt["Supabase Realtime<br/>group: user: assignment:"]
    api -->|service role| pg[("Postgres<br/>fatos cifrados, keyrings, group_events")]
    rpc --> pg
    pg -->|realtime.send| rt
    api --> ext["Gemini, Web Push e FCM"]
```

- **Local-first.** Telas leem o store (`src/stores/app-store.ts`) e nunca chamam o Supabase. Toda a rede mora em `src/lib/sync/`: um snapshot no login (`bootstrap_ledger`), mutations otimistas que desfazem por entrada se o RPC falhar, e `refreshGroup` pra reconciliar.
- **O banco decide.** Membership, posse, época, sequência e concorrência (`expected_version_no`, `stale_version`) ficam nos RPCs, que guardam os bytes cifrados como vieram: valores e conteúdo só abrem no aparelho. As rotas de API do Next.js existem só pro que precisa de segredo: Gemini, push, avatar e busca por `@handle`.
- **O banco avisa.** Os RPCs chamam `realtime.send` em tópicos privados. Nenhuma tabela está na publicação do Realtime. A autorização do tópico é checada na entrada do socket, não a cada evento: depois de remover um membro, o socket antigo pode continuar conectado. Por isso os tópicos do grupo não levam mensagens nem resumos de salas; os RPCs enviam esses dados só aos tópicos individuais dos membros aceitos no momento da escrita.

| Tópico | Eventos | Quem escuta e o que faz |
|--------|---------|-------------------------|
| `group:<id>` | `ledger`, `chat_activity` | Membros aceitos na entrada do socket. Dispara um `refreshGroup`; no `ledger`, só se a `ledger_version` ou o evento for novo. Sem conteúdo de chat ou de sala. |
| `user:<id>` | `membership`, `message`, `assignment_room`, `blocks_changed` | O próprio usuário. Convite ou DM novo dispara um novo bootstrap; bloquear ou desbloquear em outro aparelho também, pra atualizar a lista de bloqueados. Mensagens entram na conversa aberta, resumos de salas entram no store; na reconexão, o cliente reconcilia conversas abertas e salas. Os RPCs só enviam o conteúdo aos membros aceitos. |
| `assignment:<sala>:<chave>` | `assignment`, `access_changed` | Quem tem o link da sala, com ou sem conta. A chave é aleatória e troca quando alguém é removido. Refaz a leitura da sala quando a `revision` sobe. |

- **Notificações.** Todo RPC financeiro ou de membros grava uma linha em `group_events`. Ela alimenta o feed, os cards do chat e o push: o cliente que agiu manda o id pra `/api/notify`, que reivindica a linha uma vez (`notified_at`) e dispara Web Push (VAPID) e FCM respeitando as categorias de cada pessoa. Convite de conversa entra no mesmo caminho: `getOrCreateDm` manda o `member_invited` da DM nova pra `/api/notify`, e o convidado recebe `quer conversar com você` (categoria Grupos).
- **IA.** `/api/receipt/ocr`, `/api/voice/parse` e `/api/chat/parse` chamam Gemini 2.5 Flash-Lite com saída em JSON Schema. O texto do usuário entra delimitado como dado, e o resultado passa pelos mesmos decoders de dinheiro do resto do app antes de virar rascunho.
- **Ícones dos itens.** Na mesma chamada do cupom, o Gemini escolhe pra cada item uma das chaves conhecidas de `ITEM_ICON_HINTS` em `src/lib/item-icons.ts` (cerveja, pizza, coxinha...). O banco não fecha a lista: aceita qualquer chave no formato `^[a-z][a-z0-9_]{0,31}$` e a guarda sem alterar, e o cliente só mostra imagem pras chaves que conhece, deixando as outras em branco. Por isso adicionar um ícone é incluir a chave e a dica em `ITEM_ICON_HINTS` e o arquivo `public/item-icons/<chave>.svg`, sem migration. O `icon` é opcional no item do `payload` e em `assignment_room_items`; item sem chave também fica sem ícone.

## Modelo de dados

São 33 tabelas no schema `public`, todas com RLS e sem acesso direto. Os diagramas mostram as colunas que importam pra entender o domínio. O schema completo está em `supabase/migrations/` e os tipos gerados em `src/types/database.ts`.

#### Pessoas, grupos e convites

Conversas 1-a-1 são linhas de `groups` com `kind = 'dm'` e o par `(dm_user_a, dm_user_b)` único. Por isso chat, eventos e saldos funcionam igual em grupo e em DM.

```mermaid
erDiagram
    users ||--o{ group_members : "participa"
    groups ||--o{ group_members : "tem"
    groups ||--o{ group_invite_links : "um link ativo"
    groups ||--o{ group_member_exclusions : "removidos"

    users {
        uuid id PK "auth.users"
        text handle UK "exato, sem busca"
        bytea pix_ct "cofre Pix selado"
        bool is_bot
    }
    groups {
        uuid id PK
        group_kind kind "group ou dm"
        uuid creator_id FK
        uuid dm_user_a FK "só em DM"
        uuid dm_user_b FK "só em DM"
        text avatar_emoji "ou avatar_photo_id"
    }
    group_members {
        uuid group_id PK, FK
        uuid user_id PK, FK
        member_status status "invited ou accepted"
    }
    group_invite_links {
        uuid id PK
        uuid group_id FK
        text token UK
        bool is_active
        timestamptz expires_at
        int max_uses
    }
    group_member_exclusions {
        uuid group_id PK, FK
        uuid user_id PK, FK
        uuid excluded_by FK
    }
```

#### Chaves, épocas e cofre Pix

```mermaid
erDiagram
    users ||--o{ account_keys : "gerações de chave"
    users ||--o{ account_devices : "aparelhos"
    users ||--o{ account_key_backups : "backups cifrados"
    users ||--o{ device_approval_requests : "aprovação de aparelho novo"
    groups ||--o{ group_epochs : "épocas"
    group_epochs ||--o{ keyring_wraps : "chave da época selada por membro"
    group_epochs ||--o{ group_member_pix : "cópia Pix da época"

    account_keys {
        uuid user_id PK, FK
        int generation PK
        bytea identity_public_key "32 bytes"
        bytea encryption_public_key "32 bytes"
        bytea endorsement "64 bytes"
        timestamptz superseded_at "nulo na geração ativa"
    }
    group_epochs {
        uuid group_id PK, FK
        int epoch PK
        int creator_generation "geração de quem criou"
        bytea commitment "prova da época"
        bytea signature "prova da época"
    }
    keyring_wraps {
        uuid group_id PK, FK
        int epoch PK
        uuid recipient_id PK, FK
        int recipient_generation PK
        bytea sealed "chave da época pra chave do membro"
    }
    group_member_pix {
        uuid group_id PK, FK
        uuid user_id PK, FK
        int epoch PK "época da cópia"
        bytea ct "chave Pix cifrada"
    }
    device_approval_requests {
        uuid id PK
        uuid user_id FK
        text device_label
        bytea sealed_bundle "chave selada na aprovação"
    }
    account_key_backups {
        uuid id PK
        uuid user_id FK
        int generation FK
        bytea sealed_bundle "backup da chave de conta"
    }
```

#### Dinheiro: fatos cifrados

```mermaid
erDiagram
    groups ||--o{ ledger_expenses : "contém"
    ledger_expenses ||--|{ ledger_expense_versions : "versões"
    ledger_expenses ||--o{ ledger_guests : "convidados"
    groups ||--o{ ledger_settlements : "pagamentos"
    groups ||--o{ ledger_membership_facts : "entrada e saída"

    groups {
        uuid id PK
        group_kind kind "group ou dm"
        integer current_epoch "época do keyring"
        bigint ledger_version "sobe a cada fato"
    }
    ledger_expenses {
        uuid id PK
        uuid client_id UK "idempotência; o id da sala"
        uuid group_id FK
        uuid creator_id FK
        expense_status status "active ou deleted"
        int current_version_no
        bytea receipt_digest "hash do cupom, sem o texto"
    }
    ledger_expense_versions {
        uuid expense_id PK, FK
        int version_no PK
        bigint seq UK "ordem do fato no grupo"
        uuid author_id FK
        int epoch "época que cifrou"
        expense_status lifecycle
        uuid[] participant_user_ids "1 a 50"
        bytea money_ct "valores cifrados"
        bytea content_ct "itens e partes cifrados"
        bytea signature "64 bytes, do aparelho do autor"
        bytea prev_hash "cadeia de versões"
    }
    ledger_guests {
        uuid id PK
        uuid group_id FK
        uuid created_in_expense_id FK
        uuid claimed_by FK "nulo até o claim"
        bigint claimed_seq
    }
    ledger_settlements {
        uuid id PK
        uuid operation_id UK "idempotência"
        uuid group_id FK
        bigint seq
        participant_kind from_kind "user ou guest"
        uuid from_id
        uuid to_user_id FK
        bytea money_ct "valor cifrado"
        bytea signature
        bigint void_seq "anulação assinada"
    }
    ledger_membership_facts {
        uuid group_id PK, FK
        bigint seq PK
        uuid user_id FK
        text change "invited, accepted, departed"
    }
```

Nada de saldo no banco: a projeção — saldos, dívidas, transferências — nasce no aparelho, dobrando esses fatos. O servidor confere dono, época, sequência, participantes e tamanhos; valores só existem dentro de `money_ct` e `content_ct`.

#### Conversas, eventos e push

```mermaid
erDiagram
    groups ||--o{ group_events : "eventos"
    groups ||--o{ chat_messages : "mensagens"
    users ||--o{ chat_messages : "envia"
    users ||--o{ push_subscriptions : "aparelhos"
    users ||--o{ vendor_charges : "cobra"
    chat_messages |o--o{ conversation_reads : "lido até"

    group_events {
        bigint id PK
        uuid group_id FK
        event_kind kind
        uuid actor_id FK
        jsonb payload
        timestamptz notified_at "push enviado uma vez"
    }
    chat_messages {
        uuid id PK
        uuid group_id FK
        uuid sender_id FK
        uuid client_id UK "idempotência"
        text content "até 2000"
    }
    conversation_reads {
        uuid user_id PK, FK
        uuid group_id PK, FK
        uuid last_read_message_id FK
    }
    push_subscriptions {
        uuid id PK
        uuid user_id FK
        text channel "web ou fcm"
        bytea endpoint_digest UK "um dono por aparelho"
        text subscription_encrypted
    }
    vendor_charges {
        uuid id PK
        uuid user_id FK
        bytea ct "cobrança cifrada no aparelho"
        int account_generation FK
        text status "pending, received, cancelled"
    }
```

#### Sala de itens

```mermaid
erDiagram
    users ||--o{ assignment_rooms : "hospeda"
    assignment_rooms ||--|{ assignment_room_items : "itens do cupom"
    assignment_rooms ||--|{ assignment_room_participants : "pessoas"
    assignment_room_items ||--o{ assignment_room_claims : "marcado por"
    assignment_room_participants ||--o{ assignment_room_claims : "marca"
    assignment_rooms |o--o| ledger_expenses : "vira"

    assignment_rooms {
        uuid id PK "vira o client_id da conta"
        uuid host_user_id FK
        text status "open, closed, finalized, cancelled"
        bigint revision "concorrência otimista"
        jsonb group_target "grupo existente ou novo"
        jsonb header "título, data, taxas"
        uuid expense_id FK "preenchido ao registrar"
    }
    assignment_room_items {
        uuid room_id PK, FK
        uuid id PK
        int ordinal UK
        text description
        int quantity_milliunits
        int total_price_cents
        text icon "chave livre validada pelo formato; nulo se não classificado"
    }
    assignment_room_participants {
        uuid room_id PK, FK
        uuid id PK
        int ordinal "0 é o host"
        uuid user_id FK "nulo para quem entrou sem conta"
        text display_name
        timestamptz removed_at
    }
    assignment_room_claims {
        uuid room_id PK, FK
        uuid item_id PK, FK
        uuid participant_id PK, FK
        bigint ticks "120 por milésimo de unidade"
    }
```

| Contexto | Tabela | Papel |
|----------|--------|-------|
| Pessoas | `users` | Perfil, `@handle`, cofre Pix cifrado (`pix_ct`), preferências de notificação, `is_bot` |
| | `account_keys` | Chave pública da conta por geração, com endosso do aparelho |
| | `account_devices` | Aparelhos registrados, com revogação |
| | `account_key_backups` | Backup cifrado da chave de conta, um por credencial |
| | `device_approval_requests` | Aparelho novo pede a chave a outro aparelho |
| | `push_subscriptions` | Um dispositivo por linha (`web` ou `fcm`), inscrição cifrada |
| Grupos | `groups` | Grupos e DMs; nome e avatar ficam em claro (perfil de grupo fora do envelope até o C7), `current_epoch`, `ledger_version` |
| | `group_members` | Convite e aceite (`invited`, `accepted`) |
| | `group_member_exclusions` | Quem foi removido e não volta sozinho |
| | `group_invite_links` | Link de convite com o keyring da época selado: um ativo por grupo, validade e limite de usos |
| | `group_epochs` | Épocas do keyring, cada uma com prova assinada |
| | `keyring_wraps` | Chave da época selada pra chave de cada membro |
| | `keyring_discards` | Wraps descartadas de propósito numa rotação |
| | `group_member_pix` | Cópia da chave Pix selada na época do grupo |
| Dinheiro | `ledger_expenses` | Identidade da conta, status, versão atual, `receipt_digest` contra duplicata |
| | `ledger_expense_versions` | **Fato.** Uma linha por edição, assinada: `money_ct` e `content_ct` |
| | `ledger_settlements` | **Fato.** Pagamentos e anulações, cada um assinado |
| | `ledger_guests` | Convidados sem conta, até o claim |
| | `ledger_membership_facts` | **Fato.** Entrou, aceitou ou saiu — congela a dívida de quem saiu no dobramento |
| Sala de itens | `assignment_rooms` | Sala, status, alvo do grupo e revisão — rascunho fora do envelope financeiro |
| | `assignment_room_items` | Linhas do cupom, imutáveis depois de criadas |
| | `assignment_room_participants` | Quem está na sala, com ou sem conta |
| | `assignment_room_claims` | Quanto de cada item cada pessoa marcou |
| Conversas e eventos | `chat_messages` | Mensagens de grupo e DM — fora do envelope financeiro |
| | `conversation_reads` | Até onde cada pessoa leu |
| | `group_events` | Feed, cards do chat e fila de push |
| Avulsos | `vendor_charges` | Cobrar rápido, fora do ledger de grupo (e do envelope, até o C7) |
| | `rate_limit_counters` | Janelas fixas por bucket e usuário |
| Denúncias | `reports` | Evidência de abuso só para service role, com dedupe por autor e resolução do operador |

Além das tabelas, o schema `guest_credentials` guarda os hashes dos tokens de claim de convidado (`ledger_claim_tokens`) e os tokens de sala (`assignment_room_access` e `assignment_room_members`), que também escolhem o tópico de Realtime de cada sala. O bucket privado `group-avatars` guarda as fotos de grupo, com até 1 MB.

## RPCs

Toda leitura e escrita do app passa por uma função Postgres chamada via `supabase.rpc()`. A migration inicial revoga `EXECUTE` de `public`, `anon` e `authenticated` em todas as funções, e cada RPC ganha seu `GRANT` explícito. O navegador chama só funções `SECURITY DEFINER` que checam membership (ou a credencial da sala, pra quem entrou sem conta); um conjunto menor fica só pra `service_role`, chamado pelas rotas de API e pela moderação; o resto são helpers internos e triggers, sem grant nenhum.

Todo append financeiro (conta e liquidação) segue a mesma ordem, na mesma transação:

```mermaid
flowchart LR
    a["current_user_id()<br/>sessão do Supabase Auth"] --> c["lock_group<br/>FOR UPDATE no grupo"]
    c --> b["assert_member<br/>checa membership e época"]
    b --> d["grava o fato assinado<br/>ledger_expense_versions, ledger_settlements"]
    d --> e["sequencia o fato no grupo<br/>sobe ledger_version"]
    e --> f["emit_ledger_event<br/>linha em group_events"]
    f --> g["realtime.send<br/>tópico do grupo"]
```

- **`SECURITY DEFINER` com `search_path = public`.** A função roda como dona das tabelas, então a checagem de membership dentro dela é a única porta. RLS está ligado sem nenhuma policy.
- **Idempotência.** O primeiro append de uma conta carrega um `p_client_id` (o id da sala, quando vem de sala) e cada pagamento um `p_operation_id`. Repetir a chamada devolve o que já foi gravado em vez de duplicar, o que torna seguro o retry do cliente offline.
- **Concorrência otimista.** Todo append de versão recebe `p_expected_version_no`; as mutations da sala recebem `p_expected_revision`. Se alguém gravou antes, o RPC falha com `stale_version` e o cliente refaz a leitura.
- **Erros com código.** Toda falha é `RAISE EXCEPTION` com `ERRCODE = 'P0001'` e uma mensagem estável (`not_a_member`, `stale_version`, `outstanding_balance`, `duplicate_receipt`, `room_closed`...). `codeFromMessage` em `src/lib/sync/errors.ts` converte a mensagem num `LedgerErrorCode` tipado.
- **Respostas decodificadas.** No cliente, `rpc(name, args, decode)` em `src/lib/sync/client.ts` tipa nome e argumentos pelos tipos gerados (`src/types/database.ts`) e passa o JSON de volta por um decoder antes de chegar no store. Resposta fora do formato vira `invalid_wire`.

| Contexto | RPCs | Quem chama |
|----------|------|------------|
| Leitura | `bootstrap_ledger`, `get_ledger_since`, `get_group_ledger_metadata`, `get_ledger_activity`, `get_ledger_conversation`, `get_ledger_expense_context`, `get_ledger_settlement_group`, `get_expense_contents`, `get_expense_content_versions`, `get_my_expense_contents`, `get_vendor_charges` | `src/lib/sync/bootstrap.ts`, `ledger-read.ts`, `encrypted-ledger-refresh.ts` e os leitores `ledger-group-metadata.ts`, `ledger-events.ts`, `ledger-expense-read.ts`, `ledger-settlement-read.ts`, `sealed-chat-read.ts` |
| | `get_my_profile` | `src/lib/auth.ts` |
| Contas | `append_expense_version` (versão nova, edição, exclusão e restauração) e `append_room_expense_version` (versão ligada a sala) | `src/lib/sync/ledger-write.ts` |
| Liquidação | `append_settlement`, `append_settlement_void`, `send_nudge` | `ledger-settlement-write.ts`, `mutations-group.ts` |
| Grupos e convites | `create_group`, `get_or_create_dm`, `invite_member`, `accept_invitation`, `decline_invitation`, `remove_member`, `leave_group`, `delete_group`, `archive_group`, `unarchive_group`, `create_invite_link`, `deactivate_invite_link`, `preview_invite_link`, `join_via_link` | `mutations-group.ts`, `/join/[token]` |
| Convidados | `issue_ledger_guest_claim`, `revoke_ledger_guest_claim`, `resolve_ledger_guest_claim`, `redeem_ledger_guest_claim` | `mutations-group.ts`, `/claim` |
| Chaves e cofre | `complete_keyed_onboarding`, `register_account_keys`, `initialize_group_keyring`, `store_keyring_wraps`, `upload_self_wraps`, `discard_my_wraps`, `rotate_group_epoch`, `get_my_keyring_state`, `get_group_keyring_state`, `get_my_keyring_proofs`, `get_group_keyring_proofs`, `put_my_pix`, `get_my_pix`, `put_group_pix`, `get_group_pix`, `store_account_key_backup`, `list_account_key_backups`, `delete_account_key_backup`, `register_device`, `list_my_devices`, `revoke_device` e as aprovações de aparelho | o onboarding, `src/lib/sync/account-backups.ts`, `pix-vault-sync.ts`, `device-approval.ts` e as chaves em `keys.ts`, `key-session.ts`, `key-directory.ts`, `keyring.ts`, `keyring-rotation.ts`, `keyring-invite.ts` |
| Perfil | `update_profile`, `set_group_avatar` (perfil selado do grupo) | `mutations-group.ts`, `sealed-group-profile.ts` |
| Conversas | `send_message`, `mark_read` | `sealed-chat-send.ts`, `mutations.ts` |
| Cobrar rápido | `record_vendor_charge`, `confirm_vendor_charge`, `cancel_vendor_charge` | `mutations-group.ts` |
| Sala de itens | `create_keyed_assignment_room`, `join_assignment_room`, `enter_group_assignment_room`, `list_open_assignment_rooms`, `list_my_open_assignment_rooms`, `list_hosted_assignment_rooms`, `announce_assignment_room`, `get_assignment_room`, `get_assignment_room_key`, `get_assignment_room_initial_bill`, `set_assignment_room_claim`, `refresh_assignment_room_member`, `remove_assignment_room_participant`, `rotate_assignment_room_join`, `claim_assignment_room_guest`, `close_assignment_room`, `cancel_assignment_room`, `finalize_assignment_room`, `get_assignment_room_ledger_completion`, `invalidate_assignment_room_expense`, `redeem_assignment_room_ledger_guest` | `src/lib/sync/assignment-rooms.ts` e `encrypted-assignment-rooms.ts`; listagens também em `refresh.ts` e `bootstrap.ts` |
| Só servidor | `lookup_user_by_handle`, `claim_push_subscription`, `increment_rate_limit`, `cleanup_expired_rate_limit_counters`, `read_report_chat_binding`, `report_content`, `mark_report_notified`, `resolve_report`, `erase_chat_message`, `read_apple_credential_for_revocation` | Rotas de API com service role; `erase_chat_message` também é a operação compartilhada de moderação que apaga a mensagem denunciada |

Os helpers internos também moram nas migrations: `next_ledger_seq` (ordem dos fatos), `assert_member`/`lock_group`, os `ledger_*_json` que montam as respostas e `broadcast_group`/`broadcast_user`/`broadcast_assignment_room` que chamam `realtime.send`. As rotas de API com service role leem algumas tabelas direto (`/api/notify`), porque o service role ignora RLS; nenhum código de cliente faz isso.

## Stack

| Camada | Tecnologia |
|--------|------------|
| Framework | Next.js 16 (App Router), proxy em `src/proxy.ts` |
| UI | React 19, Tailwind CSS v4, shadcn/ui, Framer Motion |
| Estado | Zustand 5 (local-first, persistido em IndexedDB) |
| Backend | Supabase: Postgres, Auth, Realtime e Storage, com acesso só via RPCs `SECURITY DEFINER` |
| Auth | Google OAuth (web), Google Credential Manager (Android), Sign in with Apple e Google Sign-In nativos (iOS), todos via `@capgo/capacitor-social-login` no app |
| IA | Gemini 2.5 Flash-Lite via `@google/genai`: cupom, voz e texto |
| Push | Web Push (VAPID) e FCM HTTP v1 |
| Mobile | Capacitor 8 (Android e iOS) |
| Testes | Vitest 4, React Testing Library, fast-check, Playwright |
| Deploy | Vercel (frontend), Supabase em `sa-east-1` (banco) |
| Linguagem | TypeScript 5 |

## Estrutura

```
src/
├── proxy.ts                    # Sessão Supabase, rotas públicas, /manutencao
├── app/                        # Rotas (Next.js App Router)
│   ├── page.tsx                # Landing
│   ├── auth/                   # Login Google, retorno do popup, onboarding (handle + cofre Pix)
│   ├── app/                    # Shell autenticado (pré-renderizado, servido cache-first pelo service worker)
│   │   ├── page.tsx            # Início: saldo, ações rápidas, quem deve o quê
│   │   ├── bill/new/           # Wizard de conta
│   │   ├── bill/[id]/          # Detalhe da conta, versões, sala de itens
│   │   ├── bills/              # Contas e cobranças
│   │   ├── charges/            # Histórico do Cobrar rápido
│   │   ├── groups/             # Grupos: saldos, contas, membros, conversa
│   │   ├── conversations/      # Conversas 1-a-1
│   │   ├── activity/           # Feed de atividade
│   │   ├── search/             # Busca: grupos e contas no aparelho, pessoas por @handle
│   │   ├── scan-invite/        # Leitor de QR: sala, grupo, perfil, convidado
│   │   ├── profile/            # Perfil e cofre Pix
│   │   └── settings/           # Tema, push, categorias, confirmações
│   ├── room/[roomId]/          # Sala de itens (pública, entra por link)
│   ├── claim/                  # Claim de convidado
│   ├── join/[token]/           # Link de convite de grupo
│   ├── u/[handle]/             # Perfil público
│   ├── manutencao/             # Aviso quando app e banco estão em versões incompatíveis
│   ├── privacy/  terms/        # Páginas legais
│   └── api/
│       ├── account/delete/     # Exclusão de conta (service role)
│       ├── auth/apple/         # Credencial Apple pra revogação na exclusão
│       ├── receipt/ocr/        # Foto do cupom → itens (Gemini)
│       ├── voice/parse/        # Fala transcrita → rascunho (Gemini)
│       ├── chat/parse/         # Texto do chat → rascunho (Gemini)
│       ├── notify/             # Claim de group_events + fan-out de push
│       ├── push/               # subscribe, unsubscribe, status
│       ├── reports/            # Denúncia com a mensagem aberta pelo aparelho
│       ├── users/lookup/       # Busca exata por @handle
│       └── dev/login/          # Login programático (só dev e test)
├── components/                 # UI por domínio (bill, assignment-room, settlement, chat, group, …) + ui/ (shadcn)
├── stores/
│   ├── app-store.ts            # Estado local-first (Zustand + IndexedDB)
│   ├── app-selectors.ts        # Derivados: transferências, dívidas, convites
│   ├── bill-store.ts           # Rascunho do wizard
│   └── assignment-room-store.ts  # Salas abertas e conexão (não persiste)
├── lib/
│   ├── sync/                   # Toda a rede: bootstrap, refresh, realtime, mutations, salas
│   ├── ledger/                 # Decoders, fatos e fold, saldos e transferências, suites de integração
│   ├── push/                   # Web Push, FCM, fan-out por dispositivo
│   ├── capacitor/              # Pontes nativas: login, câmera, fala, contatos, deep link
│   ├── supabase/               # Clientes browser/server/admin e sessão do proxy
│   ├── expense-money.ts        # Dono único do teto e da fórmula de taxa
│   ├── assignment-room-*.ts    # Dinheiro, quantidade, QR e projeção da sala
│   ├── receipt-ocr.ts          # Parser de cupom (voice- e chat-expense-parser.ts seguem o mesmo molde)
│   ├── llm-prompt-safety.ts    # Texto do usuário tratado como dado
│   ├── rate-limit.ts           # Buckets por usuário, falha fechado
│   ├── crypto.ts               # AES-256-GCM só servidor (Apple/push)
│   ├── pix.ts                  # EMV BR Code + CRC16-CCITT (no aparelho)
│   └── currency.ts             # BRL em centavos inteiros
├── hooks/                      # React hooks
├── types/                      # Tipos do domínio e do banco
└── test/                       # Setup e helpers dos testes de integração
e2e/                            # Playwright: synthetic/ (jornadas), flows/, seed-helper.ts
supabase/
├── migrations/                 # Migrations ordenadas, fonte da verdade do banco
├── config.toml                 # Config do Supabase local
├── seed.sql                    # Dados de desenvolvimento
├── migrations-reset-manifest.json  # Autoriza a troca revisada da sequência inicial
└── security-allowlist.json     # Exceções revisadas do verificador de segurança
scripts/                        # dev-setup, cap-dev, verificadores de migration, repórter do ambient
android/                        # Projeto nativo Android (Capacitor)
ios/                            # Projeto nativo iOS (Capacitor, CocoaPods)
public/sw.js                    # Service worker
agent-guidance/                 # Guias para agentes: migrations, TypeScript, stacked diffs, mudanças visuais
```

## Orientação rápida

- `src/app/` é o App Router do Next.js 16. Fluxos principais: landing (`page.tsx`), auth (`auth/`), o shell autenticado (`app/`, pré-renderizado e servido cache-first pelo `public/sw.js`) e os destinos de link públicos `room/`, `claim/`, `join/`, `u/` e `excluir-conta/`.
- **Landing em celulares.** A landing usa a rolagem do documento; só ela libera o viewport fixo do shell. Em telas menores que 760 px ou aparelhos sem hover ou com ponteiro grosso, o cenário fica estático, a mesa fica sem perspectiva 3D, o cabeçalho fica opaco e a troca de tema é direta. O cenário é o mesmo do `/auth` e do onboarding, então lá ele também fica parado nesses aparelhos. As animações decorativas contínuas e a digitação automática ficam só no desktop com hover, ponteiro fino e sem movimento reduzido. Os demos continuam respondendo ao toque; a simulação de voz atualiza o texto quando as palavras ou os segundos mudam, não a cada frame. Cenários fora da tela ou em uma aba oculta pausam as animações.
- `src/proxy.ts` é o proxy do Next 16. Renova a sessão do Supabase via `src/lib/supabase/middleware.ts`, libera as rotas públicas, responde 503 quando a verificação de auth está fora do ar e manda quem está logado pra `/manutencao` quando o banco e o app estão em versões financeiramente incompatíveis.
- `src/app/auth/` faz login com um ID token: redirect de página inteira pro Google na web (`popup/` é a página pra onde o Google volta), `@capgo/capacitor-social-login` com o Google no Android, e com a Apple e o Google no iOS. No iOS, a Apple e o Google recebem o SHA-256 de um nonce novo e o Supabase recebe o nonce cru; só um painel nativo abre por vez, e cancelar o painel não mostra erro. A Apple só manda o nome na primeira autorização: ele fica no `sessionStorage` (`src/lib/pending-sign-in-name.ts`) até o onboarding, que também começa com o nome vazio quando o nome automático é a parte aleatória de um e-mail "Ocultar meu e-mail". Em Ajustes, o app iOS conecta a Apple ou o Google à conta atual com `linkIdentity`, sempre a partir da sessão e do painel do provedor; o app nunca junta contas por nome ou e-mail. `page.tsx` lê o cookie `dividimos_intro_seen` pra decidir se abre na apresentação (`src/components/auth-intro/`) ou no login, e `auth-panel.tsx` é o cartão de login. `continue/` decide se precisa de onboarding, e `onboard/` coleta o handle e sela o cofre Pix no aparelho. Sem telefone, sem 2FA.
- **Botões de entrada.** `src/components/auth/` desenha Apple e Google com a mesma altura (48 px), raio, largura e borda inferior. A Apple exige o título a 43% da altura, então "Continuar com a Apple" fica em system-ui Medium a 20,64 px. O Google exige Google Sans Medium e o G oficial sem distorção; "Continuar com o Google" usa o modelo de 40 px do Google escalado por igual (16,8 px e G de 24 px). O `layout.tsx` registra a Google Sans sem preload, então o arquivo só baixa onde o botão aparece. As cores seguem as regras da [Apple](https://developer.apple.com/design/human-interface-guidelines/sign-in-with-apple) e do [Google](https://developers.google.com/identity/branding-guidelines).
- `src/app/api/` guarda só o que precisa de segredo: Gemini (`receipt/ocr`, `voice/parse`, `chat/parse`), push (`notify`, `push/*`), denúncias (`reports`), a credencial Apple da exclusão (`auth/apple/credential`) e busca por handle (`users/lookup`), além do `dev/login`, que só existe em dev. A foto do grupo não passa por rota: o aparelho sela e envia direto pelo RPC. As outras rotas checam a sessão, e a maioria aplica rate limit por usuário via `src/lib/rate-limit.ts`.
- `src/stores/app-store.ts` é Zustand + `persist` sobre `src/lib/idb-storage.ts`. Guarda o snapshot do bootstrap, grupos, listas e detalhes de contas, pagamentos, atividade, cobranças e conversas; o que vai pro IndexedDB não leva dinheiro, texto de conversa, cobranças nem nome ou foto aberta de grupo. `app-selectors.ts` deriva transferências, dívidas e convites. As telas leem o store; nunca consultam o Supabase.
- `src/lib/sync/` é todo o acesso à rede: `client` (chamada de RPC tipada e `LedgerError`), `bootstrap` (snapshot `bootstrap_ledger`), `ledger-read` (páginas de fatos e de conteúdo), `encrypted-ledger-refresh` (`refreshGroup` e a projeção do grupo) com os leitores `ledger-group-metadata`, `ledger-events`, `ledger-expense-read`, `ledger-settlement-read` e `ledger-conversation-read`, `realtime` (tópicos privados `group:` e `user:`), `auth` (listener de sessão), `ledger-write`, `ledger-settlement-write` e `mutations` (appends assinados e escritas otimistas de conta, pagamento e chat, com rollback por entrada e reconciliação via `refreshGroup`), as chaves (`keys`, `key-session`, `key-directory`, `keyring`, `keyring-rotation`, `keyring-invite`, `device-approval`), `mutations-group` (grupos, convites, perfil, lembretes, claims de convidado, cobranças), `sealed-group-profile` (nome e foto selados do grupo), `assignment-rooms`, `encrypted-assignment-rooms` e `assignment-room-realtime` (salas seladas e o tópico `assignment:`), mais transportes finos pro cofre Pix, backups de chave, push e parsing com IA.
- `src/lib/ledger/` tem a decodificação do que vem da rede (`decode*.ts`), os fatos e o dobramento que vira projeção (`facts/`: envelope, validação, `foldGroupLedger`), os textos de atividade e chat (`describeEvent` em `event-copy.ts`), as linhas de dívida da UI (`debt-rows.ts`), as transferências (`transfers.ts`: `transfersFromBalances`) e a maior parte das suites `*.integration.test.ts` dos RPCs. O modelo de deltas de saldo usado nos testes fica em `src/test/oracle/`.
- `src/lib/assignment-room-*.ts` é a matemática pura da sala: distribuição do dinheiro (`assignment-room-money.ts`), quantidades marcadas em ticks (`assignment-room-quantity.ts`), o QR de entrada (`assignment-room-qr.ts`) e a projeção da sala no cliente (`assignment-room-projection.ts`). `src/components/assignment-room/` desenha a tela de entrada, o quadro, os controles do anfitrião e a revisão.
- `src/lib/receipt-ocr.ts`, `voice-expense-parser.ts` e `chat-expense-parser.ts` chamam o Gemini com JSON Schema. `llm-prompt-safety.ts` trata o texto do usuário como dado e remove caracteres invisíveis; `llm-errors.ts` troca as falhas do provedor por mensagens genéricas em PT-BR. `process-receipt-scan.ts` comprime a foto e confere o dinheiro antes da tela de revisão abrir.
- `src/lib/push/` envia as notificações: `notify-user.ts` distribui por aparelho e limpa inscrições mortas, `web-push.ts` e `fcm.ts` são os dois canais, e `event-notification.ts` escolhe a categoria e o texto.
- `src/lib/crypto.ts` é o AES-256-GCM só de servidor, pra inscrições de push e credenciais Apple. Nunca importe em componente de cliente. A criptografia do dinheiro é outra: AES-GCM no aparelho, em `src/lib/e2ee/`.
- `src/lib/pix.ts`, no aparelho, gera o BR Code EMV com CRC16-CCITT a partir da chave que o cofre abriu, além de validar e mascarar chaves.
- `src/lib/currency.ts` mantém todo o dinheiro em centavos inteiros: `formatBRL` pra exibir, `parseSafeMinorUnitCents` pra entrada. `src/lib/expense-money.ts` é o único dono de `MAX_EXPENSE_CENTS` e da fórmula da taxa de serviço.
- `src/components/bill/` é o wizard de conta (seletor de tipo, participantes, itens, editores de divisão, pagadores, revisão da nota). `src/components/settlement/` tem o modal de QR Pix e o grafo de dívidas. `src/components/shared/user-avatar.tsx` é o avatar redondo com a foto do Google ou as iniciais.
- **Carregamento dos avatares.** `UserAvatar` e `GroupAvatar` mantêm as iniciais até o callback de imagem decodificada do `next/image`, com entrada de 150 ms e sem transição ou pulso quando o movimento reduzido está ativo. Uma imagem já completa no navegador aparece sem transição. Fotos do Google passam pelo otimizador (TTL mínimo de 31 dias) e pelo cache de avatares do service worker (até 300 variantes). Fotos privadas de grupo não passam pelo otimizador nem pelo cache do worker: a API usa `private, no-store` e verifica a participação em cada leitura. O estado visual do componente não é um cache de fotos.
- `src/components/shared/item-icon.tsx` exibe a imagem decorativa das chaves conhecidas em `public/item-icons/` a 24 px (20 px no resumo por pessoa), sem repetir o nome para leitores de tela. Chaves desconhecidas ficam sem imagem; listas sem nenhuma chave conhecida mantêm o layout original e, nas listas mistas, um espaço vazio do mesmo tamanho mantém os nomes alinhados. Para adicionar um ícone, inclua uma chave e sua dica em `ITEM_ICON_HINTS` e o SVG correspondente em `public/item-icons/`, sem migration. As cinco ilustrações brasileiras são originais; a origem e a licença dos demais ícones ficam em `public/item-icons/LICENSE`.
- `src/types/ledger.ts` tem os tipos que vêm dos RPCs (`Me`, `GroupSnapshot`, `GroupMember`, `BalanceRow`, `Transfer`, `ExpensePayload`, `ExpenseVersion`): `Me` é o contrato de perfil e notificação — nada de Pix — e `GroupSnapshot` é a projeção que o aparelho monta ao dobrar os fatos. `src/types/assignment-room.ts` tem os tipos da sala. `src/types/index.ts` tem os tipos de UI (`User`, `Expense`, `DebtEdge`); `User` não carrega chave nem dica de Pix — a máscara exibida é derivada pelo cofre (`src/lib/e2ee/pix-vault.ts`).
- `supabase/migrations/` guarda as migrations SQL em ordem: tabelas, grants, RPCs, realtime, triggers e mudanças posteriores. `supabase/config.toml` tem a configuração do projeto local e `supabase/seed.sql`, os dados de desenvolvimento.

## Desenvolvimento local

```bash
./scripts/dev-setup.sh       # detecta Docker → Supabase local; sem Docker, remoto
npm run dev                  # sobe o servidor de dev
```

**Com Docker** (Supabase local completo): o script roda `supabase start` e escreve o `.env.local`.

**Sem Docker** (Supabase remoto): defina `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` antes de rodar o script; sem elas, ele escreve valores de exemplo e só as páginas públicas funcionam.

**Keyset de criptografia**: o `SERVER_SECRET_KEYS` é um keyset JSON (`{"active":"k1","keys":{"k1":"<64 hex>"}}`) que cifra no banco as credenciais Apple e as inscrições de push. O que já está cifrado só abre com a chave que cifrou, então o script reaproveita o keyset de `.env.local` e nunca gera outro por cima dele. Se o keyset de lá estiver faltando ou malformado, o script para; `--reset-server-secret-keys` gera outro e abandona o que estava cifrado. Pra trocar de chave em produção, adicione a nova em `keys`, aponte `active` pra ela e só tire a antiga quando nenhuma linha usar mais aquele id: enquanto ela faltar, a exclusão de conta com credencial Apple cifrada por ela responde 503 e o push dessas inscrições falha.

**Parsing com IA**: cupom, voz e chat precisam de `GEMINI_API_KEY`. Sem ela, essas rotas respondem 503 e o resto do app funciona.

**Supabase CLI**: fixada em `devDependencies` e executada de `node_modules/.bin`, na mesma versão que a CI instala. O script se recusa a rodar se a versão não bater, e cada job da CI também confere, então local e CI nunca divergem.

**Migrations**: o SQL em `supabase/migrations/` é a fonte da verdade do banco. Nunca edite, renomeie ou apague uma migration que já entrou na `main` ou foi aplicada num banco compartilhado. Crie uma migration nova com timestamp pra cada mudança e rode `supabase db reset --local` pra repetir o histórico inteiro localmente. As declarações antigas em `supabase/schemas/` e o snapshot `supabase/schema.sql` foram aposentados e não entram no desenvolvimento nem na CI.

**Sem nenhuma variável de ambiente**: o proxy degrada sem quebrar. As páginas públicas abrem, e as protegidas redirecionam pra `/`.

### Supabase remoto (sem Docker)

Sem Docker, use um projeto Supabase remoto. Defina as variáveis antes de rodar o script:

```bash
export SUPABASE_URL=https://<project-ref>.supabase.co
export SUPABASE_ANON_KEY=<sua-anon-key>
export SUPABASE_SERVICE_ROLE_KEY=<sua-service-role-key>

./scripts/dev-setup.sh       # lê as variáveis e escreve o .env.local
npm run dev
```

Em hosts que expõem secrets como variáveis de ambiente, como o Fly.io, o script lê do mesmo jeito.

### Login programático (só em dev)

Precisa de duas condições: `NODE_ENV=development` (ou `test`) **e** `DEV_LOGIN_SECRET` com algum valor. Quem chama manda o mesmo valor no header `x-dev-login-secret`, e só e-mails `@test.dividimos.local` são aceitos.

```bash
curl -X POST http://localhost:3000/api/dev/login \
  -H 'Content-Type: application/json' \
  -H 'x-dev-login-secret: seu-segredo-local' \
  -d '{"email": "alice@test.dividimos.local"}'
```

O endpoint cria o usuário se ele não existir, e a resposta seta os cookies de sessão. Produção nunca define `DEV_LOGIN_SECRET`, então a rota responde 404 mesmo se o `NODE_ENV` estiver errado.

## Comandos

```bash
npm run dev                     # Servidor de dev
npm run build                   # Build de produção (confere os tipos)
npm run lint                    # ESLint (--max-warnings 0)
npm run lint:swift              # swift-format nos fontes Swift do iOS (macOS com Xcode)

npm run test                    # Testes unitários uma vez
npm run test:watch              # Testes unitários em watch
npm run test:integration        # Testes de integração (precisa de supabase start)
npm run test:all                # Unitários + integração
npm run test:soak               # Unitários com as propriedades em 5.000 execuções
npm run test:soak:integration   # Integração com as propriedades em 150 execuções

npm run test:synthetic          # E2E sintético com Playwright (Desktop Chrome)
npm run test:synthetic:mobile   # Mesma suite no iPhone 13 (WebKit) + Pixel 5
npm run test:synthetic:ui       # Suite sintética no modo UI do Playwright (também :headed, :ios, :android)
npm run test:e2e                # Todos os projetos do Playwright (também :ui, :headed, :debug)
npm run test:ambient            # Sondas ambient contra um deploy (Vitest)
npm run test:ambient:web        # Sondas ambient no navegador (Playwright)

npm run check:migrations        # Checagens de segurança das migrations novas nos caminhos passados
npm run db:assert-ref           # Falha se o Supabase não estiver linkado ao projeto de produção
supabase migration new <nome>   # Cria uma migration nova com timestamp
supabase db reset --local       # Repete todas as migrations commitadas

npm run cap:dev:android         # Emulador Android apontando pro servidor de dev
npm run cap:dev:ios             # Simulador iOS apontando pro servidor de dev
npm run cap:sync                # Copia os assets web e os plugins pro projeto nativo
npm run cap:assets              # Regera ícones e splash nativos
npm run icons                   # Regera os ícones do PWA
./scripts/dev-setup.sh          # Setup local num comando
```

## Configuração de produção

O que é preciso configurar pra remontar a produção, sem valores. Os valores ficam só na Vercel, no GitHub e no dashboard do Supabase.

- **Supabase** (região `sa-east-1`). Provedores Google e Apple, `site_url = https://www.dividimos.ai`; a lista de redirects fica em Dashboard > Authentication > URL Configuration. No provedor Google, os Client IDs autorizados incluem o client web e o client iOS. No provedor Apple, os Client IDs incluem o bundle `ai.dividimos.app`; o login nativo por ID token não usa Services ID nem client secret, e o campo de notificações server-to-server fica vazio porque o Supabase não as suporta. "Manual linking" precisa estar ligado em Authentication > Providers para conectar Apple e Google na mesma conta; sem ele, o app mostra que a conexão está indisponível. O Supabase também liga automaticamente identidades com o mesmo e-mail verificado, então quem compartilha com a Apple o mesmo e-mail da conta Google cai na mesma conta. Assinatura de JWT: ES256 em uso; a chave HS256 legada continua ativa porque `e2e/seed-helper.ts` gera sessões HS256 pros testes sintéticos (`mintAccessToken`).
- **Google OAuth**: um client id web no projeto do GCP, usado no login web e no Android, e um client iOS com bundle `ai.dividimos.app`, cujo id vai em `NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID` (Vercel) e cujo esquema invertido (`com.googleusercontent.apps.<id>`) vai na variável `IOS_GOOGLE_URL_SCHEME` do GitHub para o build iOS.
- **Apple**: o App ID `ai.dividimos.app` com Sign in with Apple, Push Notifications e Associated Domains ligados, e uma key de Sign in with Apple. Dela saem `APPLE_TEAM_ID` (Team ID), `APPLE_SIGN_IN_KEY_ID` (Key ID) e `APPLE_SIGN_IN_PRIVATE_KEY` (o conteúdo da `.p8`). A key não expira: o client secret que fala com a Apple é um JWT ES256 gerado a cada requisição com validade de no máximo 5 minutos, então não existe tarefa de rotação semestral. É essa chave que permite revogar a autorização da Apple quando a conta é excluída; sem ela, a exclusão de quem entrou com a Apple para no meio e pode ser tentada de novo.
- **Firebase**: um app Android e um app iOS (`ai.dividimos.app`) no mesmo projeto, pro FCM. O app iOS do Firebase guarda a key APNs da Apple (Authentication key `.p8`), que serve tanto o ambiente de desenvolvimento quanto o de produção.
- **Variáveis de ambiente na Vercel**: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SERVER_SECRET_KEYS`, `APPLE_TEAM_ID`, `APPLE_SIGN_IN_KEY_ID`, `APPLE_SIGN_IN_PRIVATE_KEY`, `APPLE_APP_ID_PREFIX`, `FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_EMAIL`, `FCM_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `GEMINI_API_KEY`, `ALERT_TELEGRAM_BOT_TOKEN`, `ALERT_TELEGRAM_CHAT_ID`, `NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID`. As três variáveis da key de Sign in with Apple são só de servidor (nunca `NEXT_PUBLIC_`). `DEV_LOGIN_SECRET` nunca é definido em produção.
- **Secrets do GitHub Actions**: `GOOGLE_SERVICES_JSON`, `ANDROID_KEYSTORE_BASE64`, `KEYSTORE_STORE_PASSWORD`, `KEYSTORE_KEY_ALIAS`, `KEYSTORE_KEY_PASSWORD`, `DEV_LOGIN_SECRET` (só pro sintético da CI). Os do iOS ficam no environment `ios-release`; veja [Release do iOS](#release-do-ios-githubworkflowsiosyml).

### Aplicando mudanças no banco

Depois que uma migration revisada chega na `main`, uma pessoa aplica a partir de um checkout linkado à produção:

```bash
npm run db:assert-ref                  # falha se o link não for o projeto de produção; o erro explica como linkar
supabase db push --linked --dry-run    # leia o plano
supabase db push --linked              # aplica
```

`supabase db push` aplica as migrations que ainda não estão no histórico do projeto de destino. Ele não troca um banco existente pela sequência do reset. Pra colocar a linha de base nova do reset, use um projeto Supabase novo e isolado, repita o diretório inteiro de migrations nele, confira o catálogo e a suite de integração, e só então aponte o deploy pra esse projeto. Nunca rode a sequência inicial aposentada e a nova no mesmo banco. Agentes nunca rodam esses comandos.

### Denúncias e moderação

Denúncias de mensagens e perfis chegam no mesmo chat do Telegram usado pelos alertas do ambient. Uma pessoa precisa copiar os valores existentes de `ALERT_TELEGRAM_BOT_TOKEN` e `ALERT_TELEGRAM_CHAT_ID` para as variáveis de ambiente da Vercel e fazer um novo deploy. Nunca use o prefixo `NEXT_PUBLIC_` nessas variáveis. Os secrets do GitHub Actions continuam configurados para o ambient.

A denúncia só aparece como enviada no app depois que o Telegram aceita o aviso e o servidor registra `notified_at`. Se o envio falhar, o app informa o erro e permite tentar de novo usando a mesma denúncia. Uma falha entre o envio e o registro do recebimento pode repetir o aviso no Telegram: confira o id da denúncia, não trate o aviso repetido como uma nova denúncia.

Se o envio falhar por algo temporário (rede, limite ou Telegram fora do ar), o app mantém a denúncia preenchida e oferece reenviar a mesma. Erros definitivos, como mensagem inexistente ou quem denuncia não estar mais no grupo, liberam os campos e não sugerem reenvio.

Revisamos denúncias de abuso em até 24 horas, o prazo prometido nos Termos de Uso e nas notas para a App Review, e pedidos enviados para `contato@dividimos.ai` em até 7 dias. Confira a fila mais de uma vez por dia; um aviso no Telegram não substitui a revisão no dashboard.

1. No Supabase Dashboard, abra Table Editor > `public.reports`. Filtre `status = open` e ordene por `created_at`, das mais antigas para as mais novas. Confira também as linhas com `notified_at` vazio: elas foram salvas, mas o app ainda não confirmou a entrega do aviso.
2. Confira `reporter_id`, `target_user_id`, `message_id`, `reason`, `details` e `message_snapshot`. O snapshot é evidência restrita à equipe, não texto para repostar. Ele pode continuar guardado depois que a mensagem original foi apagada ou o perfil foi anonimizado. Não compartilhe o acesso ao dashboard ou ao chat de moderação com usuários comuns.
3. Para apagar o texto de uma mensagem confirmada como abusiva, confira o `message_id` da denúncia e execute no SQL Editor, substituindo o UUID:

   select public.erase_chat_message('UUID-DA-MENSAGEM'::uuid);

   Isso mantém a mensagem como “Mensagem apagada”, preserva o autor e não altera contas, pagamentos nem saldos. Excluir a conta do autor é outro fluxo. Não use DELETE na tabela de mensagens como ferramenta de moderação.
4. Para suspender uma pessoa, confira `target_user_id` e abra Authentication > Users no Supabase. Abra esse usuário e use a ação de banimento, escolhendo a duração conforme o caso. Não use Delete user para suspender. O banimento do Auth pode não invalidar imediatamente um access token já emitido; confira a expiração da sessão antes de afirmar que todo acesso foi interrompido.
5. Registre a decisão pelo SQL Editor:

   select public.resolve_report('UUID-DA-DENUNCIA'::uuid, 'resolved', 'Mensagem removida após revisão.');

   Se a revisão não exigir ação, use `dismissed` e escreva o motivo. A nota é obrigatória. Resolver uma denúncia não apaga uma mensagem nem bane alguém automaticamente; essas ações são separadas e precisam ser verificadas.

As funções de denúncia, confirmação de entrega e resolução não podem ser executadas pelos papéis de navegador. Não exponha a service role no app. Não marque `notified_at` manualmente para esconder uma falha de envio.

### Monitoramento sintético

Validação sintética agendada contra o deploy de produção, a cada 30 minutos (`.github/workflows/ambient.yml`).

- Secrets do repositório no GitHub Actions: `AMBIENT_SUPABASE_URL`, `AMBIENT_SUPABASE_ANON_KEY`, `AMBIENT_SUPABASE_SERVICE_ROLE_KEY`, `AMBIENT_SUPABASE_JWT_SECRET`, `AMBIENT_BOT_KEY_SEED`.
  Guarde `AMBIENT_BOT_KEY_SEED` como 32 bytes aleatórios em base64url sem preenchimento. Mantenha o mesmo segredo entre execuções: as contas dos bots recusam identidades diferentes das que já registraram.
- Variáveis do repositório no GitHub Actions: `AMBIENT_BASE_URL`, `AMBIENT_GOOGLE_CLIENT_ID`.
- A chave JWT HS256 legada continua ativa porque as sessões geradas dependem dela.
- Secrets opcionais: `ALERT_TELEGRAM_BOT_TOKEN` (token do bot que avisa quando o ambient falha; sem ele o aviso no Telegram fica desligado e o repórter só mantém a issue `synthetic-prod`) e `ALERT_TELEGRAM_CHAT_ID` (chat que recebe o aviso quando uma execução fica vermelha ou se recupera).

### Universal links (iOS)

Com a associação no ar, o iPhone abre os links de `https://www.dividimos.ai` direto no app em vez do navegador. O servidor publica a associação em `GET /.well-known/apple-app-site-association` (`src/app/.well-known/apple-app-site-association/route.ts`), sem redirect nem login, espelhando os paths dos intent filters `autoVerify` do Android (`android/app/src/main/AndroidManifest.xml`): `/join/*`, `/claim`, `/u/*` e `/room/*`. Não coloque wildcard genérico nem caminhos de `/auth` ou `/api` nessa lista.

O endpoint só responde 200 com `APPLE_APP_ID_PREFIX` definido na Vercel, com o App ID Prefix de 10 caracteres (`^[A-Z0-9]{10}$`) do App ID `ai.dividimos.app` — o valor de "App ID Prefix" em Identifiers no portal da Apple, que nem sempre é o Team ID. Sem a variável, ou com um valor fora do formato, o endpoint responde 404 e a associação fica desligada em vez de publicar um `appID` falso.

Passo de manutenção (humano): registre o App ID `ai.dividimos.app` com Associated Domains habilitado no portal da Apple, copie o prefixo e defina `APPLE_APP_ID_PREFIX` na Vercel; o deploy seguinte publica a AASA e a Apple passa a validar o domínio de tempos em tempos. O app declara `applinks:www.dividimos.ai` no entitlement `com.apple.developer.associated-domains` e o custom scheme `dividimos` como URL type. O endpoint do Android (`/.well-known/assetlinks.json`) segue igual e não pode ser removido.

### Manifesto de privacidade (iOS)

`ios/App/App/PrivacyInfo.xcprivacy` declara as APIs de motivo obrigatório (required reason APIs) e os tipos de dados que o app coleta. Regras de manutenção:

- **SDK nativo novo (pod) = reauditoria.** SDKs grandes costumam trazer o próprio `PrivacyInfo.xcprivacy` dentro do pod (Firebase, GoogleSignIn, Alamofire...); o que não traz precisa estar coberto pelo manifesto do app. Antes de fechar a auditoria, grep nos fontes do pod por `UserDefaults`, `systemUptime`, `mach_absolute_time`, `volumeAvailableCapacity`, `statvfs`, `activeInputModes`, `creationDate` e `modificationDate` — cada categoria dessas é uma declaração com código de motivo da Apple.
- **Confira o relatório do Xcode antes de subir.** Product > Archive, botão direito no archive > Generate Privacy Report: é o manifesto do app mesclado com o de todos os SDKs. O que aparecer lá de errado vira rejeição ou e-mail do App Store Connect.
- **Novo dado coletado = manifesto e Política de Privacidade juntos.** Os `NSPrivacyCollectedDataTypes` espelham o inventário da política; os da Apple têm que combinar com o que o app realmente processa.
- **Permissões.** O `Info.plist` declara câmera (foto da notinha ou do grupo e QR code de convite), microfone e reconhecimento de fala (conta por voz) e as duas chaves de fotos (`NSPhotoLibraryUsageDescription` e `NSPhotoLibraryAddUsageDescription`). No iOS, escolher uma foto da galeria usa o seletor do sistema pelo `<input type="file">` da WebView, que não pede acesso às fotos; o seletor do `@capacitor/camera` pediria acesso total à biblioteca antes de abrir (`picksGalleryNatively` em `src/lib/capacitor/camera.ts`). O app nunca lê nem grava a galeria por conta própria, mas o plugin recusa qualquer `getPhoto`, inclusive o da câmera, quando falta uma das duas chaves de fotos, então elas existem e o texto delas diz isso. Contatos, localização e rastreamento não existem no iOS e o `scripts/ios-verify-app.sh` recusa essas chaves.
- **Permissão recusada.** O iOS pede cada permissão uma vez só; depois de uma recusa, a única volta é a página do app nos Ajustes. Quando a câmera (notinha ou QR code) ou o microfone e o reconhecimento de fala são recusados, o app diz isso e mostra **Abrir Ajustes**, que navega pra `app-settings:` (`src/lib/capacitor/app-settings.ts`); o Capacitor entrega ao sistema essa URL de fora do app. Android e web mantêm as mensagens de antes.

## CI

Os workflows ficam em `.github/workflows/`. O `CONTRIBUTING.md` detalha cada checagem. Nos PRs, um push novo cancela os runs do push anterior que ainda estão na fila ou rodando (`concurrency` agrupado pelo número do PR); pushes na `main` nunca são cancelados.

| Workflow | Quando | O que checa |
|----------|--------|-------------|
| `ci.yml` | PR, push na `main` | Testes unitários, `tsc --noEmit`, lint, build de produção, testes dos scripts |
| `integration.yml` | PR, push na `main` | `npm run test:integration` contra um Supabase local novo |
| `synthetic.yml` | PR, push na `main` | Sintéticos Playwright contra Supabase local e um build de produção, no Desktop Chrome, iPhone 13 (WebKit) e Pixel 5; dois shards, cada um com os três projetos |
| `migrations.yml` | PR | Segurança das migrations novas, replay num banco independente, comparação do catálogo e do overlay gerenciado nas substituições de linha de base, suite de contrato de integração, invariantes de segurança do banco e `src/types/database.ts` regerado |
| `migration-history.yml` | PR, push na `main` | Migrations aplicadas ficam congeladas; as novas precisam de timestamp único e posterior; uma substituição só passa com autorização exata do manifesto na `main` |
| `android.yml` | PR que mexe em `android/`, `native-shell/`, `capacitor.config.ts`, `package*.json` ou no próprio workflow; push na `main` | Compilação debug nos PRs, sem secrets; AAB release assinado no push na `main` |
| `ios.yml` | PR que mexe em `ios/`, `native-shell/`, `capacitor.config.ts`, `package*.json`, `scripts/ios-verify-*.sh` ou no próprio workflow; disparo manual na `main` | `swift-format lint --strict` nos fontes Swift, build Release pro simulador com Xcode 26.6 fixo, sem secrets, e checagem do `.app` gerado nos PRs; archive assinado, IPA verificado e upload pro TestFlight no disparo manual, depois da aprovação do environment `ios-release` |
| `soak.yml` | Toda noite | Testes de propriedade do ledger com muitas execuções e seed nova; uma falha abre a issue `soak-failure` com a seed |
| `ambient.yml` | A cada 30 min | Sondas sintéticas contra produção; veja [Monitoramento sintético](#monitoramento-sintético) |
| `retarget-stack.yml` | PR mergeado | Reaponta os PRs filhos de um stack pra base do PR mergeado |

### Secrets do build Android (`.github/workflows/android.yml`)

Pull requests que mexem no Android (mesmos caminhos da tabela acima) só compilam um build debug, sem secrets de assinatura. Pushes na `main` geram um AAB release assinado com o projeto Android nativo do Capacitor. A compilação do PR falha se o manifest mesclado declarar alguma permissão de advertising ID; é o `plugins.SocialLogin.providers` no `capacitor.config.ts` que mantém o SDK do Facebook fora do build.

**Secrets obrigatórios do job de release**:
- `ANDROID_KEYSTORE_BASE64`: keystore de release (`.jks`) em Base64
- `KEYSTORE_STORE_PASSWORD`: senha do keystore
- `KEYSTORE_KEY_ALIAS`: alias da chave
- `KEYSTORE_KEY_PASSWORD`: senha do alias
- `GOOGLE_SERVICES_JSON`: `google-services.json` em Base64, pro FCM e o login Google. O job de release falha sem ele.

**versionCode**: usa `github.run_number` (sempre crescente), com `versionName` `1.0.<run_number>`. Pra publicar na Play Store, vale trocar por versionamento por tag.

**Saída do build**: AAB assinado enviado como artefato (`app-release-<run_number>`), guardado por 7 dias.

### Release do iOS (`.github/workflows/ios.yml`)

O job `release` só roda por **Run workflow** na `main` (`workflow_dispatch`) e espera a aprovação de quem revisa o environment `ios-release`. Os secrets de assinatura existem só nesse environment, então nenhum PR os vê, e o workflow não usa `pull_request_target`. O job falha antes de compilar se faltar qualquer item abaixo, se o perfil não for de App Store, se o perfil for de outro time ou se o projeto deixar de ler as variáveis que o job passa.

**Pré-requisitos (uma pessoa, no Apple Developer e no App Store Connect)**: conta no Apple Developer Program; o App ID `ai.dividimos.app` com Sign in with Apple, Push Notifications e Associated Domains; o app criado no App Store Connect; um certificado Apple Distribution exportado como `.p12`; um perfil de distribuição App Store pro `ai.dividimos.app` com esse certificado; uma API key do App Store Connect com papel Developer, que basta pra enviar builds.

**Configuração do environment `ios-release`** (Settings > Environments, com revisores obrigatórios e só a branch `main`):
- Variáveis: `IOS_TEAM_ID` (Team ID), `APPLE_APP_ID_PREFIX` (prefixo do App ID, o mesmo da Vercel), `IOS_GOOGLE_URL_SCHEME` (client iOS do Google invertido, `com.googleusercontent.apps.<id>`).
- Secrets: `IOS_DISTRIBUTION_CERTIFICATE_P12_BASE64` e `IOS_DISTRIBUTION_CERTIFICATE_PASSWORD`, `IOS_PROVISIONING_PROFILE_BASE64`, `IOS_GOOGLE_SERVICE_INFO_PLIST_BASE64` (o `GoogleService-Info.plist` do app iOS do Firebase), `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_API_ISSUER_ID` e `APP_STORE_CONNECT_API_KEY_P8_BASE64`. Gere o Base64 com `base64 -i arquivo | pbcopy`.

**Assinatura**: a configuração Release do alvo usa assinatura manual com `Apple Distribution`, `DEVELOPMENT_TEAM = $(DIVIDIMOS_TEAM_ID)` e `PROVISIONING_PROFILE_SPECIFIER = $(DIVIDIMOS_PROVISIONING_PROFILE)`; as duas variáveis ficam vazias no projeto e o job passa o Team ID e o UUID do perfil, tanto no archive quanto no `ExportOptions.plist`. O certificado entra num keychain temporário com senha aleatória e o perfil vai pra `~/Library/Developer/Xcode/UserData/Provisioning Profiles`. O passo de upload apaga a `.p8` ao terminar, e o último passo apaga keychain, perfil, `.p12`, qualquer `.p8` que tenha sobrado e o plist do Firebase mesmo quando algo falha.

**Versão**: `CFBundleShortVersionString` é o `marketing_version` informado no disparo (`MAJOR.MINOR.PATCH`); `CFBundleVersion` é `<run_number>.<run_attempt>` do workflow, então um novo disparo e um re-run do mesmo job geram builds diferentes e sempre maiores. O job sobrescreve `MARKETING_VERSION` e `CURRENT_PROJECT_VERSION` na linha de comando; os valores do projeto são só de desenvolvimento.

**Verificação antes do upload**: `scripts/ios-verify-release.sh` abre o IPA exportado, roda primeiro as mesmas checagens do `.app` que o PR roda e depois recusa versão diferente da pedida, falta do esquema do Google, `GoogleService-Info.plist` ausente ou de outro bundle, falta do `PrivacyInfo.xcprivacy`, assinatura inválida, `application-identifier` diferente de `APPLE_APP_ID_PREFIX.ai.dividimos.app` (o mesmo App ID do AASA), `aps-environment` que não seja `production`, `get-task-allow`, falta de Sign in with Apple ou do `applinks:www.dividimos.ai`, e perfil vencido, de outro time, com lista de aparelhos (desenvolvimento ou ad hoc) ou que vale pra todos os aparelhos (enterprise).

**Upload**: com `upload` marcado, `xcrun altool --validate-app` e depois `--upload-package --wait` mandam o IPA pro App Store Connect e esperam o processamento, então um erro de validação ou de processamento deixa o job vermelho. O IPA fica 7 dias como artefato. No App Store Connect, responda a declaração de exportação de criptografia do build (o app não declara `ITSAppUsesNonExemptEncryption`) e libere o build pros testadores no TestFlight.

**Archive local**, com o certificado e o perfil instalados no Mac:

```bash
npx cap sync ios   # sem CAPACITOR_DEV, pra empacotar só a URL de produção
xcodebuild -workspace ios/App/App.xcworkspace -scheme Dividimos -configuration Release \
  -destination 'generic/platform=iOS' -archivePath build/Dividimos.xcarchive \
  DIVIDIMOS_TEAM_ID=<TEAM_ID> DIVIDIMOS_PROVISIONING_PROFILE="<nome ou UUID do perfil>" \
  DIVIDIMOS_REQUIRE_FIREBASE=YES GOOGLE_IOS_URL_SCHEME=com.googleusercontent.apps.<id> \
  MARKETING_VERSION=1.0.0 CURRENT_PROJECT_VERSION=<build maior que o último enviado> archive
xcodebuild -exportArchive -archivePath build/Dividimos.xcarchive \
  -exportOptionsPlist <ExportOptions.plist com method app-store-connect> -exportPath build/ipa
scripts/ios-verify-release.sh build/ipa/Dividimos.ipa 1.0.0 <build> <TEAM_ID> <APPLE_APP_ID_PREFIX>
```

Abra o archive no Organizer do Xcode e gere o relatório de privacidade (Generate Privacy Report) antes de cada versão que muda SDKs nativos.

**Quando algo vence**: o certificado Apple Distribution vale um ano e o perfil acompanha o certificado. Quando um deles vencer ou for revogado, gere um novo no Apple Developer (o perfil precisa apontar pro certificado novo), exporte o `.p12`, troque `IOS_DISTRIBUTION_CERTIFICATE_P12_BASE64`, `IOS_DISTRIBUTION_CERTIFICATE_PASSWORD` e `IOS_PROVISIONING_PROFILE_BASE64` no environment e rode o job de novo. Uma API key do App Store Connect revogada se troca gerando outra e atualizando os três secrets `APP_STORE_CONNECT_API_*`. A key APNs do Firebase e a key de Sign in with Apple não vencem.

**Xcode**: as duas jobs usam o Xcode 26.6 da imagem `macos-26`. A partir de abril de 2027, a App Store só aceita builds com o SDK do iOS 27; troque o `xcode-select` do job antes disso.

### Versão mínima do app nativo

O código web verifica a compatibilidade do app instalado antes de liberar as telas, inclusive o login. Os mínimos ficam em `MINIMUM_NATIVE_BUILDS`, em `src/lib/native-version.ts`, separados por plataforma. `0` desliga a verificação daquela plataforma; os dois começam em `0`. Quando o mínimo está ativo, `App.getInfo().build` lê a versão de build no aparelho, sem chamada ao servidor. No Android, esse valor é o `versionCode`, não o `versionName`.

Aumente o mínimo só quando o código web precisar de uma mudança incompatível no app nativo, como um plugin ou uma correção obrigatória da ponte nativa. Primeiro publique e confira a disponibilidade do build compatível na Play Store para todo o público afetado; depois altere `android` para o menor `versionCode` compatível e faça o deploy web. Use um inteiro não negativo e seguro. Não aumente o mínimo por uma mudança só de interface e não bloqueie uma versão cuja substituta ainda está em revisão ou em distribuição parcial.

Build abaixo do mínimo vê “Atualize o Dividimos” e o botão para a Play Store. Abrir ou fechar a loja não libera o app: depois de instalar a atualização, abra o Dividimos de novo. Se a leitura da versão falhar, o app não libera as telas e oferece “Tentar novamente”. Web e PWA não são bloqueados. A verificação roda no aparelho, depois da hidratação: com a regra ativa, uma build desatualizada chega a montar as telas da rota por alguns instantes até a leitura local concluir e o bloqueio assumir. Mantenha `ios: 0` enquanto não houver app iOS publicado e um link real da App Store configurado.

Antes de subir o mínimo, confira um build abaixo, um igual e um acima dele no Android, incluindo a entrada por `/auth` e por link. Em um bloqueio indevido, corrija o mínimo e publique o código web novamente; use `0` para desativar a regra. A mudança vale quando o aparelho carregar o novo código web. A página nativa de falha de conexão não executa essa verificação.

### Ciclo de desenvolvimento mobile

A WebView do Capacitor carrega o servidor de dev rodando, não um export estático, então o `npm run dev` precisa estar de pé em outro terminal.

```bash
npm run cap:dev:android                                  # emulador, host em 10.0.2.2
scripts/cap-dev.sh android --device --run                # aparelho via USB; redireciona a porta 3000 com adb reverse
LAN_IP=192.168.0.14 scripts/cap-dev.sh android --device  # aparelho via Wi-Fi, abre o Android Studio
```

Precisa do JDK 21 e do platform-tools do Android SDK no `PATH`. Inspecione a WebView pelo Chrome do desktop em `chrome://inspect`. Depois de mudar o `capacitor.config.ts` ou o manifest, rode `npx cap sync android` e recompile; compilar não prova que o teclado se comporta.

O app embarca só a `native-shell/offline.html` como fallback. Em builds de produção, o `server.errorPath` do Capacitor mostra a página só em falhas de rede ou erros HTTP 5xx no carregamento completo; páginas 4xx renderizam normalmente. O botão "Tentar novamente" abre `https://www.dividimos.ai/`. Depois de puxar mudanças em `native-shell/` ou `capacitor.config.ts`, rode `npx cap sync android` antes de compilar no Android Studio, porque os assets sincronizados e as flags de providers do SocialLogin ficam fora do Git. A página não tem acesso aos plugins, então o `MainActivity` fecha o app quando o usuário aperta voltar nela; sem isso o voltar recarregaria a página que falhou e cairia de novo no fallback.

No iOS, o projeto fica em `ios/App` e usa CocoaPods, não Swift Package Manager: o hook do `@capgo/capacitor-social-login` só tira o SDK do Facebook do build pelo podspec, e o pacote Swift dele sempre linka esse SDK. O `ios.includePlugins` do `capacitor.config.ts` deixa o `@capacitor-community/contacts` fora do iOS, porque a importação de contatos só existe no Android. Um plugin nativo novo precisa entrar nessa lista.

Pra desenvolver no iOS, instale o Xcode 26 ou mais novo (o build de CI usa o 26.6) e o CocoaPods 1.17.0, a versão gravada no `Podfile.lock` e fixada na CI (`brew install cocoapods` instala a mesma enquanto ela for a atual; senão, `sudo gem install cocoapods -v 1.17.0`), e rode `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer` uma vez. O simulador não precisa de conta da Apple; um iPhone físico precisa de um time de assinatura no Xcode.

```bash
npm run cap:dev:ios                                     # simulador; a WebView abre http://localhost:3000
DEV_SERVER_URL=https://<túnel> scripts/cap-dev.sh ios --device --run  # iPhone, pelo túnel HTTPS
npm run cap:open:ios                                    # abre ios/App/App.xcworkspace no Xcode
```

O simulador divide a rede com o Mac, então usa `localhost`. O iPhone não tem redirecionamento de porta por USB, então o script exige `DEV_SERVER_URL` ou `LAN_IP` com `--device`. Com `LAN_IP`, o servidor de dev precisa do mesmo IP (`LAN_IP=192.168.0.14 npm run dev`): o Next só entrega o hot reload a `localhost` e aos hosts de `allowedDevOrigins` (`next.config.ts`), e sem isso a WebView recarrega sem parar e não responde ao toque. Nenhum dos dois precisa de exceção de ATS, porque o iOS não aplica ATS a `localhost` nem a endereços IP; o `Info.plist` não declara `NSAppTransportSecurity`. Inspecione a WebView pelo Safari do Mac em Desenvolver. O `cap-dev.sh` grava a URL de dev em `ios/App/App/capacitor.config.json`; rode `npx cap sync ios` sem `CAPACITOR_DEV` antes de arquivar, e o `scripts/ios-verify-app.sh` recusa um `.app` com URL de dev, cleartext, ATS aberto, permissão que nenhum recurso pede ou framework desativado.

Em `http://<LAN_IP>` a WebView não é um contexto seguro, então não existem `crypto.subtle` nem `crypto.randomUUID`: o login nativo falha antes de abrir o painel do provedor, e o app logado quebra ao carregar, porque o `bill-store` gera ids com `crypto.randomUUID`. Com `LAN_IP`, só as páginas públicas funcionam. Pra usar o app no iPhone com o servidor de dev, exponha o `npm run dev` e o Supabase local por HTTPS (por exemplo, `cloudflared tunnel --url http://localhost:3000` e outro túnel pra porta 54321), rode `DEV_SERVER_URL=https://<túnel-do-dev> scripts/cap-dev.sh ios --device` e suba o servidor com o mesmo `DEV_SERVER_URL` e `NEXT_PUBLIC_SUPABASE_URL=https://<túnel-do-supabase>`. Desligue os túneis ao terminar: o Supabase local usa chaves de demonstração públicas.

O scheme compartilhado é `Dividimos` (`ios.scheme` no `capacitor.config.ts`). O alvo é só iPhone (`TARGETED_DEVICE_FAMILY = 1`), com iOS 15.0 mínimo, o maior mínimo entre os plugins instalados. `MARKETING_VERSION` e `CURRENT_PROJECT_VERSION` ficam no projeto como valores de desenvolvimento.

```bash
xcodebuild -workspace ios/App/App.xcworkspace -scheme Dividimos -configuration Release \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath build/ios CODE_SIGNING_ALLOWED=NO build
scripts/ios-verify-app.sh build/ios/Build/Products/Release-iphonesimulator/App.app
```

No iOS, o Capacitor só mostra o `server.errorPath` quando o carregamento falha na rede. O `MainViewController` (`ios/App/App/MainViewController.swift`) cancela as respostas 5xx do app hospedado, o que leva à mesma `offline.html` que o Android mostra, e troca os botões do `confirm()` do JavaScript, que o Capacitor escreve em inglês, por Cancelar e OK. Builds de dev não têm `errorPath`, então a página de erro do Next continua aparecendo neles.

O push do iOS usa o Firebase Messaging pelo CocoaPods (`FirebaseMessaging ~> 12.19` no `Podfile`). O `AppDelegate` entrega o token APNs ao Firebase e só repassa o token FCM ao evento `registration` do `@capacitor/push-notifications`; o `Info.plist` desliga o swizzling (`FirebaseAppDelegateProxyEnabled`) e o auto-init (`FirebaseMessagingAutoInitEnabled`), então nenhum token existe antes do consentimento da conta. O plugin local `FcmToken` (`ios/App/App/FcmTokenPlugin.swift`) apaga o token FCM no logout e na troca de conta, como o `unregister()` do Android já faz. O Firebase 12 marca `token(completion:)` e `deleteToken(completion:)` como obsoletos em favor do registro por Installation ID, mas o servidor envia por token FCM (`message.token`), então o app continua nessas APIs e o build mostra dois avisos de depreciação. O Google também anunciou que o Firebase para de publicar versões novas no CocoaPods depois de outubro de 2026; as versões travadas no `Podfile.lock` continuam funcionando, e trocar o projeto inteiro pra Swift Package Manager depende do `@capgo/capacitor-social-login` parar de linkar o SDK do Facebook no pacote Swift.

Pra testar push num iPhone, coloque o `GoogleService-Info.plist` do app iOS do Firebase em `ios/App/App/` (o arquivo fica fora do Git). Sem ele o app compila e roda, mas o registro de push falha com uma mensagem explícita. O build de release exige o arquivo (`DIVIDIMOS_REQUIRE_FIREBASE=YES` no `ios/App/copy-firebase-config.sh`). O `App.entitlements` declara `aps-environment = development`; o export pra App Store troca pra `production` com o perfil de distribuição.

## Testes

O Dividimos tem três camadas de teste: **unitários**, **integração** e **sintéticos (E2E)**. O `TESTING.md` é o guia detalhado das três. Mudanças de UI também exigem verificação visual no navegador; agentes seguem `agent-guidance/VISUAL_CHANGES.md`.

Os testes unitários usam Vitest com React Testing Library e ficam ao lado do código, com sufixo `.test.ts`/`.test.tsx`.

- **Configuração**: `vitest.config.mts` com dois projetos: `node` para `*.test.ts` e `dom` (happy-dom) para `*.test.tsx`, ambos com os paths do tsconfig. Teste que precisa de `window`, `document` ou render do React é `.test.tsx`.
- **Setup**: `src/test/setup.ts` mocka `server-only` e o `localStorage` para os dois projetos; `src/test/setup-dom.ts` traz os matchers do jest-dom, o cleanup do Testing Library e um mock do Framer Motion.
- **Propriedades**: invariantes do ledger e do dinheiro rodam como propriedades do fast-check; `PROPERTY_RUNS` define o número de execuções.

Os testes de integração rodam contra um Supabase local de verdade. As suites de RPC ficam em `src/lib/ledger/*.integration.test.ts`; rotas de API (`src/app/api/**`), o rate limiter (`src/lib/rate-limit*.integration.test.ts`) e os invariantes do ledger cifrado (`src/test/ledger-invariants.integration.test.ts`) têm as suas.

- **Configuração**: `vitest.integration.config.mts` com ambiente node, timeout de 30s e execução sequencial.
- **Setup**: `src/test/integration-setup.ts` conecta com a service role e apaga os usuários de teste depois de cada execução.
- **Helpers**: `src/test/integration-helpers.ts` tem `createTestUser`, `createTestUsers`, `authenticateAs`, os auxiliares de ator com chave (`createE2eeActor` e os construtores de argumentos), `withPg` (acesso direto via `pg`) e `expectRpcError`. `src/test/e2ee-actor-fixtures.ts` monta grupos com chave, contas e pagamentos assinados.
- **Rodando localmente**:

```bash
supabase db reset
npm run test:integration
```

- **Escrevendo testes de integração**: use o sufixo `.integration.test.ts` e envolva em `describe.skipIf(!isIntegrationTestReady)` pra pular quando faltarem as variáveis. O comportamento do SQL é coberto inteiro por essas suites em TypeScript.

**Mudança de migration com lógica precisa de teste de integração.** Todo RPC, tópico de realtime, trigger ou constraint novo ou alterado em `supabase/migrations/` precisa de cobertura de comportamento em `*.integration.test.ts`: caminho feliz, recusa pra quem não é membro e os casos de borda que o SQL protege (locks, validação, checagem de membership). O replay e as checagens de segurança provam que o SQL aplica e que as permissões são seguras; não substituem teste de comportamento.

Os testes sintéticos (`e2e/synthetic/*.spec.ts`) percorrem jornadas reais pela UI, rotas de API, auth e banco, com dados semeados por teste via `SeedHelper`.

## Conceitos-chave

**Autenticação**: Supabase Auth com ID token do Google em todas as plataformas e Sign in with Apple no app iOS. Sem telefone, sem 2FA. A identidade é o id do usuário no Supabase, nunca o e-mail: um endereço "Ocultar meu e-mail" da Apple não é comparado com contas existentes, e juntar Apple e Google numa conta só acontece pelo `linkIdentity` da sessão aberta. No primeiro login, o trigger `on_auth_user_created` cria o perfil com um handle derivado do nome. O onboarding termina quando a pessoa confirma o handle e o aparelho registra as chaves da conta e sela o cofre Pix (`complete_keyed_onboarding`).

**Segurança da chave Pix**: a chave mora no cofre do aparelho e só sai dele como cifra — selada pra conta (`users.pix_ct`) e pra cada grupo na época vigente (`group_member_pix`); o servidor nunca vê a chave nem deriva nada dela. O Copia e Cola é montado no aparelho (`src/lib/pix.ts`) com o valor exato da transferência escolhida, e a máscara exibida é derivada pelo cofre (`src/lib/e2ee/pix-vault.ts`). `src/lib/crypto.ts` (AES-256-GCM) protege só os segredos de servidor: inscrições de push e credencial Apple. Tipos de chave: `cpf`, `email`, `phone`, `random`.

**Descoberta de usuários**: sem listagem. A pessoa é adicionada pelo `@handle` exato, pra evitar enumeração. `GET /api/users/lookup` chama o RPC `lookup_user_by_handle`, que só a service role executa, casa o handle completo de quem já fez onboarding e expõe só id, handle, nome, avatar e a marca de bot.

**Exclusão de conta.** `POST /api/account/delete` recebe exatamente `{ "confirmation": "EXCLUIR", "expectedUserId": "<id>" }`. O servidor usa o id do token e recusa se for diferente do id confirmado no aparelho. Uma conta ligada à Apple sem token de revogação recebe 409 `apple_reauthorization_required` antes de qualquer escrita. No iOS, o app pede uma nova autorização da Apple, envia o código pra `/api/auth/apple/credential` e repete a exclusão da mesma conta. Fora do iPhone, a tela orienta a concluir no app. O RPC `delete_account` anonimiza a conta sem reescrever saldos que outras pessoas ainda precisam consultar. O servidor revoga a autorização da Apple, encerra a identidade no Auth e responde 200. Se a revogação ou o Auth falhar, responde 503 e permite tentar de novo. Toda resposta usa `Cache-Control: private, no-store`. No onboarding, "Usar outra conta" usa a mesma exclusão.

**Grupos e DMs**: convite por `@handle`, e o membro precisa aceitar (confirmação mútua). Membros aceitos e convidados podem estar numa conta, mas só os aceitos leem saldos, contas e chat do grupo; quem está convidado recebe um snapshot reduzido. Todo RPC garante isso checando membership. Uma conversa 1-a-1 é uma linha de `groups` com `kind = 'dm'`, então chat, eventos e saldos funcionam igual nos dois.

**Exclusão no aparelho**: quando a exclusão da conta é confirmada pelo servidor, o cliente limpa tudo o que é daquela conta: o store em IndexedDB, os rascunhos de conta (chave viva e arquivada), as preferências de confirmação, o tour de onboarding e o consentimento de push daquela conta. Se alguma limpeza falha, o app abre a página pública de exclusão com um aviso para limpar os dados do app no aparelho, em vez de fingir que apagou.

**Cliente local-first**: as telas leem o store Zustand (`src/stores/app-store.ts`, salvo em IndexedDB via `src/lib/idb-storage.ts`) e nunca consultam o Supabase direto. Toda a rede mora em `src/lib/sync/`: um snapshot de bootstrap no login, mutations otimistas que desfazem por entrada se falharem e reconciliam com `refreshGroup`, e broadcasts de realtime nos tópicos privados `group:`, `user:` e `assignment:`. `/app/**` é um shell estático pré-renderizado, servido cache-first pelo `public/sw.js`. No logout, o cliente apaga o cache do shell (e o de avatares) via `clearSessionCaches` em `src/lib/platform/session-caches.ts`, então reabrir o app sem sessão passa pelo servidor, que redireciona pra `/auth`, ou, offline, pela página offline.

**Modelo de conta (inspirado no Splitwise)**: toda conta pertence a um grupo. Dois tipos: `single_amount` (um total dividido entre os participantes) e `itemized` (itens atribuídos por pessoa). Os passos do wizard saem do tipo da conta.

**Ciclo de vida da conta: ativa ⇄ excluída**:
1. **Ativa**: o primeiro append grava a versão 1 assinada; cada edição acrescenta uma linha em `ledger_expense_versions` (`money_ct` e `content_ct` novos, mesma cadeia de hashes) e sobe o `current_version_no`. Os appends mandam `expected_version_no`; se não bater, o RPC recusa com `stale_version` em vez de sobrescrever uma edição concorrente, e o cliente mostra um erro de "recarregue e tente de novo".
2. **Excluída**: o append de exclusão marca `status = 'deleted'`; o de restauração traz de volta. Todas as versões continuam no histórico; nada é apagado.

**Fatos e projeção do ledger**: `ledger_expense_versions` e `ledger_settlements` são os únicos fatos financeiros (com `ledger_membership_facts` e `ledger_guests` completando o quadro). Não existe saldo no banco: cada aparelho confere as assinaturas e dobra os fatos na própria projeção, com centavos exatos. Veja [Como o saldo fecha](#como-o-saldo-fecha).

**Pagamentos**: quem pagou ou quem recebeu registra o pagamento (`append_settlement`), que puxa os dois saldos em direção a zero no dobramento e é idempotente por `operation_id`. Qualquer um dos dois pode anular (`append_settlement_void`), e os saldos voltam.

**Transferências na leitura**: `transfersFromBalances` em TypeScript tira as transferências dos saldos dobrados com o algoritmo guloso de dois ponteiros (maior devedor paga maior credor), coberto por propriedades e suites de integração — o servidor não participa. Usa no máximo uma transferência a menos que o número de saldos diferentes de zero; é uma heurística, não um mínimo garantido.

**Salas de itens**: uma sala prepara um cupom escaneado. O anfitrião cria a sala com os itens e um token de entrada; quem tem o link entra (`join_assignment_room`, logado ou como convidado com nome) e recebe um token de membro. As marcações ficam em ticks (120 por milésimo de unidade), então metade, um terço e quantidades exatas dividem sem arredondar. Cada marcação manda a `revision` esperada do item, e as ações do anfitrião mandam a da sala, então uma corrida falha com `stale_version`. `close_assignment_room` exige todos os itens com dono. `finalize_assignment_room` confere o fechamento da sala, convida pro grupo de destino quem entrou com conta e grava a versão 1 assinada que o anfitrião selou no próprio aparelho a partir das marcações — o id da sala vira o `client_id` da conta. Quem entrou sem conta reivindica a parte depois com `redeem_assignment_room_ledger_guest`.

Quando a sala aponta pra um grupo existente, quem já é membro aceito do grupo não precisa do link: `list_open_assignment_rooms` lista as salas abertas do grupo, e `enter_group_assignment_room` confere se a pessoa é membro e emite o mesmo token de membro que o link emite. O link com QR continua valendo pra quem está de fora.

Uma sala também pode apontar pra uma DM. Ela nasce só com o anfitrião (`create_assignment_room` recusa outro participante com `invalid_argument`), e o link (`join_assignment_room`) aceita apenas as duas pessoas da conversa entrando com a própria conta; visitante anônimo, terceira conta ou par bloqueado recebem `dm_room_pair_only`. `enter_group_assignment_room` e `list_open_assignment_rooms` funcionam igual aos grupos, `list_hosted_assignment_rooms` usa o nome da outra pessoa como `groupName`, e `finalize_assignment_room` registra a conta na própria DM.

Cada sala de grupo existente tem um resumo único (`assignment_room_summary_json`, com progresso de itens e avatares de quem já marcou): as entradas de `list_open_assignment_rooms` e o evento `assignment_room_opened` servido pelo novo `get_conversation_v2` carregam esse resumo, e toda mutação da sala o publica como evento `assignment_room` no tópico `group:<id>`, então o card do chat e a lista de contas abertas mostram o progresso ao vivo.

O anfitrião anuncia a sala com `announce_assignment_room`, que grava o evento `assignment_room_opened` (um por sala, idempotente) e dispara o push "abriu a conta" pros membros aceitos, menos quem abriu.

**Notificações (por eventos)**: toda ação financeira ou de membros grava uma linha em `group_events`, que alimenta o feed de atividade, os cards de sistema do chat e o push. O cliente manda o id do evento pra `/api/notify`, que reivindica a linha uma vez (`notified_at`) e distribui por tipo e pela preferência de cada pessoa. O push padrão usa texto genérico, sem nomes nem valores. Membros aceitos que arquivaram o grupo ainda recebem eventos de dinheiro e lembretes; os demais eventos respeitam o arquivamento. `send_nudge` não lê valores. Bloqueio entre as contas, convite ainda não aceito e DM encerrada impedem o envio. Um lembrete entregue conta por 24h pro limite de cada par no grupo; um que não chegou conta por cinco minutos (`nudge_cooldown`). O evento `assignment_room_opened` de salas de itens é invisível pro feed: builds instalados decodificam eventos contra uma lista fechada, então `get_ledger_activity` e `get_ledger_conversation` o excluem e ele não acende o sino de atividade (o `lastEventId` continua contando pra disparar o refresh); quem tem o build novo fica sabendo pela tela do grupo.

**Dinheiro**: sempre centavos inteiros no store, nos tipos e no banco, com teto de `MAX_EXPENSE_CENTS = 99_999_999` por conta. Nunca ponto flutuante em conta; `src/lib/expense-money.ts` é o único dono do teto e da fórmula da taxa. A descrição de cada item tem o mesmo teto dos dois lados (240 caracteres, `MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS`). `formatBRL` converte pra exibição. Toda igualdade de item, parte, pagador e taxa é exata (sem tolerância de centavo).

**Distribuição da taxa**: a taxa de serviço é guardada em pontos-base inteiros (`service_fee_bps` na versão da conta, de 0 a 10.000), calculada com arredondamento half-up não negativo de `subtotal * basisPoints / 10_000` e distribuída na proporção do consumo de itens. Taxas fixas são em centavos, divididas igualmente entre todos os participantes.

Fluxo de contribuição e regras de revisão estão no `CONTRIBUTING.md`. Regras pra agentes, no `AGENTS.md`.

## Licença

Privado. Todos os direitos reservados.
