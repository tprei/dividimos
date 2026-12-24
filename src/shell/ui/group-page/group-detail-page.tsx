"use client";

import { useParams } from "next/navigation";
import { GroupDetailContent } from "@/shell/ui/group-page/group-detail-content";

export function GroupDetailPage() {
  const params = useParams<{ id: string }>();
  return <GroupDetailContent groupId={params.id} />;
}
