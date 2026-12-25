import { ConversationDetailPage } from "@/shell/ui/conversation-page/conversation-detail-page";
import { caioDm, caioThread, ninaInvite, threadState, withoutBills } from "../sample/conversations";
import { groupsState } from "../sample/groups";
import { caio, nina } from "../sample/people";
import type { Screens } from "../screen";

const withCaio = { path: `/app/conversations/${caio.id}`, params: { counterpartyId: caio.id } };
const withNina = { path: `/app/conversations/${nina.id}`, params: { counterpartyId: nina.id } };

export const screens: Screens = {
  filled: {
    ...withCaio,
    shell: "app",
    state: { ...groupsState(caioDm), ...threadState(caioDm.group.id, caioThread) },
    render: () => <ConversationDetailPage />,
  },
  empty: {
    ...withCaio,
    shell: "app",
    state: { ...groupsState(withoutBills(caioDm)), ...threadState(caioDm.group.id) },
    render: () => <ConversationDetailPage />,
  },
  loading: { ...withCaio, shell: "opening" },
  invite: { ...withNina, shell: "app", state: groupsState(ninaInvite), render: () => <ConversationDetailPage /> },
};
