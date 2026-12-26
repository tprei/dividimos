"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function WarmApp() {
  const router = useRouter();

  useEffect(() => {
    router.prefetch("/app");
  }, [router]);

  return null;
}
