import { GroupDetailPage } from "@/shell/ui/group-page/group-detail-page";

export function generateStaticParams() {
  return [];
}

export const dynamicParams = true;

export default function Page() {
  return <GroupDetailPage />;
}
