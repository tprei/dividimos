import { Delete } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/shared/ui/button";

// No K, W or Y: no room word has them, and without them eight keys to a row stay wide enough for a thumb.
const LETTERS = Array.from("QERTUIOPASDFGHJLZXCVBNM");
const CAP = "m-0.5 flex flex-1 items-center justify-center self-stretch rounded-lg bg-muted text-lg font-bold";

interface KeyProps {
  label: string;
  disabled: boolean;
  onPress: () => void;
  children: ReactNode;
}

function Key({ label, disabled, onPress, children }: KeyProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      aria-label={label}
      disabled={disabled}
      className="h-13 min-w-0 rounded-lg p-0 hover:bg-transparent disabled:opacity-25 dark:hover:bg-transparent compact:h-11"
      onClick={onPress}
    >
      <span className={CAP}>{children}</span>
    </Button>
  );
}

export interface LetterKeysProps {
  /** The letters that can come next. The others stay in place, faded. */
  next: ReadonlySet<string>;
  canErase: boolean;
  onLetter: (letter: string) => void;
  onErase: () => void;
}

/** The keyboard for the words of a room. A letter that leads to no word cannot be pressed. */
export function LetterKeys({ next, canErase, onLetter, onErase }: LetterKeysProps) {
  return (
    <div className="@container">
      <div role="group" aria-label="Letras" className="grid grid-cols-6 @min-[22rem]:grid-cols-8">
        {LETTERS.map((letter) => (
          <Key key={letter} label={letter} disabled={!next.has(letter)} onPress={() => onLetter(letter)}>
            {letter}
          </Key>
        ))}
        <Key label="Apagar letra" disabled={!canErase} onPress={onErase}>
          <Delete className="size-5" aria-hidden="true" />
        </Key>
      </div>
    </div>
  );
}
