import { Button } from "@/shared/ui/button";

type RoomUnavailableProps = { message: string; onCreateBill: () => void; onBack: () => void };

export function RoomUnavailable({ message, onCreateBill, onBack }: RoomUnavailableProps) {
  return (
    <main className="flex min-h-full items-center justify-center px-4 py-8">
      <section className="w-full max-w-md space-y-4 rounded-2xl border bg-card p-5 text-center">
        <h1 className="font-heading text-xl font-semibold">Convite inválido ou acesso expirado</h1>
        <p role="alert" className="text-sm text-muted-foreground">{message}</p>
        <Button type="button" className="w-full" onClick={onCreateBill}>
          Criar outra sala
        </Button>
        <Button type="button" variant="outline" className="w-full" onClick={onBack}>
          Voltar
        </Button>

      </section>
    </main>
  );
}
