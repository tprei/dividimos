import { ConversationDetailPage } from "@/shell/ui/conversation-page/conversation-detail-page";

export function generateStaticParams() {
  return [];
}

export const dynamicParams = true;

export default function ConversationPage() {
  return <ConversationDetailPage />;
}
