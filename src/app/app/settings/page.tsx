"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { SettingsScreen } from "@/account/ui/settings/settings-screen";
import { SettingsSkeleton } from "@/account/ui/settings/settings-skeleton";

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
