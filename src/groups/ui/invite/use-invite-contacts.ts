"use client";

import { useCallback, useState } from "react";
import toast from "react-hot-toast";
import { pickContacts } from "@/people/infrastructure/phone-contacts";
import type { KeyedLinkShare, KeyedWhatsAppOutcome } from "@/shared/device/share";

interface InviteContact {
  name: string;
  phone: string;
  /** Whether this contact's chat was opened with the link on screen. */
  sent: boolean;
}

interface PickedContact {
  name: string;
  phone: string;
  sentUrl: string | null;
}

export interface InviteContacts {
  contacts: InviteContact[];
  picking: boolean;
  pick: () => Promise<void>;
  sendTo: (phone: string) => void;
  remove: (phone: string) => void;
}

interface UseInviteContactsArgs {
  open: boolean;
  url: string | null;
  message: string;
  send: (share: KeyedLinkShare) => Promise<KeyedWhatsAppOutcome | null>;
}

export function useInviteContacts({ open, url, message, send }: UseInviteContactsArgs): InviteContacts {
  const [contacts, setContacts] = useState<PickedContact[]>([]);
  const [picking, setPicking] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open) {
      setContacts([]);
    }
  }

  const pick = useCallback(async () => {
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
        .map((c) => ({ ...c, sentUrl: null }));
      return [...prev, ...newContacts];
    });
  }, []);

  const markOpened = useCallback((phone: string, sentUrl: string) => {
    setContacts((prev) =>
      prev.map((c) => (c.phone === phone ? { ...c, sentUrl } : c)),
    );
  }, []);

  const sendTo = useCallback(
    (phone: string) => {
      if (url === null) return;
      // The share sheet can't pick this contact, so only an opened chat marks it.
      void send({ message, url, phone }).then((outcome) => {
        if (outcome === "dispatched" || outcome === "copied") markOpened(phone, url);
      });
    },
    [send, message, url, markOpened],
  );

  const remove = useCallback((phone: string) => {
    setContacts((prev) => prev.filter((c) => c.phone !== phone));
  }, []);

  return {
    contacts: contacts.map(({ name, phone, sentUrl }) => ({ name, phone, sent: url !== null && sentUrl === url })),
    picking,
    pick,
    sendTo,
    remove,
  };
}
