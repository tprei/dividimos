import Link from "next/link";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Money } from "@/shared/ui/money";
import { MONEY_READ_LABEL, MoneyReadState, type PendingMoneyRead } from "@/groups/ui/money-read-state";
import { UserAvatar } from "@/people/ui/user-avatar";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { formatBRL } from "@/shared/kernel/cents";
import type { ConversationRowData } from "@/conversations/domain/conversation-row";
import { LOCKED_GROUP_TITLE, LockedGroupNotice } from "@/keys/ui/locked-group-notice";
import { clockTime, shortDate } from "@/shared/kernel/dates";
import { selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";

function formatConversationTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "";
  return date.toDateString() === new Date().toDateString() ? clockTime(isoDate) : shortDate(isoDate);
}

function balanceLabel(kind: ConversationRowData["kind"], netCents: number): string {
  if (netCents < 0) return `você deve ${formatBRL(Math.abs(netCents))}`;
  if (netCents > 0) return `${kind === "dm" ? "te deve" : "te devem"} ${formatBRL(netCents)}`;
  return "em dia";
}

export function ConversationRow({
  row,
  showArchiveWarning,
  archiving,
}: {
  row: ConversationRowData;
  showArchiveWarning: boolean;
  archiving: boolean;
}) {
  const avatar = useAppStore((state) => state.groups[row.groupId]?.overview?.avatar);
  const locked = useKeyStore((state) => state.lockedGroupIds.includes(row.groupId));
  const moneyRead = useAppStore((state) => selectMoneyRead(state, row.groupId));
  const pendingMoneyRead: PendingMoneyRead = moneyRead === "ready" ? "loading" : moneyRead;
  const moneyLabel = locked
    ? LOCKED_GROUP_TITLE
    : row.netCents === null
      ? MONEY_READ_LABEL[pendingMoneyRead]
      : balanceLabel(row.kind, row.netCents);
  const archiveWarning = showArchiveWarning && !locked ? "Arquivada com saldo" : null;
  const preview = row.statusLine ?? row.preview ?? "Sem mensagens";
  const showEmptyPreview =
    archiveWarning === null && row.statusLine === null && (row.preview === null || row.preview === "Sem mensagens");
  const unreadLabel = `${row.unreadCount} mensagens não lidas`;

  return (
    <Link
      href={row.href}
      aria-label={`${row.title}, ${moneyLabel}${archiveWarning === null ? "" : `, ${archiveWarning}`}, ${row.unreadCount} não lidas`}
      data-testid={`conversation-row-${row.kind}`}
      aria-busy={archiving}
      className="flex min-h-16 min-w-0 items-center gap-3 rounded-2xl px-3 py-2.5 outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring motion-safe:active:scale-[0.98]"
    >
      <span className="shrink-0 large-text:self-start large-text:*:size-[40px] large-text:*:text-body-compact">
        {row.kind === "group" ? (
          <GroupAvatar name={row.avatarName} groupId={row.groupId} avatar={avatar} />
        ) : (
          <UserAvatar
            id={row.avatarId}
            name={row.avatarName}
            avatarUrl={row.avatarUrl}
            size="md"
            isBot={row.avatarIsBot}
          />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-x-3 large-text:flex-wrap">
          <span title={row.title} className="min-w-0 flex-1 truncate text-base font-semibold large-text:basis-full">
            {row.title}
          </span>
          {archiving && <BrandMark state="working" className="size-4" />}
          {locked && <LockedGroupNotice variant="row" />}
          {!locked && row.netCents === null && <MoneyReadState status={pendingMoneyRead} variant="inline" />}
          {!locked && row.netCents !== null && row.netCents !== 0 && (
            <span className="text-sm">
              <span
                className={`hidden font-semibold large-text:inline ${row.netCents > 0 ? "text-success-text" : "text-destructive-text"}`}
              >
                {row.netCents < 0 ? "Você deve " : row.kind === "dm" ? "Te deve " : "Te devem "}
              </span>
              <Money
                cents={row.netCents}
                signed
                size="sm"
                tone={row.netCents > 0 ? "positive" : "negative"}
                className="large-text:hidden"
              />
              <Money
                cents={Math.abs(row.netCents)}
                size="sm"
                tone={row.netCents > 0 ? "positive" : "negative"}
                className="hidden large-text:inline"
              />
            </span>
          )}
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-2">
          <span
            title={archiveWarning ?? undefined}
            className={`min-w-0 flex-1 truncate text-sm ${row.unreadCount > 0 ? "font-semibold text-foreground" : "text-muted-foreground"} ${showEmptyPreview ? "italic" : ""}`}
          >
            {archiveWarning ?? (
              <>
                {row.kind === "dm" && row.previewIsMine && row.statusLine === null && "Você: "}
                {row.kind === "group" &&
                  row.speaker &&
                  `${row.previewIsMine ? "Você" : row.speaker.name.split(" ")[0]}: `}
                {preview}
              </>
            )}
          </span>
          {row.lastMessageAt && (
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground large-text:hidden">
              {formatConversationTime(row.lastMessageAt)}
            </span>
          )}
          {row.unreadCount > 0 && (
            <span
              aria-label={unreadLabel}
              data-testid="unread-badge"
              className="flex size-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-2xs font-bold text-primary-foreground"
            >
              {row.unreadCount > 99 ? "99+" : row.unreadCount}
            </span>
          )}
        </span>
      </span>
    </Link>
  );
}
