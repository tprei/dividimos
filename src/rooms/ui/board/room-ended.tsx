import { ReceiptText } from "lucide-react";
import { Button } from "@/shared/ui/button";

export function RoomAccessRemoved() {
  return (
    <section className="rounded-2xl border bg-card p-5">
      <h2 className="font-heading text-lg font-semibold">Seu acesso foi removido</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Suas escolhas foram liberadas. Peça um novo convite ao anfitrião se precisar voltar.
      </p>
    </section>
  );
}

export function RoomCancelled({ onCreateBill }: { onCreateBill: () => void }) {
  return (
      <section className="flex flex-col items-center rounded-3xl border bg-card px-5 py-10 text-center" aria-labelledby="room-cancelled-heading">
        <div className="flex size-16 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <ReceiptText className="size-8" aria-hidden="true" />
        </div>
        <h2 id="room-cancelled-heading" className="mt-5 font-heading text-xl font-semibold">Sala cancelada</h2>
        <p className="mt-2 max-w-sm text-sm text-muted-foreground">
          Nenhuma conta foi registrada por esta sala. Você pode começar outra conta sem reaproveitar este convite.
        </p>
        <Button type="button" className="mt-6 w-full max-w-sm" onClick={onCreateBill}>
          Criar outra sala
        </Button>
      </section>
  );
}

export function RoomRegistered() {
  return (
    <section className="rounded-2xl border bg-card p-4">
      <h2 className="font-heading font-semibold">Conta registrada</h2>
      <p className="mt-1 text-sm text-muted-foreground">A divisão atual está disponível para consulta.</p>
    </section>
  );
}
