"use client";

import { PageError } from "@/shared/ui/page-error";

export default function ProfileError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <PageError area="ProfileError" error={error} reset={reset} home="/" />;
}
