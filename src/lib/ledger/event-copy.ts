import { formatBRL } from "@/lib/currency";
import { decodeChangeSummary } from "@/lib/ledger/decode-expense";
import { sentenceStart } from "@/lib/people";
import type { GroupEvent } from "@/types/ledger";

export interface EventCopyContext {
  actorName: string;
  nameOf: (userId: string) => string;
  expenseTitle: string | null;
  viewerId: string;
}

function formatNames(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} e ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
}


function resolveName(
  nameOf: (userId: string) => string,
  userId: string | null | undefined,
): string {
  if (!userId) return "alguém";
  const name = nameOf(userId);
  return name && name.trim().length > 0 ? name : "alguém";
}

export function settlementPayerOf(event: GroupEvent): { kind: "user" | "guest"; id: string } | null {
  const kind = event.payload?.fromKind;
  const id = event.payload?.fromId;
  if (typeof id !== "string") return null;
  return kind === "user" || kind === "guest" ? { kind, id } : null;
}

function resolveExpenseTitle(
  ctxTitle: string | null | undefined,
  eventTitle: string | null | undefined,
  payloadTitle: unknown,
  fallback = "a conta",
): string {
  if (ctxTitle && ctxTitle.trim().length > 0) return ctxTitle;
  if (eventTitle && eventTitle.trim().length > 0) return eventTitle;
  if (typeof payloadTitle === "string" && payloadTitle.trim().length > 0) {
    return payloadTitle;
  }
  return fallback;
}

function describeExpenseEdited(
  event: GroupEvent,
  actor: string,
  ctx: EventCopyContext,
): string {
  const title = resolveExpenseTitle(
    ctx.expenseTitle,
    event.expenseTitle,
    event.payload?.title,
    "a conta",
  );

  const summaryResult = decodeChangeSummary(event.payload);
  const summary = summaryResult.ok ? summaryResult.value : null;

  const sentences: string[] = [];

  if (summary?.title) {
    sentences.push(
      `${actor} mudou o nome de “${summary.title[0]}” para “${summary.title[1]}”`,
    );
  }

  if (summary?.totalCents) {
    sentences.push(
      `${actor} mudou o total de ${formatBRL(summary.totalCents[0])} para ${formatBRL(summary.totalCents[1])}`,
    );
  }

  if (summary && summary.participantsAdded.length > 0) {
    const names = formatNames(
      summary.participantsAdded.map((id) => resolveName(ctx.nameOf, id)),
    );
    sentences.push(`${actor} adicionou ${names}`);
  }

  if (summary && summary.participantsRemoved.length > 0) {
    const names = formatNames(
      summary.participantsRemoved.map((id) => resolveName(ctx.nameOf, id)),
    );
    sentences.push(`${actor} removeu ${names}`);
  }

  if (summary?.payersChanged) {
    sentences.push(`${actor} mudou quem pagou`);
  }

  if (sentences.length === 0) {
    return `${actor} editou ${title}`;
  }

  return sentences.join(", ");
}

export function describeEvent(event: GroupEvent, ctx: EventCopyContext): string {
  const actor = sentenceStart(ctx.actorName?.trim() || "Alguém");

  switch (event.kind) {
    case "expense_created": {
      const title = resolveExpenseTitle(
        ctx.expenseTitle,
        event.expenseTitle,
        event.payload?.title,
        "uma conta",
      );
      const totalCents =
        typeof event.payload?.totalCents === "number"
          ? event.payload.totalCents
          : null;
      return totalCents !== null
        ? `${actor} adicionou ${title} (${formatBRL(totalCents)})`
        : `${actor} adicionou ${title}`;
    }

    case "expense_edited":
      return describeExpenseEdited(event, actor, ctx);

    case "expense_deleted": {
      const title = resolveExpenseTitle(
        ctx.expenseTitle,
        event.expenseTitle,
        event.payload?.title,
        "a conta",
      );
      return `${actor} excluiu ${title}`;
    }

    case "expense_restored": {
      const title = resolveExpenseTitle(
        ctx.expenseTitle,
        event.expenseTitle,
        event.payload?.title,
        "a conta",
      );
      return `${actor} restaurou ${title}`;
    }

    case "settlement_recorded": {
      const amountCents =
        typeof event.payload?.amountCents === "number"
          ? event.payload.amountCents
          : 0;
      const amount = formatBRL(amountCents);
      const fromUserId =
        typeof event.payload?.fromUserId === "string"
          ? event.payload.fromUserId
          : null;
      const toUserId =
        typeof event.payload?.toUserId === "string"
          ? event.payload.toUserId
          : null;

      if (fromUserId === ctx.viewerId) {
        return `Você pagou ${amount} para ${resolveName(ctx.nameOf, toUserId)}`;
      }
      if (toUserId === ctx.viewerId) {
        return `${resolveName(ctx.nameOf, fromUserId)} pagou ${amount} pra você`;
      }
      return `${resolveName(ctx.nameOf, fromUserId)} pagou ${amount} para ${resolveName(ctx.nameOf, toUserId)}`;
    }

    case "settlement_voided": {
      const amountCents =
        typeof event.payload?.amountCents === "number"
          ? event.payload.amountCents
          : 0;
      const amount = formatBRL(amountCents);
      return `${actor} desfez um pagamento de ${amount}`;
    }

    case "member_invited": {
      const userIds = Array.isArray(event.payload?.userIds)
        ? (event.payload.userIds as string[])
        : event.subjectUserId
          ? [event.subjectUserId]
          : [];
      const names =
        userIds.length > 0
          ? formatNames(userIds.map((id) => resolveName(ctx.nameOf, id)))
          : "alguém";
      return `${actor} convidou ${names}`;
    }

    case "member_joined": {
      const subject = resolveName(ctx.nameOf, event.subjectUserId);
      return `${sentenceStart(subject)} entrou no grupo`;
    }

    case "member_left": {
      const subject = resolveName(ctx.nameOf, event.subjectUserId);
      return `${sentenceStart(subject)} saiu do grupo`;
    }

    case "member_removed": {
      const subject = resolveName(ctx.nameOf, event.subjectUserId);
      return `${actor} removeu ${subject}`;
    }

    case "guest_claimed": {
      const subject = resolveName(ctx.nameOf, event.subjectUserId);
      const displayName =
        typeof event.payload?.displayName === "string" &&
        event.payload.displayName.trim().length > 0
          ? event.payload.displayName
          : "convidado";
      return `${sentenceStart(subject)} entrou como ${displayName}`;
    }

    case "assignment_room_opened": {
      const title = resolveExpenseTitle(
        ctx.expenseTitle,
        event.expenseTitle,
        event.payload?.title,
        "a conta",
      );
      return `${actor} abriu a conta ${title}. Marca o que é seu!`;
    }

    case "nudge": {
      const subject = resolveName(ctx.nameOf, event.subjectUserId);
      return `${actor} lembrou ${subject} de acertar as contas`;
    }

    default:
      return `${actor} realizou uma ação`;
  }
}
