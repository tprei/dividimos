import { useState } from "react";
import type { ExampleSet } from "@/components/design/example";
import { Money } from "@/components/shared/money";
import { SwipeableArchiveRow, type SwipeableArchiveRowProps } from "@/components/shared/swipeable-archive-row";
import { ListRow } from "@/components/ui/list-row";

type RowMode = "archive" | "blocked" | "none";

function actionFor(mode: RowMode, archived: boolean): SwipeableArchiveRowProps["action"] {
  if (mode === "blocked") return "blocked_by_balance";
  if (mode === "none") return null;
  return archived ? "unarchive" : "archive";
}

function ArchivableRow({ mode, title }: { mode: RowMode; title: string }) {
  const [archived, setArchived] = useState(false);
  return (
    <SwipeableArchiveRow
      action={actionFor(mode, archived)}
      onArchive={() => setArchived(true)}
      onUnarchive={() => setArchived(false)}
    >
      <ListRow
        title={title}
        subtitle="3 pessoas"
        trailing={<Money cents={12000} tone="negative" size="sm" />}
      />
    </SwipeableArchiveRow>
  );
}

export const swipeableArchiveRowExamples: ExampleSet = {
  slug: "swipeable-archive-row",
  name: "SwipeableArchiveRow",
  group: "shared",
  source: "src/components/shared/swipeable-archive-row.tsx",
  useWhen:
    "Use it around a list row to reveal one archive or unarchive action by swipe or chevron, passing null for rows without that action, and never for deleting.",
  examples: [
    {
      id: "swipe-to-archive",
      title: "Swipe to archive",
      render: () => (
        <div className="flex flex-col gap-3">
          <ArchivableRow mode="archive" title="Apartamento da praia" />
        </div>
      ),
    },
    {
      id: "balance-pending",
      title: "Balance pending",
      render: () => (
        <div className="flex flex-col gap-3">
          <ArchivableRow mode="blocked" title="Viagem para Ubatuba" />
        </div>
      ),
    },
    {
      id: "no-archive-action",
      title: "No archive action",
      render: () => (
        <div className="flex flex-col gap-3">
          <ArchivableRow mode="none" title="Churrasco de aniversário" />
        </div>
      ),
    },
    {
      id: "long-title",
      title: "Long Portuguese title",
      render: () => (
        <div className="flex flex-col gap-3">
          <ArchivableRow
            mode="archive"
            title="Apartamento alugado para o feriado prolongado com a família toda e as contas de luz"
          />
        </div>
      ),
    },
  ],
};
