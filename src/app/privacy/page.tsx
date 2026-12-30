import type { Metadata } from "next";
import { BRAND } from "@/shared/kernel/brand";
import { PublicLink, PublicPage } from "@/shared/ui/public-page";

export const metadata: Metadata = {
  title: "Política de Privacidade",
};

export default function PrivacyPage() {
  return (
    <PublicPage title="Política de Privacidade" note="Última atualização: 30 de dezembro de 2026">
      <div className="mt-8 space-y-6 text-sm leading-relaxed text-foreground/90">
        <section>
          <h2 className="text-base font-semibold">1. Dados que coletamos</h2>
          <p className="mt-2">
            O Dividimos usa os dados abaixo para manter sua conta, dividir despesas e permitir as
            interações que você escolhe no app.
          </p>
          <ul className="mt-2 list-inside list-disc space-y-1 text-muted-foreground">
            <li>
              <strong className="text-foreground">Conta e perfil:</strong> nome, e-mail e endereço
              da foto de perfil recebidos no login com Google ou Apple, além do nome e do handle que
              você usa no Dividimos, e suas preferências. No login com a Apple, você escolhe
              compartilhar seu nome e e-mail; se escolher ocultar o e-mail, a Apple envia um
              endereço alternativo que encaminha as mensagens para você.
            </li>
            <li>
              <strong className="text-foreground">Chave Pix:</strong> se você cadastrar uma chave, ela é
              criptografada no seu aparelho antes de ir para o nosso banco, e o servidor não consegue abri-la.
              Para os grupos gerarem códigos Pix, seu aparelho também guarda no banco uma cópia criptografada
              da chave para cada grupo de que você participa. O tipo e o trecho mascarado são calculados no
              aparelho.
            </li>
            <li>
              <strong className="text-foreground">Despesas e grupos:</strong> ao registrar uma
              despesa, seu aparelho criptografa o título, o estabelecimento, a data da despesa,
              o total, as taxas e os itens, com quantidades e preços. Também criptografa quem
              adiantou quanto, como a despesa foi dividida, a parte de cada pessoa, quem ficou com
              cada item e por quanto, e os nomes dos convidados, inclusive os vindos de contatos.
              Nos pagamentos registrados, o aparelho criptografa o valor. Para controlar o acesso,
              validar operações e sincronizar os registros, o serviço vê nomes e fotos de grupos,
              quem foi convidado, quem entrou ou saiu e os identificadores de grupos, despesas,
              pagamentos, contas e convidados. Também vê quem criou ou alterou uma despesa, de quem
              para quem foi registrado um pagamento e se houve autorização para registrar um valor
              acima do saldo. Se o pagamento foi feito a partir de uma conta, o servidor sabe que
              ele veio de uma conta, mas não de qual. O serviço vê ainda a ordem, as versões e
              quando os registros foram gravados ou cancelados.
            </li>
            <li>
              <strong className="text-foreground">Cobranças rápidas:</strong> o valor, a descrição
              opcional e a situação de cada cobrança que você cria para receber por Pix.
            </li>
            <li>
              <strong className="text-foreground">Conversas e segurança:</strong> o aparelho
              criptografa o texto da mensagem antes de enviar. O serviço guarda quem enviou, a conversa,
              a data, os registros de leitura e os bloqueios. Ao denunciar uma mensagem, você confirma
              o envio de uma cópia legível do texto e dos detalhes que escrever à moderação.
            </li>
            <li>
              <strong className="text-foreground">Recursos de IA:</strong> a imagem do cupom ou da
              nota, o áudio gravado ou a transcrição da sua fala, o texto digitado para interpretar
              uma despesa e os nomes e handles dos participantes usados nessa interpretação. Esses
              dados só saem do dispositivo quando você usa o recurso depois de permitir o uso de
              IA.
            </li>
            <li>
              <strong className="text-foreground">Notificações:</strong> se você ativar
              notificações, guardamos o token do Firebase Cloud Messaging (FCM) do dispositivo ou a
              inscrição de Web Push do navegador, criptografados no nosso banco e ligados à sua
              conta.
            </li>
            <li>
              <strong className="text-foreground">Proteção contra abuso:</strong> usamos o
              identificador da sua conta e contadores de requisições para limitar o uso das APIs. Quem
              digita o número de uma sala pode não ter conta, então contamos as tentativas erradas
              pelo endereço IP.
            </li>
          </ul>
        </section>

        <section>
          <h2 className="text-base font-semibold">2. Como usamos seus dados e a permissão de IA</h2>
          <ul className="mt-2 list-inside list-disc space-y-1 text-muted-foreground">
            <li>Autenticar sua conta e manter sua sessão.</li>
            <li>
              Sincronizar despesas e pagamentos para que os aparelhos com acesso calculem os saldos
              e mostrem o histórico.
            </li>
            <li>Gerar códigos Pix Copia e Cola para pagamentos feitos fora do Dividimos.</li>
            <li>Manter conversas, convites, salas de divisão de itens e as notificações que você ativar.</li>
            <li>
              Interpretar cupons, voz e texto para sugerir o preenchimento de despesas, que você
              revisa antes de confirmar.
            </li>
            <li>Aplicar bloqueios, analisar denúncias e proteger o app contra abuso.</li>
          </ul>
          <p className="mt-2">Podemos usar esses dados por três motivos:</p>
          <ul className="mt-2 list-inside list-disc space-y-1 text-muted-foreground">
            <li>
              <strong className="text-foreground">Para o app funcionar:</strong> sem os dados de conta,
              grupos, despesas, pagamentos e conversas, não dá para entregar o serviço que você pediu.
            </li>
            <li>
              <strong className="text-foreground">Porque você permitiu:</strong> vale para os recursos de
              IA e para as notificações. Você pode mudar de ideia quando quiser.
            </li>
            <li>
              <strong className="text-foreground">Para manter o app seguro:</strong> temos interesse
              legítimo em impedir abuso e analisar denúncias.
            </li>
          </ul>
          <p className="mt-2">
            Antes do primeiro uso de um recurso de IA, o app pede uma permissão específica,
            separada da aceitação destes termos e desta política. A resposta fica guardada no
            próprio dispositivo, para a sua conta: em outro dispositivo, ou com outra conta no
            mesmo dispositivo, o app pergunta de novo.
          </p>
          <p className="mt-2">
            Se você não permitir, continua preenchendo despesas à mão e usando o chat comum.
            Recusar ou fechar o pedido não envia a imagem, o áudio ou o texto. Permitir o uso de IA
            não substitui as permissões de câmera e microfone do dispositivo.
          </p>
          <p className="mt-2">
            Para revogar, abra Configurações &gt; Inteligência artificial &gt; Revogar permissão.
            A revogação vale para o dispositivo em que você a fez e não recolhe dados que já foram
            enviados.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">3. Para onde os dados vão</h2>
          <p className="mt-2">
            Não vendemos seus dados. Para os recursos do app funcionarem, os dados passam pelos
            serviços e pessoas abaixo, conforme o que você usa.
          </p>
          <ul className="mt-2 list-inside list-disc space-y-1 text-muted-foreground">
            <li>
              <strong className="text-foreground">Supabase:</strong> autenticação, banco de dados e
              fotos de grupos. Recebe o conteúdo criptografado de despesas e pagamentos e os dados
              que organizam esses registros, além de dados de conta, perfil, grupos, conversas,
              salas, preferências, notificações e segurança.
            </li>
            <li>
              <strong className="text-foreground">Vercel:</strong> hospeda o site e as APIs do
              Dividimos. Os dados enviados às nossas APIs passam por essa infraestrutura, inclusive
              os pedidos de IA encaminhados ao Google.
            </li>
            <li>
              <strong className="text-foreground">Google Gemini:</strong> recebe a imagem do cupom
              ou da nota para extrair itens e valores. Na despesa por voz, pode receber o áudio
              gravado para transcrever e recebe a transcrição para interpretar a despesa. Na
              entrada de texto com IA, recebe o texto digitado. A interpretação de voz e de texto
              também envia nomes e handles dos participantes, para identificar quem entrou na
              divisão. Valores e qualquer outra informação que você incluir na imagem, na fala ou no
              texto vão junto.
            </li>
            <li>
              <strong className="text-foreground">Serviço de fala do celular ou do navegador:</strong>{" "}
              dependendo do aparelho, a voz é reconhecida pelo serviço do sistema ou do navegador
              antes de a transcrição seguir para o Dividimos e o Gemini. Esse serviço pode enviar o
              áudio para servidores do Google ou da Apple; o reconhecimento não é garantidamente
              local. Quando o app usa o próprio gravador, o áudio segue pela nossa API até o
              Gemini.
            </li>
            <li>
              <strong className="text-foreground">Serviços de notificação:</strong> o FCM e os
              serviços de Web Push recebem o necessário para entregar as notificações. Os avisos
              financeiros são genéricos: não incluem o título da despesa, o valor nem a sua parte.
              Outros avisos podem identificar pessoas e grupos. No iPhone, as notificações também
              passam pelo serviço de notificação da Apple (APNs). Tokens e inscrições ficam
              criptografados no nosso banco.
            </li>
            <li>
              <strong className="text-foreground">Telegram:</strong> as denúncias vão para o canal
              de moderação da equipe, com o identificador da denúncia, o motivo e, quando houver, os
              handles de quem denunciou e de quem foi denunciado, o identificador do grupo, os detalhes e
              um trecho do texto denunciado. A denúncia e a cópia legível do texto ficam no painel da
              moderação e no banco, com acesso restrito à equipe.
            </li>
            <li>
              <strong className="text-foreground">Outras pessoas no Dividimos:</strong> nome,
              handle e foto identificam seu perfil. Quem participa vê as despesas, divisões,
              pagamentos e conversas a que tem acesso. No perfil, os outros não veem sua chave Pix nem o
              trecho mascarado. Em cada grupo, quem participa e não está bloqueado com você consegue abrir
              sua chave Pix completa no próprio aparelho, mesmo sem saldo a te pagar; o app só mostra o
              código Pix a quem tem saldo a te pagar nesse grupo e quando você mesmo gera um código, como na
              cobrança rápida. Quem recebe ou lê o código vê a chave completa. Quando alguém sai de um grupo,
              sua chave fica indisponível nele até o Dividimos abrir de novo em um aparelho seu.
            </li>
            <li>
              <strong className="text-foreground">Contatos e WhatsApp:</strong> ao escolher um
              contato para uma despesa, o nome dele, ou o número quando o contato não tem nome, vira
              o nome de um convidado. Esse nome é guardado de forma criptografada na despesa e
              pode ser aberto no aparelho de quem tem acesso. Fora desse uso, o telefone fica
              no dispositivo para montar links de convite ou de compartilhamento no WhatsApp.
              Ao abrir um desses links, o número e o texto seguem para o WhatsApp.
            </li>
          </ul>
          <p className="mt-2">
            Esses serviços têm regras próprias de tratamento e retenção. Não conseguimos apagar,
            pelo Dividimos, dados que Google, Apple, Telegram ou outros serviços já tenham
            recebido.
          </p>
          <p className="mt-2">
            Nosso banco de dados fica em São Paulo, no Brasil. A União Europeia reconhece que a lei
            brasileira protege dados pessoais tão bem quanto a dela. Google, Apple, Vercel e Telegram
            podem tratar dados em outros países, inclusive nos Estados Unidos.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">4. Permissões e dados no dispositivo</h2>
          <ul className="mt-2 list-inside list-disc space-y-1 text-muted-foreground">
            <li>
              <strong className="text-foreground">Microfone:</strong> usado quando você escolhe a
              despesa por voz. A fala passa pelo reconhecedor do aparelho ou do navegador, ou é
              gravada por um instante e enviada à nossa API para o Gemini transcrever. No iPhone, o
              app pede a permissão de microfone e a permissão de reconhecimento de fala do sistema;
              nesse caso, o áudio é processado pelo serviço de reconhecimento de fala da Apple, que
              pode ocorrer nos servidores da Apple, e a transcrição só segue para o Gemini se você
              permitir o uso de IA.
            </li>
            <li>
              <strong className="text-foreground">Câmera e fotos:</strong> usadas quando você
              escaneia um cupom ou uma nota, lê um QR code ou escolhe a foto de um grupo. No iPhone,
              a permissão de câmera cobre a foto do cupom, a foto do grupo e a leitura de QR codes;
              escolher uma foto da galeria usa o seletor do sistema, sem dar ao Dividimos acesso à sua
              galeria, e o Dividimos não grava nada nela. A imagem do cupom enviada para interpretação
              segue para o Gemini.
              Fotos escolhidas para um grupo ficam no armazenamento do Supabase.
            </li>
            <li>
              <strong className="text-foreground">Imagens compartilhadas por outros apps:</strong>{" "}
              quando você compartilha uma imagem com o Dividimos, ela fica só no seu aparelho até você
              dizer o que ela é. Se for uma conta, ela segue o mesmo caminho da foto de um cupom. Se for
              um comprovante, ela não sai do aparelho: serve só para você conferir o valor. O app apaga
              a imagem quando você termina, fecha a tela ou sai da conta. Se ela ficar esquecida por mais
              de uma hora, o app apaga quando abrir de novo.
            </li>
            <li>
              <strong className="text-foreground">Contatos:</strong> você escolhe os contatos no
              aparelho, sem enviar sua agenda ao Dividimos. O nome do contato escolhido para uma
              despesa, ou o número quando não há nome, vira o nome de um convidado. Fora desse uso,
              o telefone serve para montar o link do WhatsApp. Não criamos nem alteramos contatos.
              No Android, a permissão de escrita aparece junto porque o plugin de contatos exige
              as duas; o Dividimos não escreve na sua agenda. No iPhone, importar contatos não
              está disponível.
            </li>
            <li>
              <strong className="text-foreground">Notificações:</strong> são opcionais. Dá para
              desligar no app ou nas configurações do aparelho; desligar no app remove a inscrição
              do nosso serviço.
            </li>
            <li>
              <strong className="text-foreground">Armazenamento local:</strong> o app guarda no
              dispositivo os dados sincronizados, rascunhos, preferências e a sua resposta à
              permissão de IA. A exclusão da conta apaga esses dados da conta no dispositivo em que
              você conclui a exclusão.
            </li>
          </ul>
          <p className="mt-2">
            O Dividimos não coleta o identificador de publicidade e não usa ferramentas de
            analytics no app.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">5. Segurança</h2>
          <p className="mt-2">
            A comunicação com nossos servidores usa HTTPS. Sua chave Pix é criptografada com AES-256-GCM no seu
            aparelho, e só os seus aparelhos e os das pessoas dos seus grupos conseguem abri-la. Tokens do FCM e
            inscrições de Web Push são criptografados com AES-256-GCM antes de irem para o banco.
          </p>
          <p className="mt-2">
            O acesso aos dados passa por verificação de conta e, quando necessário, de participação
            no grupo ou na conversa. As tabelas têm segurança em nível de linha (RLS), e o app só
            lê e grava por funções e APIs que conferem essas permissões.
          </p>
          <p className="mt-2">
            O conteúdo financeiro descrito acima e o texto das mensagens são criptografados no
            aparelho. Quem aceita um convite de grupo pode abrir o conteúdo compartilhado num
            aparelho com as chaves necessárias. Quem entra numa sala com a conta conectada vira
            membro do grupo quando a conta é registrada, com o mesmo acesso; numa conversa 1-a-1, o
            convite continua precisando de resposta. Essa proteção cobre a leitura da cópia guardada
            no servidor, mas depende do app distribuído pelo Dividimos e do serviço que controla o
            acesso e mantém o cadastro de chaves. Ela não cobre perfis, fotos de perfil ou de grupo,
            denúncias ou cobranças rápidas. A moderação pode ler as evidências de uma denúncia.
            Para abrir a conta finalizada pelo link da sala, o aparelho usa uma credencial de
            acesso e um segredo, ambos no trecho do link depois do #. Sozinho, o link completo
            permite abrir só o conteúdo criptografado daquela conta, não o histórico do grupo. Uma sala
            aberta também pode ser encontrada por um número de 4 dígitos, que vale por poucos
            minutos. O servidor guarda o link dela criptografado com esse número e apaga essa cópia
            quando a sala fecha. Como há só dez mil números, ela protege menos do que o link. Antes de
            finalizar, a sala usa um rascunho separado: o serviço pode ler os nomes, itens, preços
            e escolhas de divisão desse rascunho.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">6. Retenção e exclusão da conta</h2>
          <p className="mt-2">
            Guardamos os dados de conta e de uso enquanto o Dividimos precisa deles para
            funcionar. Denúncias e suas evidências ficam guardadas para análise de segurança,
            mesmo depois da exclusão da conta ou da mensagem original.
          </p>
          <p className="mt-2">
            Não salvamos imagens de cupons nem gravações de voz como arquivos no nosso banco ou
            armazenamento: elas passam pelas APIs e pelo Gemini, e isso não é uma promessa sobre a
            retenção do Google. Transcrições e interpretações podem ficar nos rascunhos do
            dispositivo e, quando você confirma uma despesa ou envia uma mensagem, nos registros
            dela. Fotos de grupos ficam com o grupo; excluir sua conta não apaga essas fotos.
          </p>
          <p className="mt-2">
            Para excluir sua conta do Dividimos, entre no app, abra Configurações e toque em
            “Excluir sua conta do Dividimos”. Antes, o app mostra os grupos em que você tem saldo em
            aberto ou em que não deu para conferir o saldo, e pede uma segunda confirmação. Esses
            saldos continuam no histórico das outras pessoas, que não vão conseguir acertar com você
            pelo app. Se tiver dúvida sobre uma pendência, fale com a gente.
          </p>
          <p className="mt-2">
            Na exclusão, seu nome passa a aparecer como “Conta excluída”. Seu e-mail, o endereço da
            foto de perfil e o handle são apagados ou trocados por valores que não identificam você;
            sua chave Pix, suas cobranças rápidas, seus bloqueios e os bloqueios feitos contra você
            são apagados, suas inscrições de notificação e registros de leitura são removidos, e seu
            handle anterior fica livre e deixa de aparecer na busca.
          </p>
          <p className="mt-2">
            Você sai dos grupos e seus links de convite são desativados. Grupos que você criou
            passam para o integrante que entrou primeiro, se houver outro. Salas de divisão de
            itens que você hospeda e que não foram finalizadas são canceladas e apagadas. Quando
            o app mostra sua conta nos registros de participação, inclusive em salas ligadas
            à conta, ela aparece como “Conta excluída”. Nomes escritos para convidados que você
            não assumiu ou usados numa sala sem vínculo com a sua conta não são apagados por
            coincidirem com o seu.
          </p>
          <p className="mt-2">
            O texto das mensagens que você enviou é apagado e aparece como “Mensagem apagada”, de
            “Conta excluída”. Uma cópia de uma mensagem já denunciada pode continuar nas evidências
            da moderação. A exclusão não apaga mensagens de outras pessoas nem procura seu nome em
            textos escritos por elas.
          </p>
          <p className="mt-2">
            Excluir sua conta não apaga nem reescreve o histórico financeiro assinado, incluindo
            despesas, suas versões e pagamentos registrados. Esses registros mantêm o vínculo com
            o identificador interno da conta excluída para preservar os saldos e o histórico das
            outras pessoas. Mantemos as chaves públicas necessárias para verificar as assinaturas.
          </p>
          <p className="mt-2">
            A conta de autenticação é desativada. A exclusão não pode ser desfeita: se você entrar
            de novo com o mesmo Google ou a mesma conta Apple, será uma conta nova do Dividimos.
            Sua conta Google ou sua conta Apple não é excluída. Se você entrou com a Apple, a
            exclusão também revoga a autorização do login com a Apple, e o Dividimos deixa de
            aparecer entre os apps que usam sua Apple ID para iniciar sessão.
          </p>
          <p className="mt-2">
            No servidor, removemos as cópias de segurança criptografadas das chaves da conta,
            os registros dos seus aparelhos e as cópias criptografadas das chaves de grupo
            destinadas à sua conta. Ao concluir a exclusão, o app encerra sua sessão e apaga as
            chaves e os demais dados locais da conta no aparelho usado, inclusive a resposta à
            permissão de IA. Não conseguimos apagar cópias que já estejam em outros aparelhos,
            notificações já entregues ou dados que outras pessoas tenham copiado. Outros aparelhos
            recebem os registros atualizados quando sincronizam.
          </p>
          <p className="mt-2">
            As instruções também estão na página pública{" "}
            <PublicLink href="/excluir-conta">Excluir sua conta do Dividimos</PublicLink>, que abre
            sem login. Para ajuda ou pedidos sobre seus dados, use o contato no fim desta política.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">7. Denúncias e moderação</h2>
          <p className="mt-2">
            Você pode denunciar uma mensagem ou uma pessoa pelo app. Ao denunciar uma mensagem, você
            confirma que quer compartilhar o texto com a moderação. Guardamos essa cópia legível,
            quem denunciou, quem foi denunciado, o motivo e os detalhes que você incluir. A equipe
            vê a denúncia no painel e recebe um trecho pelo Telegram. Outros usuários não veem a denúncia.
          </p>
          <p className="mt-2">
            As denúncias chegam à equipe pelo Telegram. Podemos apagar mensagens e suspender contas
            que violem os Termos de Uso. Analisamos as denúncias em até 24 horas; esse é o prazo de
            análise, não uma promessa de remoção ou suspensão em todos os casos.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">8. Bloqueio de pessoas</h2>
          <p className="mt-2">
            Você pode bloquear alguém pelo perfil e gerenciar os bloqueios em Configurações.
            Guardamos o bloqueio para aplicá-lo, e a outra pessoa não é avisada.
          </p>
          <p className="mt-2">
            O bloqueio vale nos dois sentidos para conversas 1-a-1, novas ou existentes, novos
            convites de grupo, inclusão como novo participante de uma despesa ou de uma sala criada
            por um de vocês e lembretes de cobrança. Entre vocês, também deixam de valer um convite
            que já estava pendente, um link de convite de grupo criado por um de vocês e o resgate
            da parte de um convidado numa despesa criada pelo outro; convites e links de outros
            membros continuam funcionando. Com a conta conectada, a pessoa bloqueada não entra numa
            sala criada por um de vocês nem, se ainda não for membro, numa sala de um grupo criado
            por um de vocês. Se o bloqueio acontecer depois que ela entrou, a parte dela fica na
            despesa como convidada, sem vínculo com a conta.
          </p>
          <p className="mt-2">
            Nos grupos que vocês já compartilham, as mensagens da pessoa bloqueada ficam ocultas pra
            você, e as notificações das ações dela param de chegar. O bloqueio não tira ninguém do
            grupo, não apaga mensagens do banco e não muda despesas, saldos ou o histórico
            financeiro; correções em despesas que mantêm os participantes continuam possíveis.
            Ocultar mensagens é uma regra de exibição do app, não torna secreto o conteúdo de um
            grupo compartilhado.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">9. Seus direitos</h2>
          <p className="mt-2">
            Pela LGPD (Lei 13.709/2018), você pode pedir confirmação do tratamento e acesso aos seus
            dados, correção de dados incompletos ou errados, informações sobre compartilhamento e,
            nos casos previstos em lei, anonimização, bloqueio, eliminação ou portabilidade. Também
            pode revogar seu consentimento e se opor a tratamentos nas hipóteses da lei.
          </p>
          <p className="mt-2">
            Se você mora na União Europeia ou no Reino Unido, pode pedir acesso, correção, exclusão,
            limitação do uso ou uma cópia dos seus dados para levar a outro serviço, e pode se opor ao
            uso. Também pode reclamar com a autoridade do seu país, como a Data Protection Commission
            (Irlanda), a CNPD (Portugal) ou o ICO (Reino Unido).
          </p>
          <p className="mt-2">
            Para exercer esses direitos, escreva para o contato abaixo. Podemos precisar confirmar
            sua identidade. Na resposta, explicamos o que dá para atender e quais registros precisam
            ser mantidos, como o histórico financeiro compartilhado e as evidências de moderação.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">10. Contato</h2>
          <p className="mt-2">
            O Dividimos é um projeto pessoal, e quem responde pelos seus dados atende neste contato.
          </p>
          <p className="mt-2">
            Para dúvidas sobre privacidade, pedidos sobre seus dados, ajuda com a exclusão da conta
            ou suporte:{" "}
            <PublicLink href={`mailto:${BRAND.contact}`}>{BRAND.contact}</PublicLink>. Respondemos
            e-mails de suporte em até 7 dias e analisamos denúncias em até 24 horas.
          </p>
        </section>
      </div>
    </PublicPage>
  );
}
