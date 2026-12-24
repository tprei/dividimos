"use client";

import { Suspense, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { NewExpenseSkeleton } from "@/expenses/ui/wizard/new-expense-skeleton";
import { parseWizardModes } from "@/expenses/domain/wizard-modes";
import { useBillWizard } from "@/shell/ui/bill-wizard/use-bill-wizard";
import { BillWizardScreen } from "@/shell/ui/bill-wizard/bill-wizard-screen";

function NewBillPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const modes = useMemo(() => parseWizardModes(searchParams), [searchParams]);
  const wizard = useBillWizard({ router, modes });
  return <BillWizardScreen wizard={wizard} />;
}

export default function NewBillPage() {
  return (
    <Suspense fallback={<NewExpenseSkeleton />}>
      <NewBillPageContent />
    </Suspense>
  );
}
