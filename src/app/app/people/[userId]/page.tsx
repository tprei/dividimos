import { PersonDetailPage } from "@/shell/ui/person-page/person-detail-page";

export function generateStaticParams() {
  return [];
}

export const dynamicParams = true;

export default function Page() {
  return <PersonDetailPage />;
}
