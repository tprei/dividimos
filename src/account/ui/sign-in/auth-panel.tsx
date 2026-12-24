"use client";

import { AuthChooseView } from "@/account/ui/sign-in/auth-choose-view";
import { AuthScanView } from "@/account/ui/sign-in/auth-scan-view";
import { useAuthPanel } from "@/account/ui/sign-in/use-auth-panel";
import { createClient } from "@/shared/backend/supabase-browser";
import { cn } from "@/shared/ui/cn";

interface AuthPanelProps {
  className?: string;
}

export function AuthPanel({ className }: AuthPanelProps) {
  const supabase = createClient();
  const auth = useAuthPanel({ supabase });

  return (
    <div
      className={cn(
        "light-object mt-4.5 w-full max-w-85 flex-none rounded-2xl border border-obj-border bg-obj-card px-5.5 pt-6 pb-5 text-obj-ink shadow-intro-object",
        "intro-short:mt-3 intro-short:px-5 intro-short:pt-5 intro-short:pb-4 intro-narrow:px-4 intro-landscape:mt-0",
        className,
      )}
    >
      {auth.mode === "choose" && <AuthChooseView auth={auth} />}
      {auth.mode === "scan" && <AuthScanView auth={auth} />}
    </div>
  );
}
