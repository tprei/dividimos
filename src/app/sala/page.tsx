import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { evaluateServerFinancialGate } from "@/shared/backend/maintenance-gate";
import { EnterRoomPage } from "@/shell/ui/enter-room/enter-room-page";

export const metadata: Metadata = {
  title: "Entrar em sala | Dividimos",
  description: "Leia o QR code ou digite as duas palavras e marque o que você consumiu.",
};

export default function EnterRoomRoute() {
  const gate = evaluateServerFinancialGate();
  if (!gate.compatible) redirect(`/manutencao?reason=${encodeURIComponent(gate.issue.code)}`);
  return <EnterRoomPage />;
}
