import { GroupChatPage } from "@/conversations/ui/thread/group-chat-client";
import { invitedTo, threadState, trucoChat, trucoThread, withoutBills } from "../sample/conversations";
import { groupsState } from "../sample/groups";
import { caio } from "../sample/people";
import { tripAfterLunch } from "../sample/trip";
import type { Screens } from "../screen";
import { Tapped } from "../tapped";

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
  split: {
    path: `/app/groups/${tripAfterLunch.group.id}/chat`,
    params: { id: tripAfterLunch.group.id },
    shell: "app",
    state: { ...groupsState(tripAfterLunch), ...threadState(tripAfterLunch.group.id) },
    render: () => (
      <Tapped
        buttons={[
          "Adicionar",
          /Dividir conta/,
          { type: "Uber do aeroporto", into: "[data-testid=quick-split-title]" },
          { type: "84,00", into: "input[aria-label='Valor total']" },
        ]}
      >
        <GroupChatPage />
      </Tapped>
    ),
  },
  invite: {
    ...address,
    shell: "app",
    state: groupsState(invitedTo(trucoChat, caio)),
    render: () => <GroupChatPage />,
  },
};
