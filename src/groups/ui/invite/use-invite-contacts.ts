"use client";

import { useCallback, useState } from "react";
import toast from "react-hot-toast";
import type { InviteContact } from "@/groups/ui/invite/group-invite-contacts";
import { pickContacts } from "@/people/infrastructure/phone-contacts";
import type { KeyedLinkShare, KeyedWhatsAppOutcome } from "@/shared/device/share";

interface UseInviteContactsArgs {
  open: boolean;
  joinUrl: string;
  inviteMessage: string;
  shareKeyed: (share: KeyedLinkShare) => Promise<KeyedWhatsAppOutcome | null>;
}

export function useInviteContacts({ open, joinUrl, inviteMessage, shareKeyed }: UseInviteContactsArgs) {
  const [contacts, setContacts] = useState<InviteContact[]>([]);
  const [picking, setPicking] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open) {
      setContacts([]);
    }
  }

  const handlePickContacts = useCallback(async () => {
    setPicking(true);
    const result = await pickContacts().finally(() => setPicking(false));

    if (result.status === "cancelled") return;
    if (result.status === "unsupported") {
      toast.error("Seu dispositivo não suporta escolher contatos do celular.");
      return;
    }
    if (result.status === "permission_denied") {
      toast.error("Permissão de contatos negada. Verifique as configurações do app.");
      return;
    }
    if (result.status === "error") {
      toast.error("Não foi possível abrir os contatos. Tente novamente.");
      return;
    }
    if (result.contacts.length === 0) {
      toast.error("Nenhum contato com telefone selecionado.");
      return;
    }

    setContacts((prev) => {
      const existingPhones = new Set(prev.map((c) => c.phone));
      const newContacts = result.contacts
        .filter((c) => !existingPhones.has(c.phone))
        .map((c) => ({ ...c, sent: false }));
      return [...prev, ...newContacts];
    });
  }, []);

  const markOpened = useCallback((phone: string) => {
    setContacts((prev) =>
      prev.map((c) => (c.phone === phone ? { ...c, sent: true } : c)),
    );
  }, []);

  const handleSendToContact = useCallback(
    (phone: string) => {
      if (!joinUrl) return;
      // The share sheet can't pick this contact, so only an opened chat marks it.
      void shareKeyed({ message: inviteMessage, url: joinUrl, phone }).then((outcome) => {
        if (outcome === "dispatched" || outcome === "copied") markOpened(phone);
      });
    },
    [shareKeyed, inviteMessage, joinUrl, markOpened],
  );

  const handleRemoveContact = useCallback((phone: string) => {
    setContacts((prev) => prev.filter((c) => c.phone !== phone));
  }, []);

  return { contacts, picking, handlePickContacts, handleSendToContact, handleRemoveContact };
}
