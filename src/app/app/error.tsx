"use client";

import { PageError } from "@/shared/ui/page-error";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <PageError area="AppError" error={error} reset={reset} home="/app" />;
}
