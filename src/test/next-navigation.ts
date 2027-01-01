import type { useRouter as useNextRouter } from "next/navigation";
import { useMemo } from "react";
import { vi } from "vitest";

export const router = {
  push: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  refresh: vi.fn(),
  bfcacheId: "test",
} satisfies ReturnType<typeof useNextRouter>;

export const useRouter = () => router;
export const usePathname = () => window.location.pathname;

export function useSearchParams() {
  const { search } = window.location;
  return useMemo(() => new URLSearchParams(search), [search]);
}
