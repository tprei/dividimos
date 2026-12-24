"use client";

import { PageError } from "@/shared/ui/page-error";

export default function AuthError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <PageError area="AuthError" error={error} reset={reset} home="/" />;
}
