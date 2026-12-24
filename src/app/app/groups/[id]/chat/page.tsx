import { GroupChatPage } from "@/conversations/ui/thread/group-chat-client";

export function generateStaticParams() {
  return [];
}

export const dynamicParams = true;

export default function Page() {
  return <GroupChatPage />;
}
