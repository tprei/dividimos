"use client";

import { HistoryContent } from "@/shell/ui/history/history-content";
import { ScreenHeader } from "@/shared/ui/screen-header";

export default function ChargesPage() {
  return <div className="mx-auto max-w-lg md:max-w-2xl"><ScreenHeader back title="Cobranças" /><HistoryContent initialTab="cobrancas" /></div>;
}
