import { Delete } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/shared/ui/button";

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
      <span className="m-0.5 flex flex-1 items-center justify-center self-stretch rounded-lg bg-muted text-2xl font-bold">
        {children}
      </span>
    </Button>
  );
}

export interface NumberKeysProps {
  disabled: boolean;
  canErase: boolean;
  onDigit: (digit: string) => void;
  onErase: () => void;
}

/** The keypad for the number of a room. */
export function NumberKeys({ disabled, canErase, onDigit, onErase }: NumberKeysProps) {
  const digit = (value: string) => (
    <Key key={value} label={value} disabled={disabled} onPress={() => onDigit(value)}>
      {value}
    </Key>
  );
  return (
    <div role="group" aria-label="Números" className="mx-auto grid max-w-sm grid-cols-3">
      {Array.from("123456789", digit)}
      <span aria-hidden="true" />
      {digit("0")}
      <Key label="Apagar número" disabled={!canErase} onPress={onErase}>
        <Delete className="size-6" aria-hidden="true" />
      </Key>
    </div>
  );
}
