import ConversationsPage from "@/app/app/conversations/page";
import { conversationList } from "../sample/conversations";
import { groupsState } from "../sample/groups";
import { openOnPhone } from "../sample/phones";
import type { Screens } from "../screen";

const path = "/app/conversations";
const state = groupsState(...conversationList);

export const screens: Screens = {
  filled: { path, shell: "app", state, render: () => <ConversationsPage /> },
  empty: { path, shell: "app", state: groupsState(), render: () => <ConversationsPage /> },
  loading: { path, shell: "opening" },
  install: { path, shell: "app", state, prepare: () => openOnPhone("iphone"), render: () => <ConversationsPage /> },
  archived: { path, search: "view=archived", shell: "app", state, render: () => <ConversationsPage /> },
};
