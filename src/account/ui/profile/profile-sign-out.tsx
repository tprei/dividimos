import { motion } from "framer-motion";
import { LogOut } from "lucide-react";
import { Button } from "@/shared/ui/button";

interface ProfileSignOutProps {
  pending: boolean;
  error: string | null;
  onSignOut: () => Promise<void>;
}

export function ProfileSignOut({
  pending: signOutPending,
  error: signOutError,
  onSignOut: handleSignOut,
}: ProfileSignOutProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.25, duration: 0.4 }}
      className="mt-8"
    >
      {signOutError && (
        <div role="alert" className="mb-3 flex items-center justify-between gap-3 text-sm text-destructive">
          <span>{signOutError}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void handleSignOut()}
            disabled={signOutPending}
          >
            Tentar novamente
          </Button>
        </div>
      )}
      <Button
        variant="outline"
        className="w-full gap-2 text-destructive"
        onClick={() => void handleSignOut()}
        pending={signOutPending}
        pendingLabel="Saindo…"
      >
        <LogOut className="h-4 w-4" />
        Sair
      </Button>
    </motion.div>
  );
}
