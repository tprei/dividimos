import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { evaluateServerFinancialGate } from "@/shared/backend/maintenance-gate";
import { RoomPageClient } from "@/shell/ui/room-page/room-page-client";

const ROOM_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const metadata: Metadata = {
  title: { absolute: "Te chamaram pra dividir uma conta" },
  description: "Não precisa baixar nada nem criar conta.",
  robots: { index: false },
};

export default async function AssignmentRoomPage({ params }: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await params;
  if (!ROOM_ID_RE.test(roomId)) notFound();

  const gate = evaluateServerFinancialGate();
  if (!gate.compatible) {
    redirect(`/manutencao?reason=${encodeURIComponent(gate.issue.code)}`);
  }

  return <RoomPageClient roomId={roomId.toLowerCase()} />;
}
