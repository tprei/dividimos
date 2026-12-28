import { X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

interface CreateGroupFormProps {
  name: string;
  creating: boolean;
  onNameChange: (name: string) => void;
  onCreate: (formId: string) => Promise<void>;
  onClose: () => void;
}

export function CreateGroupForm({ name, creating, onNameChange, onCreate, onClose }: CreateGroupFormProps) {
  const [formId] = useState(() => crypto.randomUUID());
  return (
    <div className="rounded-2xl border bg-card p-4">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">Novo grupo</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Fechar criação de grupo"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </div>
      <Input
        className="mt-3 min-h-11"
        placeholder="Nome do grupo"
        aria-label="Nome do grupo"
        value={name}
        onChange={(event) => onNameChange(event.target.value)}
        autoFocus
        onKeyDown={(event) => {
          if (event.key === "Enter") void onCreate(formId);
        }}
      />
      <Button
        type="button"
        className="mt-3 w-full"
        onClick={() => void onCreate(formId)}
        pending={creating}
        pendingLabel="Criando…"
        disabled={!name.trim()}
      >
        Criar grupo
      </Button>
    </div>
  );
}
