import { GroupChatPage } from "@/conversations/ui/thread/group-chat-client";
import { invitedTo, threadState, trucoChat, trucoThread, withoutBills } from "../sample/conversations";
import { groupsState } from "../sample/groups";
import { caio } from "../sample/people";
import type { Screens } from "../screen";

const groupId = trucoChat.group.id;
const address = { path: `/app/groups/${groupId}/chat`, params: { id: groupId } };

export const screens: Screens = {
  filled: {
    ...address,
    shell: "app",
    state: { ...groupsState(trucoChat), ...threadState(groupId, trucoThread) },
    render: () => <GroupChatPage />,
  },
  empty: {
    ...address,
    shell: "app",
    state: { ...groupsState(withoutBills(trucoChat)), ...threadState(groupId) },
    render: () => <GroupChatPage />,
  },
  loading: { ...address, shell: "opening" },
  invite: {
    ...address,
    shell: "app",
    state: groupsState(invitedTo(trucoChat, caio)),
    render: () => <GroupChatPage />,
  },
};
