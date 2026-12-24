import type { ReactNode } from "react";

export function CenteredScreen({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col items-center justify-center px-6 text-center">
      {children}
    </main>
  );
}
