import { BrandMark } from "@/shared/ui/brand-mark";
import { Button } from "@/shared/ui/button";
import { LetterKeys } from "./letter-keys";
import type { WordsEntry as Entry } from "./use-words-entry";
import { WordTiles } from "./word-tiles";

function EntryLine({ entry: { status, retry }, invitation }: WordsEntryProps) {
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

export interface WordsEntryProps {
  entry: Entry;
  /** What to do, until there is something else to say. */
  invitation: string;
}

/** The two words of a room and the keyboard for them. The room opens by itself when they are complete. */
export function WordsEntry({ entry, invitation }: WordsEntryProps) {
  const { typed, status } = entry;
  const verdict = status.kind === "found" || status.kind === "wrong" ? status.kind : null;
  return (
    <div className="flex flex-col gap-1">
      <div aria-live="polite" className="flex min-h-11 items-center justify-center px-4">
        <EntryLine entry={entry} invitation={invitation} />
      </div>
      <div className="mx-auto mb-3 flex w-full max-w-84 flex-col gap-1.5 px-4 compact:mb-2 compact:max-w-68">
        <WordTiles value={typed.first} active={typed.first.word === null} verdict={verdict} />
        <WordTiles value={typed.second} active={typed.first.word !== null} verdict={verdict} />
      </div>
      <div className="px-1">
        <LetterKeys next={entry.next} canErase={entry.canErase} onLetter={entry.type} onErase={entry.erase} />
      </div>
    </div>
  );
}
