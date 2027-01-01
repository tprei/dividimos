import { useState } from "react";
import type { GroupPerson } from "@/groups/domain/event-names";
import type { GuestRefund } from "@/settlements/domain/guest-refund";
import {
  DeleteBillDialog,
  type DeleteBillDialogProps,
  type DeleteBillPayment,
} from "@/settlements/ui/pay/delete-bill-dialog";
import { Button } from "@/shared/ui/button";
import type { ExampleSet } from "@/shared/ui/example";

const ROUND_TRIP_MS = 1200;

function person(id: string, name: string): GroupPerson {
  return { id, name, avatarUrl: null, isBot: false, isGuest: false };
}

const marina = person("marina", "Marina Prado");
const caio = person("caio", "Caio Nunes");
const bia = person("bia", "Bia Ferraz");
const maria = person("maria", "Maria Aparecida dos Santos Albuquerque");
const bernardo = person("bernardo", "Bernardo Henrique Cavalcanti");
const wellington = person("wellington", "Wellington Nascimento de Oliveira");

const SHORT_NAMES: Record<string, string> = {
  marina: "Marina",
  caio: "Caio",
  bia: "Bia",
  maria: "Maria A.",
  bernardo: "Bernardo",
  wellington: "Wellington",
  joao: "João",
  lu: "Lu",
};

const joaoPaid: GuestRefund = {
  guestId: "joao",
  paidCents: 5000,
  refundCents: 3000,
  beyondReceivedCents: 0,
  returns: [{ receiverId: "marina", cents: 3000 }],
  correction: { paymentIds: ["pix"], keptCents: 2000 },
};
const luPaid: GuestRefund = {
  guestId: "lu",
  paidCents: 8000,
  refundCents: 8000,
  beyondReceivedCents: 0,
  returns: [{ receiverId: "marina", cents: 8000 }],
  correction: { paymentIds: ["cash"], keptCents: 0 },
};

function payment(
  payer: GroupPerson,
  receiver: GroupPerson,
  amountCents: number,
  viewer: GroupPerson,
  state: DeleteBillPayment["state"] = "counted",
): DeleteBillPayment {
  return {
    id: `${payer.id}-${receiver.id}-${amountCents}`,
    payer,
    receiver,
    amountCents,
    canUndo: viewer === payer || viewer === receiver,
    state,
  };
}

interface DialogExampleProps extends Partial<
  Pick<
    DeleteBillDialogProps,
    "title" | "read" | "block" | "refunds" | "waitsFor" | "tooMany" | "deleting" | "error" | "debtsAfter"
  >
> {
  viewer: GroupPerson;
  payments?: readonly DeleteBillPayment[];
}

function DialogExample({
  viewer,
  payments: initialPayments = [],
  title = "Teste",
  read = "ready",
  block = null,
  refunds = [],
  waitsFor = null,
  tooMany = false,
  debtsAfter = [],
  deleting: startsDeleting = false,
  error = null,
}: DialogExampleProps) {
  const [open, setOpen] = useState(true);
  const [payments, setPayments] = useState(initialPayments);
  const [deleting, setDeleting] = useState(startsDeleting);
  const [retrying, setRetrying] = useState(false);

  const move = (paymentId: string, state: DeleteBillPayment["state"]) => {
    setPayments((current) => current.map((entry) => (entry.id === paymentId ? { ...entry, state } : entry)));
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setPayments((current) => current.filter(({ state }) => state !== "undone"));
          setOpen(true);
        }}
      >
        Excluir conta
      </Button>
      <DeleteBillDialog
        open={open}
        title={title}
        viewerId={viewer.id}
        nameOf={(personId) => SHORT_NAMES[personId]}
        read={read}
        retrying={retrying}
        onRetry={() => {
          setRetrying(true);
          window.setTimeout(() => setRetrying(false), ROUND_TRIP_MS);
        }}
        block={block}
        payments={payments}
        refunds={refunds}
        waitsFor={waitsFor}
        tooMany={tooMany}
        debtsAfter={debtsAfter}
        deleting={deleting}
        error={error}
        onUndo={(paymentId) => {
          move(paymentId, "undoing");
          window.setTimeout(() => move(paymentId, error ? "counted" : "undone"), ROUND_TRIP_MS);
        }}
        onCancel={() => setOpen(false)}
        onTalk={() => setOpen(false)}
        onDelete={() => {
          setDeleting(true);
          window.setTimeout(() => {
            setDeleting(false);
            setOpen(error !== null);
          }, ROUND_TRIP_MS);
        }}
      />
    </div>
  );
}

export const deleteBillDialogExamples: ExampleSet = {
  slug: "delete-bill-dialog",
  name: "DeleteBillDialog",
  group: "shared",
  source: "src/settlements/ui/pay/delete-bill-dialog.tsx",
  useWhen:
    "Use it to ask before deleting any bill, because that bill's payments have to be undone in it first, and use ConfirmationDialog for every other deletion.",
  examples: [
    {
      id: "payer",
      title: "You paid, and only your payment can be undone",
      frame: "screen",
      render: () => (
        <DialogExample
          viewer={marina}
          payments={[payment(marina, bia, 3000, marina), payment(caio, bia, 3000, marina)]}
        />
      ),
    },
    {
      id: "undoing",
      title: "Your undo is running",
      frame: "screen",
      render: () => (
        <DialogExample
          viewer={marina}
          payments={[payment(marina, bia, 3000, marina, "undoing"), payment(caio, bia, 3000, marina)]}
        />
      ),
    },
    {
      id: "undone",
      title: "Your payment undone, waiting for someone else's",
      frame: "screen",
      render: () => (
        <DialogExample
          viewer={marina}
          payments={[payment(marina, bia, 3000, marina, "undone"), payment(caio, bia, 3000, marina)]}
        />
      ),
    },
    {
      id: "receiver",
      title: "You received both payments",
      frame: "screen",
      render: () => (
        <DialogExample viewer={bia} payments={[payment(marina, bia, 3000, bia), payment(caio, bia, 3000, bia)]} />
      ),
    },
    {
      id: "clean",
      title: "Both undone, ready to delete",
      frame: "screen",
      render: () => (
        <DialogExample
          viewer={bia}
          payments={[payment(marina, bia, 3000, bia, "undone"), payment(caio, bia, 3000, bia, "undone")]}
        />
      ),
    },
    {
      id: "unlinked",
      title: "Older payments that did not record their bill",
      frame: "screen",
      render: () => <DialogExample viewer={marina} debtsAfter={[{ from: bia, to: marina, amountCents: 3000 }]} />,
    },
    {
      id: "guest",
      title: "A guest already paid you for it and for another bill",
      frame: "screen",
      render: () => (
        <DialogExample viewer={marina} payments={[payment(caio, marina, 3000, marina)]} refunds={[joaoPaid]} />
      ),
    },
    {
      id: "two-guests",
      title: "Two guests already paid you for it",
      frame: "screen",
      render: () => <DialogExample viewer={marina} refunds={[joaoPaid, luPaid]} />,
    },
    {
      id: "correcting",
      title: "Correcting the payment and deleting",
      frame: "screen",
      render: () => <DialogExample viewer={marina} refunds={[joaoPaid]} deleting />,
    },
    {
      id: "too-many",
      title: "A guest paid in more payments than one write corrects",
      frame: "screen",
      render: () => <DialogExample viewer={marina} refunds={[joaoPaid]} tooMany />,
    },
    {
      id: "own-part",
      title: "Somebody else received part of the money",
      frame: "screen",
      render: () => (
        <DialogExample
          viewer={marina}
          refunds={[
            {
              ...joaoPaid,
              returns: [
                { receiverId: "marina", cents: 1000 },
                { receiverId: "caio", cents: 2000 },
              ],
              correction: { paymentIds: ["pix"], keptCents: 0 },
            },
          ]}
          waitsFor={caio}
        />
      ),
    },
    {
      id: "guest-elsewhere",
      title: "A guest already paid someone else for it",
      frame: "screen",
      render: () => (
        <DialogExample
          viewer={marina}
          refunds={[{ ...joaoPaid, returns: [{ receiverId: "caio", cents: 3000 }], correction: null }]}
          waitsFor={caio}
        />
      ),
    },
    {
      id: "simple",
      title: "Nobody paid yet",
      frame: "screen",
      render: () => <DialogExample viewer={marina} />,
    },
    {
      id: "deleting",
      title: "Deleting",
      frame: "screen",
      render: () => (
        <DialogExample
          viewer={bia}
          payments={[payment(marina, bia, 3000, bia, "undone"), payment(caio, bia, 3000, bia, "undone")]}
          deleting
        />
      ),
    },
    {
      id: "failed",
      title: "An undo failed",
      frame: "screen",
      render: () => (
        <DialogExample
          viewer={marina}
          payments={[payment(marina, bia, 3000, marina), payment(caio, bia, 3000, marina)]}
          error="Sem conexão. Você pode tentar de novo quando a internet voltar."
        />
      ),
    },
    {
      id: "departed",
      title: "Someone in the bill left the group",
      frame: "screen",
      render: () => <DialogExample viewer={bia} block={{ kind: "departed", person: caio }} />,
    },
    {
      id: "room",
      title: "The bill came from someone else's room",
      frame: "screen",
      render: () => <DialogExample viewer={bia} block={{ kind: "room" }} />,
    },
    {
      id: "loading",
      title: "The group's payments are still opening",
      frame: "screen",
      render: () => <DialogExample viewer={marina} read="loading" />,
    },
    {
      id: "unread",
      title: "The group's payments could not be opened",
      frame: "screen",
      render: () => <DialogExample viewer={marina} read="error" />,
    },
    {
      id: "long",
      title: "Long names and many payments",
      frame: "screen",
      render: () => (
        <DialogExample
          viewer={marina}
          title="Churrasco de fim de ano da firma inteira no sítio do Seu Raimundo"
          payments={[
            payment(marina, maria, 123456, marina),
            payment(wellington, maria, 1234567, marina),
            payment(bernardo, marina, 98000, marina),
            payment(caio, maria, 43210, marina),
            payment(caio, maria, 6790, marina),
          ]}
        />
      ),
    },
  ],
};
