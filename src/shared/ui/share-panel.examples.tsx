import type { ReactNode } from "react";
import { Dialog } from "@/shared/ui/dialog";
import type { ExampleSet } from "@/shared/ui/example";
import { Money } from "@/shared/ui/money";
import { ShareDialogContent, ShareLinkControls, SharePanel } from "@/shared/ui/share-panel";

const groupUrl = "https://www.dividimos.ai/join/paraty#k=0123456789abcdefghijklmnopqrstuvwxyzABCDEFG";
const groupMessage = 'Entra no grupo "Viagem pra Paraty" pra gente rachar as contas:';

function Face({ initials }: { initials: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-full border border-primary/25 bg-primary/15 text-xs font-bold text-primary-text"
    >
      {initials}
    </span>
  );
}

function Shown({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Dialog defaultOpen>
      <ShareDialogContent title={title}>{children}</ShareDialogContent>
    </Dialog>
  );
}

export const sharePanelExamples: ExampleSet = {
  slug: "share-panel",
  name: "SharePanel",
  group: "shared",
  source: "src/shared/ui/share-panel.tsx",
  useWhen:
    "Use it for every link a person hands to someone else, such as an invite or a profile, and keep QrCard alone for a Pix code.",
  examples: [
    {
      id: "invite",
      title: "Group invite",
      frame: "screen",
      render: () => (
        <Shown title="Convidar pro grupo">
          <SharePanel
            link={{ status: "ready", url: groupUrl }}
            codeLabel="QR code do convite"
            face={<Face initials="VP" />}
            name="Viagem pra Paraty"
            detail="5 pessoas"
            message={groupMessage}
            onWhatsApp={() => {}}
            footer={<ShareLinkControls onReplace={() => {}} onDisable={() => {}} />}
          />
        </Shown>
      ),
    },
    {
      id: "profile",
      title: "Permanent link with a long name",
      frame: "screen",
      render: () => (
        <Shown title="Seu perfil">
          <SharePanel
            link={{ status: "ready", url: "https://www.dividimos.ai/u/mariaantonia" }}
            codeLabel="QR code do perfil de Maria Antônia de Albuquerque Cavalcanti"
            face={<Face initials="MC" />}
            name="Maria Antônia de Albuquerque Cavalcanti"
            detail="@mariaantonia"
            message="Me adiciona no Dividimos, sou @mariaantonia:"
            onWhatsApp={() => {}}
          />
        </Shown>
      ),
    },
    {
      id: "loading",
      title: "While the first link is made",
      frame: "screen",
      render: () => (
        <Shown title="Convidar pro grupo">
          <SharePanel
            link={{ status: "loading" }}
            codeLabel="QR code do convite"
            face={<Face initials="VP" />}
            name="Viagem pra Paraty"
            detail="5 pessoas"
            message={groupMessage}
            onWhatsApp={() => {}}
            footer={<ShareLinkControls onReplace={() => {}} onDisable={() => {}} disabled />}
          />
        </Shown>
      ),
    },
    {
      id: "replacing",
      title: "While a new link takes over",
      frame: "screen",
      render: () => (
        <Shown title="Chamar pra sala">
          <SharePanel
            link={{ status: "ready", url: groupUrl, replacing: true }}
            codeLabel="QR code do convite"
            face={<Face initials="BZ" />}
            name="Bar do Zé"
            detail={<Money cents={19800} size="sm" />}
            message='Marca o que você consumiu em "Bar do Zé":'
            onWhatsApp={() => {}}
            footer={<ShareLinkControls onReplace={() => {}} replacing />}
          />
        </Shown>
      ),
    },
    {
      id: "missing",
      title: "No link yet",
      frame: "screen",
      render: () => (
        <Shown title="Convidar Duda">
          <SharePanel
            link={{
              status: "missing",
              note: "O link atual ficou no aparelho onde foi gerado. Se gerar outro, ele para de funcionar.",
              creating: false,
              onCreate: () => {},
            }}
            codeLabel="QR code do convite de Duda"
            face={<Face initials="DU" />}
            name="Duda"
            detail={
              <>
                Parte de <Money cents={6000} size="sm" />
              </>
            }
            message='Sua parte em "Churrasco" deu R$ 60,00. Confirma aqui:'
            onWhatsApp={() => {}}
          />
        </Shown>
      ),
    },
    {
      id: "creating",
      title: "While a requested link is made",
      frame: "screen",
      render: () => (
        <Shown title="Convidar Duda">
          <SharePanel
            link={{
              status: "missing",
              note: "Quem abrir o link assume a parte de Duda.",
              creating: true,
              onCreate: () => {},
            }}
            codeLabel="QR code do convite de Duda"
            face={<Face initials="DU" />}
            name="Duda"
            detail={
              <>
                Parte de <Money cents={6000} size="sm" />
              </>
            }
            message='Sua parte em "Churrasco" deu R$ 60,00. Confirma aqui:'
            onWhatsApp={() => {}}
          />
        </Shown>
      ),
    },
  ],
};
