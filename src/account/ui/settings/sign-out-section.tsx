import { motion } from "framer-motion";
import { popIn } from "@/shared/ui/animations";
import { LogOut } from "lucide-react";
import { Button } from "@/shared/ui/button";
import type { ReactNode } from "react";

interface SignOutSectionProps {
  pending: boolean;
  error: string | null;
  onSignOut: () => Promise<void>;
  confirmation: ReactNode;
}

export function SignOutSection({
  pending: signOutPending,
  error: signOutError,
  onSignOut: handleSignOut,
  confirmation,
}: SignOutSectionProps) {
  return (
    <motion.div
      variants={popIn} initial="hidden" animate="visible"
      className="mt-6"
    >
      {signOutError && (
        <div role="alert" className="mb-3 flex items-center justify-between gap-3 text-sm text-destructive">
          <span>{signOutError}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void handleSignOut()}
            pending={signOutPending}
          >
            Tentar novamente
          </Button>
        </div>
      )}
      <Button
        variant="outline"
        className="w-full gap-2 text-destructive-text"
        onClick={() => void handleSignOut()}
        pending={signOutPending}
        pendingLabel="Saindo…"
      >
        <LogOut className="h-4 w-4" />
        Sair da conta
      </Button>
      {confirmation}
    </motion.div>
  );
}
