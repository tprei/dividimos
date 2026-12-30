"use client";

import { ActivityContent } from "@/shell/ui/activity/activity-content";
import { ScreenHeader } from "@/shared/ui/screen-header";

export default function ActivityPage() {
  return (
    <>
      <ScreenHeader back title="Atividade" />
      <ActivityContent />
    </>
  );
}
