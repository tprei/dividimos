"use client";

import { UserAvatar } from "@/people/ui/user-avatar";
import type { ExpenseVersion } from "@/ledger/domain/expense-record";
import { SectionHeading } from "@/shared/ui/section-heading";
import { describeVersion } from "./change-summary-copy";

interface ExpenseHistoryProps {
  versions: ExpenseVersion[];
  nameOf: (userId: string) => string;
  avatarUrlOf: (userId: string) => string | null;
  showHeading?: boolean;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  const elapsed = Date.now() - date.getTime();
  if (elapsed < MINUTE_MS) return "agora";
  if (elapsed < HOUR_MS) return `há ${Math.floor(elapsed / MINUTE_MS)} min`;
  if (elapsed < DAY_MS) return `há ${Math.floor(elapsed / HOUR_MS)} h`;
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${day}/${month} ${hours}:${minutes}`;
}

export function ExpenseHistory({
  versions,
  nameOf,
  avatarUrlOf,
  showHeading = true,
}: ExpenseHistoryProps) {
  const ordered = [...versions].sort((a, b) => b.versionNo - a.versionNo);

  return (
    <section className={showHeading ? "mt-6" : undefined}>
      {showHeading && <SectionHeading title="Histórico" />}
      <ol className="divide-y divide-border overflow-hidden rounded-2xl border bg-card">
        {ordered.map((v) => {
          const author = nameOf(v.authorId);
          const [first, ...rest] = describeVersion(v, { authorName: author, nameOf });
          return (
            <li key={v.versionNo} className="flex min-h-11 gap-3 px-3 py-2.5">
              <UserAvatar id={v.authorId} name={author} avatarUrl={avatarUrlOf(v.authorId)} size="xs" />
              <div className="min-w-0 flex-1 self-center text-sm">
                <p>{first}</p>
                {rest.map((sentence) => (
                  <p key={sentence} className="text-muted-foreground">{sentence}</p>
                ))}
              </div>
              <time dateTime={v.createdAt} className="shrink-0 text-xs leading-5 text-muted-foreground">
                {formatTimestamp(v.createdAt)}
              </time>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
