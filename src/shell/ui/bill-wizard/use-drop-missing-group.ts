"use client";

import { useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { useDraftStore } from "@/expenses/application/draft-store";
import { useAppStore } from "@/store/app-store";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";

interface UseDropMissingGroupInput {
  flow: Pick<WizardFlow, "formOpened" | "isEditing">;
  pendingSave: WizardData["pendingSave"];
  expense: WizardData["store"]["expense"];
  groups: WizardData["groups"];
}

export function useDropMissingGroup({ flow, pendingSave, expense, groups }: UseDropMissingGroupInput) {
  const { formOpened, isEditing } = flow;
  const loaded = useAppStore((state) => state.bootstrapStatus === "ready");
  const checkedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!formOpened || isEditing || pendingSave || !loaded) return;
    if (!expense || checkedRef.current === expense.id) return;
    checkedRef.current = expense.id;
    if (!expense.groupId || groups[expense.groupId]) return;
    useDraftStore.getState().setGroupSelection(null);
    toast("Você não está mais no grupo dessa conta. As pessoas continuam nela.");
  }, [formOpened, isEditing, pendingSave, loaded, expense, groups]);
}
