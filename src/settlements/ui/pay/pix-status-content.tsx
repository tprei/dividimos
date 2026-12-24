import { KeyRound } from "lucide-react";
import Link from "next/link";
import { Button } from "@/shared/ui/button";
import { PixErrorState } from "./pix-error-state";
import type { PixPayloadState } from "./pix-payload";
import { BrandMark } from "@/shared/ui/brand-mark";

interface PixStatusContentProps {
  payload: PixPayloadState;
  recipientName: string;
  retrying: boolean;
  onRetry: () => void;
}

export function PixStatusContent({ payload, recipientName, retrying, onRetry }: PixStatusContentProps) {
  return payload.status === "idle" || payload.status === "loading" ? (
    <div role="status" aria-label="Gerando código Pix" className="flex h-24 w-full items-center justify-center">
      <BrandMark state="working" className="size-8" />
    </div>
  ) : payload.status === "missing-key-recipient" ? (
    <>
      <KeyRound className="size-6 text-muted-foreground" aria-hidden="true" />
      <p className="text-sm text-muted-foreground">
        {recipientName} ainda não liberou a chave Pix neste grupo
      </p>
    </>
  ) : payload.status === "missing-key-owner" ? (
    <>
      <KeyRound className="size-6 text-muted-foreground" aria-hidden="true" />
      <p className="text-sm text-muted-foreground">Você ainda não cadastrou uma chave Pix</p>
      <Button nativeButton={false} render={<Link href="/app/profile" />} variant="outline" className="min-h-11">
        Cadastrar chave Pix
      </Button>
    </>
  ) : payload.status === "error" ? (
    <PixErrorState reason={payload.reason} retrying={retrying} onRetry={onRetry} />
  ) : null;
}
