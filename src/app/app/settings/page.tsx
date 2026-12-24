"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { SettingsScreen, SettingsSkeleton } from "@/account/ui/settings/settings-screen";

function SettingsRoute() {
  const searchParams = useSearchParams();
  return <SettingsScreen initialDeletionOpen={searchParams.get("excluir") === "1"} />;
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <SettingsRoute />
    </Suspense>
  );
}
