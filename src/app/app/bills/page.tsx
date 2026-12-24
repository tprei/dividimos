"use client";

import { BillsListContent } from "@/shell/ui/history/bills-list-content";
import { ScreenHeader } from "@/shared/ui/screen-header";

export default function BillsPage() {
  return <div className="mx-auto max-w-lg md:max-w-2xl"><ScreenHeader back title="Contas" /><BillsListContent /></div>;
}
