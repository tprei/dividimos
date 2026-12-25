"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { completeGoogleRedirect } from "@/account/infrastructure/native-sign-in";
import { createClient } from "@/shared/backend/supabase-browser";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Logo } from "@/shared/ui/logo";

export default function AuthPopupPage() {
  const router = useRouter();

  useEffect(() => {
    const finish = async () => {
      try {
        const { signedIn, next } = await completeGoogleRedirect(createClient());
        const destination = encodeURIComponent(next);
        if (!signedIn) {
          router.replace(`/auth?error=callback_failed&next=${destination}`);
          return;
        }
        router.replace(`/auth/continue?next=${destination}`);
        router.refresh();
      } catch {
        router.replace("/auth?error=callback_failed");
      }
    };
    void finish();
  }, [router]);

  return (
    <div role="status" className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-background px-4 py-8">
      <Logo size="md" />
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <BrandMark state="working" className="size-5" /> Entrando…
      </p>
    </div>
  );
}
