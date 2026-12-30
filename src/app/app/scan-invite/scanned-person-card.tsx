"use client";

import type { useStartExpenseWithPerson } from "@/expenses/ui/wizard/use-start-expense-with-person";
import type { Person } from "@/people/domain/person";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Button } from "@/shared/ui/button";

interface ScannedPersonCardProps {
  person: Person;
  start: ReturnType<typeof useStartExpenseWithPerson>;
  onCancel: () => void;
}

export function ScannedPersonCard({ person, start, onCancel }: ScannedPersonCardProps) {
  const { startBill, openConversation, starting } = start;
  return (
    <div className="grid gap-4 rounded-2xl border bg-card p-5 text-center">
      <div className="flex flex-col items-center gap-2">
        <UserAvatar
          id={person.id}
          name={person.name}
          avatarUrl={person.avatarUrl ?? null}
          size="lg"
          isBot={person.isBot}
        />
        <p className="text-base font-semibold">{person.name}</p>
        <p className="text-sm text-muted-foreground">@{person.handle}</p>
      </div>
      <Button
        className="h-11 w-full"
        disabled={starting !== null}
        pending={starting === "bill"}
        onClick={() => void startBill(person.id)}
      >
        Dividir uma conta
      </Button>
      <Button
        variant="outline"
        className="h-11 w-full"
        disabled={starting !== null}
        pending={starting === "conversation"}
        onClick={() => void openConversation(person.id)}
      >
        Mandar mensagem
      </Button>
      <Button variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={onCancel}>
        Cancelar
      </Button>
    </div>
  );
}
