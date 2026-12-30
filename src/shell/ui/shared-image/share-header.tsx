import { X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { ScreenHeader } from "@/shared/ui/screen-header";

export function ShareHeader({ title, onBack, onClose }: { title: string; onBack?: () => void; onClose: () => void }) {
  return (
    <ScreenHeader
      title={title}
      back={onBack !== undefined}
      onBack={onBack}
      action={
        <Button variant="ghost" size="icon" aria-label="Fechar" onClick={onClose}>
          <X className="size-5" />
        </Button>
      }
    />
  );
}
