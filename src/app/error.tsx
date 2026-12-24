"use client";

import { PageError } from "@/shared/ui/page-error";

export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <PageError area="RootError" error={error} reset={reset} home="/app" />;
}
