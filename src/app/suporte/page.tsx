import type { Metadata } from "next";
import { ChevronRight } from "lucide-react";
import { BRAND } from "@/shared/kernel/brand";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import { ListRow } from "@/shared/ui/list-row";
import { PublicPage } from "@/shared/ui/public-page";
import { SectionCard } from "@/shared/ui/section-card";

export const metadata: Metadata = {
  title: "Suporte do Dividimos",
};

const DATA_PAGES = [
  { href: "/excluir-conta", title: "Excluir sua conta" },
  { href: "/privacy", title: "Política de Privacidade" },
  { href: "/terms", title: "Termos de Uso" },
];

export default function SuportePage() {
  return (
    <PublicPage title="Suporte do Dividimos">
      <div className="mt-8 space-y-6 text-sm leading-relaxed text-foreground/90">
        <section>
          <h2 className="text-base font-semibold">Fale com a gente</h2>
          <p className="mt-2 text-muted-foreground">
            Mande um e-mail contando o que aconteceu, em qual aparelho e o seu @handle. Não mande sua chave Pix, senhas
            nem fotos de documentos.
          </p>
          <a
            href={`mailto:${BRAND.contact}`}
            className={cn(
              buttonVariants({ size: "lg" }),
              "mt-4 h-auto min-h-11 max-w-full py-2 wrap-anywhere whitespace-normal",
            )}
          >
            {BRAND.contact}
          </a>
        </section>

        <section>
          <h2 className="text-base font-semibold">Não consegue entrar</h2>
          <p className="mt-2 text-muted-foreground">
            O Dividimos entra com Google e, no iPhone, também com Apple. Use a mesma conta com que você criou o seu
            perfil: com outra, você pode cair num perfil novo e vazio. Para entrar com as duas, conecte Apple e Google
            em Configurações, em “Contas conectadas”.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">O Pix não caiu</h2>
          <p className="mt-2 text-muted-foreground">
            O Dividimos não movimenta dinheiro: ele gera o QR code e o código Pix, e o pagamento acontece no app do seu
            banco. Confira no banco antes de marcar como recebido.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">Alguém te incomodou</h2>
          <p className="mt-2 text-muted-foreground">
            Você pode denunciar uma mensagem ou uma pessoa. Bloquear corta a conversa direta entre vocês, e convites,
            lembretes e notificações dessa pessoa param de chegar.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">Seus dados</h2>
          <SectionCard className="mt-3">
            {DATA_PAGES.map((page) => (
              <ListRow
                key={page.href}
                href={page.href}
                title={page.title}
                trailing={<ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />}
              />
            ))}
          </SectionCard>
        </section>
      </div>
    </PublicPage>
  );
}
