import { RefreshCw } from "lucide-react";
import { lettersOf, type RoomWords, roomWordsText } from "@/rooms/domain/room-words";
import { WordTiles } from "@/rooms/ui/words/word-tiles";
import { Button } from "@/shared/ui/button";
import { IconButton } from "@/shared/ui/icon-button";
import { Skeleton } from "@/shared/ui/skeleton";

export type RoomWordsState =
  | { status: "loading" }
  | { status: "ready"; words: RoomWords; swapping: boolean }
  | { status: "failed"; message: string };

export interface RoomWordsCardProps {
  state: RoomWordsState;
  onSwap: () => void;
  onRetry: () => void;
}

function wholeWord(word: string) {
  return { letters: lettersOf(word), word };
}

function PendingWords() {
  return (
    <div role="status" aria-label="Escolhendo as palavras…" className="grid grid-cols-5 gap-1.5">
      {Array.from({ length: 10 }, (_, index) => (
        <Skeleton key={index} className="aspect-square rounded-control" />
      ))}
    </div>
  );
}

/** The two words of a room, to say out loud across the table to whoever does not scan the code. */
export function RoomWordsCard({ state, onSwap, onRetry }: RoomWordsCardProps) {
  if (state.status === "failed") {
    return (
      <div role="alert" className="flex flex-col items-center gap-2 text-center">
        <p className="text-sm text-pretty text-destructive-text">{state.message}</p>
        <Button type="button" variant="outline" onClick={onRetry}>
          Tentar de novo
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="-mt-2 flex items-center justify-between gap-2">
        <p className="text-sm text-obj-ink-soft">
          ou digite em <b className="font-bold text-obj-ink">Entrar em sala</b>
        </p>
        <IconButton
          type="button"
          className="-mr-2"
          aria-label="Trocar palavras"
          disabled={state.status === "loading"}
          pending={state.status === "ready" && state.swapping}
          onClick={onSwap}
        >
          <RefreshCw className="size-4" aria-hidden="true" />
        </IconButton>
      </div>
      <div className="mx-auto w-full max-w-56">
        {state.status === "loading" ? (
          <PendingWords />
        ) : (
          <div role="group" aria-label="Palavras da sala" key={roomWordsText(state.words)} className="flex flex-col gap-1.5">
            <WordTiles value={wholeWord(state.words.first)} />
            <WordTiles value={wholeWord(state.words.second)} />
          </div>
        )}
      </div>
    </div>
  );
}
