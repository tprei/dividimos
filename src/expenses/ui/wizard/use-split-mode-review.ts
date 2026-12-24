import { useEffect, useState } from "react";
import { replaceLinesByOrigin } from "@/expenses/domain/receipt-lines";
import type { ReceiptItem } from "@/expenses/server/read-receipt";
import { requestSplitModes } from "@/expenses/application/request-claim-modes";
import type { AssignmentItemSplitMode } from "@/expenses/domain/claim-mode";

const LANDED_STATUS_MS = 4000;

type SplitModeLine = {
  origin: number;
  mode: AssignmentItemSplitMode | null;
  handSet: boolean;
  members: readonly SplitModeLine[];
};

export interface ScannedReceiptSplitModeReview {
  modes: readonly (AssignmentItemSplitMode | null)[];
  phase: "waiting" | "landed" | "failed";
  landedStatusCollapsed: boolean;
  onModeChange: (index: number, mode: AssignmentItemSplitMode) => void;
  onCombineLines: (indexes: readonly number[]) => void;
  onSeparateLine: (index: number) => void;
  onRemoveLine: (index: number) => void;
}

export function useSplitModeReview(items: readonly ReceiptItem[]): ScannedReceiptSplitModeReview {
  const [requestItems] = useState(items);
  const [lines, setLines] = useState<SplitModeLine[]>(() =>
    requestItems.map((_, origin) => ({ origin, mode: null, handSet: false, members: [] })),
  );
  const [phase, setPhase] = useState<ScannedReceiptSplitModeReview["phase"]>(
    requestItems.length > 0 ? "waiting" : "landed",
  );
  const [landedStatusCollapsed, setLandedStatusCollapsed] = useState(false);

  useEffect(() => {
    if (requestItems.length === 0) return;
    const controller = new AbortController();
    requestSplitModes(requestItems, controller.signal).then(
      (suggested) => {
        if (controller.signal.aborted) return;
        setLines((current) =>
          current.map((line) => ({
            ...line,
            mode: line.handSet ? line.mode : suggested[line.origin],
          })),
        );
        setPhase("landed");
      },
      () => {
        if (controller.signal.aborted) return;
        setPhase("failed");
      },
    );
    return () => controller.abort();
  }, [requestItems]);

  useEffect(() => {
    if (phase !== "landed") return;
    const timer = setTimeout(() => setLandedStatusCollapsed(true), LANDED_STATUS_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  return {
    modes: lines.map((line) => line.mode),
    phase,
    landedStatusCollapsed,
    onModeChange: (index, mode) => {
      setLines((current) =>
        current.map((line, position) =>
          position === index ? { ...line, mode, handSet: true } : line,
        ),
      );
    },
    onCombineLines: (indexes) => {
      setLines((current) => {
        const selected = indexes.map((index) => current[index]);
        const [first] = selected;
        return replaceLinesByOrigin(current, indexes, [
          {
            ...first,
            members: selected
              .flatMap((line) => (line.members.length > 0 ? line.members : [line]))
              .sort((left, right) => left.origin - right.origin),
          },
        ]);
      });
    },
    onSeparateLine: (index) => {
      setLines((current) => {
        const combined = current[index];
        return replaceLinesByOrigin(
          current,
          [index],
          combined.members.map((member) => ({
            ...member,
            mode: combined.mode,
            handSet: combined.handSet,
          })),
        );
      });
    },
    onRemoveLine: (index) => {
      setLines((current) => current.filter((_, position) => position !== index));
    },
  };
}
