import { paymentOf, subjectIdsOf } from "@/conversations/domain/event-payload";
import type { GroupEvent } from "@/conversations/domain/message";
import type { BillChange } from "@/ledger/domain/event-money";
import { firstNameOf, sentenceStart } from "@/people/domain/display-name";
import { formatBRL } from "@/shared/kernel/cents";

export interface EventCopyContext {
  viewerId: string;
  /** The name to use mid-sentence. Null for someone the group never listed. */
  nameOf: (id: string) => string | null;
  isDm: boolean;
}

/** One sentence in two parts, so a screen can stress who it is about. */
export interface EventLine {
  lead: string;
  rest: string;
}

const NAMED = 3;
const NOBODY = "alguém";

function whoIs(id: string | null, ctx: EventCopyContext): string {
  if (id === null) return NOBODY;
  if (id === ctx.viewerId) return "você";
  return ctx.nameOf(id)?.trim() || NOBODY;
}

function actorOf(event: GroupEvent, ctx: EventCopyContext): string {
  const known = whoIs(event.actorId, ctx);
  if (known !== NOBODY || event.actor === null) return sentenceStart(known);
  return firstNameOf(event.actor.name) || sentenceStart(NOBODY);
}

function listed(ids: readonly string[], ctx: EventCopyContext): string {
  const people = [...new Set(ids)].sort((a, b) => Number(b === ctx.viewerId) - Number(a === ctx.viewerId));
  const names = people.map((id) => whoIs(id, ctx));
  const shown = names.length > NAMED ? [...names.slice(0, NAMED - 1), `mais ${names.length - NAMED + 1}`] : names;
  return shown.length === 0 ? NOBODY : new Intl.ListFormat("pt-BR").format(shown);
}

function subjectsOf(events: readonly GroupEvent[]): string[] {
  return [...new Set([...events].sort((a, b) => a.id - b.id).flatMap(subjectIdsOf))];
}

const CHANGES: Record<BillChange, { verb: string; link: " " | " de " }> = {
  total: { verb: "mudou o valor", link: " de " },
  people: { verb: "mudou quem participa", link: " de " },
  payers: { verb: "mudou quem pagou", link: " " },
  shares: { verb: "mudou a divisão", link: " de " },
  details: { verb: "editou", link: " " },
};

/** What happened to a bill, for a row that already shows its title: "Caio pagou", "Duda mudou o valor". */
export function billLine(event: GroupEvent, ctx: EventCopyContext): string {
  const actor = actorOf(event, ctx);
  if (event.kind === "expense_edited") return `${actor} ${CHANGES[event.bill?.change ?? "details"].verb}`;
  if (event.kind === "expense_deleted") return `${actor} apagou`;
  if (event.kind === "expense_restored") return `${actor} restaurou`;
  const payerIds = event.bill?.payerIds ?? [];
  if (payerIds.length === 0) return `${actor} adicionou`;
  return `${sentenceStart(listed(payerIds, ctx))} ${payerIds.length === 1 ? "pagou" : "pagaram"}`;
}

/** The two sides of a payment: "Bia" and "você". Null until this device can read it. */
export function paymentNames(event: GroupEvent, ctx: EventCopyContext): { payer: string; receiver: string } | null {
  const payment = paymentOf(event);
  if (payment === null) return null;
  const { kind, id } = payment.payer;
  return {
    payer: sentenceStart(kind === "guest" ? (ctx.nameOf(id) ?? NOBODY) : whoIs(id, ctx)),
    receiver: whoIs(payment.toUserId, ctx),
  };
}

/** The sentence for events of one kind that share a row, such as everyone who joined together. */
export function eventLine(events: readonly [GroupEvent, ...GroupEvent[]], ctx: EventCopyContext): EventLine {
  const [event] = events;
  const actor = actorOf(event, ctx);
  const subjects = subjectsOf(events);
  const people = listed(subjects, ctx);
  const many = subjects.length > 1;
  switch (event.kind) {
    case "member_joined":
      return {
        lead: sentenceStart(people),
        rest: `${many ? "entraram" : "entrou"} ${ctx.isDm ? "na conversa" : "no grupo"}`,
      };
    case "member_left":
      return {
        lead: sentenceStart(people),
        rest: `${many ? "saíram" : "saiu"} ${ctx.isDm ? "da conversa" : "do grupo"}`,
      };
    case "member_invited":
      return { lead: actor, rest: `convidou ${people}` };
    case "member_removed":
      return { lead: actor, rest: `removeu ${people}` };
    case "guest_claimed": {
      const { displayName } = event.payload;
      const guest = typeof displayName === "string" && displayName.trim().length > 0 ? displayName : "convidado";
      return { lead: sentenceStart(people), rest: `entrou como ${guest}` };
    }
    case "nudge":
      return { lead: actor, rest: `lembrou ${people} de acertar as contas` };
    case "settlement_recorded":
      return { lead: actor, rest: "registrou um pagamento" };
    case "settlement_voided": {
      const payment = paymentOf(event);
      return {
        lead: actor,
        rest: payment ? `desfez um pagamento de ${formatBRL(payment.amountCents)}` : "desfez um pagamento",
      };
    }
    case "assignment_room_opened":
      return { lead: actor, rest: `abriu ${event.expenseTitle?.trim() || "uma conta"}. Marca o que é seu!` };
    default:
      return { lead: actor, rest: "mexeu numa conta" };
  }
}

/** The whole event in one sentence, for a row with no room for an amount of its own. */
export function describeEvent(event: GroupEvent, ctx: EventCopyContext): string {
  const actor = actorOf(event, ctx);
  const title = event.expenseTitle?.trim() || null;
  switch (event.kind) {
    case "expense_created": {
      const added = `${actor} adicionou ${title ?? "uma conta"}`;
      return event.bill ? `${added} (${formatBRL(event.bill.totalCents)})` : added;
    }
    case "expense_edited": {
      const bill = title ?? "a conta";
      if (event.bill && event.bill.previousTotalCents !== null) {
        return `${actor} mudou ${bill} de ${formatBRL(event.bill.previousTotalCents)} para ${formatBRL(event.bill.totalCents)}`;
      }
      const { verb, link } = CHANGES[event.bill?.change ?? "details"];
      return `${actor} ${verb}${link}${bill}`;
    }
    case "expense_deleted":
      return `${actor} apagou ${title ?? "a conta"}`;
    case "expense_restored":
      return `${actor} restaurou ${title ?? "a conta"}`;
    case "settlement_recorded": {
      const names = paymentNames(event, ctx);
      const payment = paymentOf(event);
      if (names === null || payment === null) break;
      return `${names.payer} pagou ${formatBRL(payment.amountCents)} pra ${names.receiver}`;
    }
  }
  const { lead, rest } = eventLine([event], ctx);
  return `${lead} ${rest}`;
}
