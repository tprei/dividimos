import type { Metadata } from "next";
import { BRAND } from "@/shared/kernel/brand";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import { PublicLink, PublicPage } from "@/shared/ui/public-page";

export const metadata: Metadata = {
  title: "Excluir sua conta do Dividimos",
};

type ExcluirContaSearchParams = Promise<{ excluida?: string | string[]; limpeza?: string | string[] }>;

export default async function ExcluirContaPage({
  searchParams,
}: {
  searchParams: ExcluirContaSearchParams;
}) {
  const { excluida, limpeza } = await searchParams;
  const showSuccessBanner = excluida === "1";
  const partialDeviceWipe = showSuccessBanner && limpeza === "parcial";

  return (
    <PublicPage title="Excluir sua conta do Dividimos" backTo={showSuccessBanner ? "/auth" : undefined}>
      {showSuccessBanner && (
        <div
          role="status"
          className="mt-4 rounded-2xl border border-primary/30 bg-primary/10 p-4 text-sm font-medium"
        >
          <p>Sua conta do Dividimos foi excluída.</p>
          {partialDeviceWipe && (
            <p className="mt-2 font-normal">
              Não deu para apagar tudo o que ficou guardado neste aparelho. Para terminar, limpe os
              dados do Dividimos nas configurações do navegador ou do celular.
            </p>
          )}
        </div>
      )}

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-foreground/90">
        <section>
          <h2 className="text-base font-semibold">Como excluir</h2>
          <ol className="mt-2 list-inside list-decimal space-y-1 text-muted-foreground">
            <li>
              Entre no Dividimos, abra Configurações e toque em “Excluir sua conta do Dividimos”.
            </li>
            <li>
              Antes de excluir, mostramos os grupos com saldo em aberto ou que não deu para conferir.
              Você confirma de novo, e o saldo continua no histórico das outras pessoas.
            </li>
          </ol>
          <a
            href="/auth?next=%2Fapp%2Fsettings%3Fexcluir%3D1"
            className={cn(buttonVariants({ size: "lg" }), "mt-4 h-auto min-h-11 max-w-full py-2 whitespace-normal")}
          >
            Entrar para excluir minha conta
          </a>
        </section>

        <section>
          <h2 className="text-base font-semibold">O que é apagado</h2>
          <p className="mt-2 text-muted-foreground">
            Seu nome, e-mail, foto, chave Pix e preferências são apagados ou anonimizados. Você sai
            dos grupos, seus links de convite são desativados e suas mensagens aparecem como
            “Mensagem apagada”, de “Conta excluída”. Quem entrou com Apple também tem a autorização
            do Dividimos revogada na Apple ID.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">O que fica</h2>
          <p className="mt-2 text-muted-foreground">
            Contas divididas, pagamentos e o histórico financeiro compartilhado são mantidos para não alterar
            os saldos das outras pessoas. Nomes de convidados que você não assumiu ficam como foram
            escritos, mesmo que alguém tenha digitado o seu nome. Registros de
            denúncias podem ser mantidos para análise de segurança.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">Precisa de ajuda?</h2>
          <p className="mt-2 text-muted-foreground">
            A exclusão não pode ser desfeita. Se você entrar de novo com o mesmo Google ou a mesma
            Apple ID, uma nova conta será criada.
          </p>
          <p className="mt-2">
            Fale com <PublicLink href={`mailto:${BRAND.contact}`}>{BRAND.contact}</PublicLink>.
            Analisamos sua solicitação em até 7 dias.
          </p>
        </section>
      </div>
    </PublicPage>
  );
}
