"use client";

import { Camera, ListPlus, Mic, type LucideIcon } from "lucide-react";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";

export interface StartShortcutsProps {
  onScanReceipt: () => void;
  onVoiceExpense: () => void;
  /** Null while the bill already is a list of items. */
  onItems: (() => void) | null;
}

/** The other ways to start a bill, for when one total is not the quickest. */
export function StartShortcuts({ onScanReceipt, onVoiceExpense, onItems }: StartShortcutsProps) {
  return (
    <div className="@container">
      <div className="grid auto-cols-fr grid-flow-col gap-2">
        <Shortcut icon={Camera} text="Ler a nota" onClick={onScanReceipt} />
        <Shortcut icon={Mic} text="Falar" onClick={onVoiceExpense} />
        {onItems && <Shortcut icon={ListPlus} text="Por item" onClick={onItems} />}
      </div>
    </div>
  );
}

function Shortcut({ icon: Icon, text, onClick }: { icon: LucideIcon; text: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="secondary"
      onClick={() => {
        haptics.selectionChanged();
        onClick();
      }}
      className="h-auto min-h-12 flex-col gap-1 px-1 py-2 whitespace-normal @min-[21rem]:flex-row @min-[21rem]:gap-2"
    >
      <Icon aria-hidden="true" />
      {text}
    </Button>
  );
}
