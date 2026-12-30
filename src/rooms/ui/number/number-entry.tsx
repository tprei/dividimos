import { BrandMark } from "@/shared/ui/brand-mark";
import { Button } from "@/shared/ui/button";
import { NumberKeys } from "./number-keys";
import { NumberTiles } from "./number-tiles";
import type { NumberEntry as Entry } from "./use-number-entry";

function EntryLine({ entry: { status, retry }, invitation }: NumberEntryProps) {
  if (status.kind === "typing") return <p className="text-sm font-semibold text-muted-foreground">{invitation}</p>;
  if (status.kind === "wrong" || status.kind === "failed") {
    return (
      <div role="alert" className="flex items-center justify-center gap-2">
        <p className="text-sm font-semibold text-balance text-destructive-text">{status.message}</p>
        {status.kind === "failed" && (
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Tentar de novo
          </Button>
        )}
      </div>
    );
  }
  return (
    <p role="status" className="flex items-center gap-2 text-sm font-semibold">
      <BrandMark state="working" className="size-5" />
      {status.kind === "found" ? "Abrindo a sala…" : "Procurando a sala…"}
    </p>
  );
}

export interface NumberEntryProps {
  entry: Entry;
  /** What to do, until there is something else to say. */
  invitation: string;
}

/** The number of a room and the keypad for it. The room opens by itself at the fourth digit. */
export function NumberEntry({ entry, invitation }: NumberEntryProps) {
  const { digits, status } = entry;
  const found = status.kind === "found";
  return (
    <div className="flex flex-col gap-1">
      <div aria-live="polite" className="flex min-h-11 items-center justify-center px-4">
        <EntryLine entry={entry} invitation={invitation} />
      </div>
      <div className="mx-auto mb-3 w-full max-w-76 px-4 compact:mb-2 compact:max-w-60">
        <NumberTiles digits={digits} verdict={found || status.kind === "wrong" ? status.kind : null} />
      </div>
      <div className="px-3">
        <NumberKeys disabled={found} canErase={digits !== "" && !found} onDigit={entry.type} onErase={entry.erase} />
      </div>
    </div>
  );
}
