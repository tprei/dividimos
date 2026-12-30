"use client";

import { InviteExit, InviteScreen } from "@/shared/ui/invite-screen";

export type InviteProblem =
  /** Expired, turned off, used up, or never existed. The server does not say which. */
  | "expired"
  /** The part of the link that opens it was cut off. */
  | "incomplete"
  /** The account or the tab changed since the link was opened. */
  | "reopen"
  /** The link is whole but what it carries cannot be read. */
  | "unreadable";

const PROBLEMS: Record<InviteProblem, { title: string; next: string }> = {
  expired: { title: "Esse convite não vale mais", next: "Peça um link novo a quem te convidou." },
  incomplete: { title: "Falta um pedaço do link", next: "Peça o link completo a quem te convidou." },
  reopen: { title: "Abra o convite de novo", next: "Toque no link que te mandaram pra continuar." },
  unreadable: { title: "Não deu pra abrir o convite", next: "Peça um link novo a quem te convidou." },
};

/** An invite nobody can answer anymore, with how to get one that works. */
export function InviteUnavailable({
  problem,
  signedIn,
  onBack,
}: {
  problem: InviteProblem;
  signedIn: boolean;
  onBack?: () => void;
}) {
  const { title, next } = PROBLEMS[problem];
  return (
    <InviteScreen
      title={title}
      from={next}
      actions={<InviteExit signedIn={signedIn} />}
      about={!signedIn}
      onBack={onBack}
    />
  );
}
