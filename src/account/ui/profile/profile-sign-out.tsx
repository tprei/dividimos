"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useSignOut } from "@/account/ui/settings/use-sign-out";
import { Button } from "@/shared/ui/button";
import { SIGN_OUT_CHOICE, useConfirmation } from "@/shared/ui/use-confirmation";

export function ProfileSignOut() {
  const router = useRouter();
  const { pending, error, signOut } = useSignOut();
  const { confirm, confirmation } = useConfirmation();

  async function leave() {
    if (error === null && !(await confirm(SIGN_OUT_CHOICE))) return;
    const result = await signOut();
    if (result.ok) router.replace("/auth");
  }

  return (
    <div>
      {error !== null && (
        <p role="alert" className="mb-2 text-sm text-destructive-text">
          {error}
        </p>
      )}
      <Button
        variant="outline"
        className="w-full gap-2 text-destructive-text"
        onClick={() => void leave()}
        pending={pending}
        pendingLabel="Saindo…"
      >
        <LogOut aria-hidden="true" className="size-4" />
        {error === null ? "Sair" : "Tentar sair de novo"}
      </Button>
      {confirmation}
    </div>
  );
}
