import { screenEntries, type PageScreens, type ScreenEntry } from "./screen";

const OPENING = "Opening the app";
const NOTHING_TO_LOAD = "The page is plain text and loads nothing.";
const NEVER_EMPTY = "The page always says the same thing.";

export const PAGES: readonly PageScreens[] = [
  {
    kind: "sample",
    slug: "home",
    title: "Home",
    page: "src/app/app/page.tsx",
    states: { filled: "Owes in two groups and is owed in one", empty: "No groups yet", loading: OPENING },
    more: { "old-browser": "A browser too old for the app", "deletion-pending": "Account deleted, access still open" },
    load: () => import("./pages/home"),
  },
  {
    kind: "sample",
    slug: "group",
    title: "Group",
    page: "src/app/app/groups/[id]/page.tsx",
    states: { filled: "One bill and an open room", empty: "No bills yet", loading: OPENING },
    load: () => import("./pages/group"),
  },
  {
    kind: "sample",
    slug: "new-bill",
    title: "New bill",
    page: "src/app/app/bill/new/page.tsx",
    states: { filled: "Checking the split", empty: "Nothing answered yet", loading: OPENING },
    more: { receipt: "Receipt read from a photo", "with-whom": "Choosing who splits it" },
    load: () => import("./pages/new-bill"),
  },
  {
    kind: "sample",
    slug: "room",
    title: "Room",
    page: "src/app/room/[roomId]/page.tsx",
    states: { filled: "People picking items", empty: "Nobody picked anything yet", loading: "Opening the room" },
    more: { invite: "Inviting people right after opening it", review: "Reviewing the split before recording it" },
    load: () => import("./pages/room"),
  },
  {
    kind: "server",
    slug: "landing",
    title: "Landing",
    page: "src/app/page.tsx",
    states: { filled: "The public home page", empty: { none: NEVER_EMPTY }, loading: { none: NOTHING_TO_LOAD } },
    path: "/",
  },
  {
    kind: "server",
    slug: "terms",
    title: "Terms",
    page: "src/app/terms/page.tsx",
    states: { filled: "Terms of use", empty: { none: NEVER_EMPTY }, loading: { none: NOTHING_TO_LOAD } },
    path: "/terms",
  },
  {
    kind: "server",
    slug: "privacy",
    title: "Privacy",
    page: "src/app/privacy/page.tsx",
    states: { filled: "Privacy policy", empty: { none: NEVER_EMPTY }, loading: { none: NOTHING_TO_LOAD } },
    path: "/privacy",
  },
  {
    kind: "server",
    slug: "support",
    title: "Support",
    page: "src/app/suporte/page.tsx",
    states: { filled: "Ways to get help", empty: { none: NEVER_EMPTY }, loading: { none: NOTHING_TO_LOAD } },
    path: "/suporte",
  },
  {
    kind: "server",
    slug: "delete-account",
    title: "Delete account",
    page: "src/app/excluir-conta/page.tsx",
    states: { filled: "How to delete the account", empty: { none: NEVER_EMPTY }, loading: { none: NOTHING_TO_LOAD } },
    more: { deleted: "Right after deleting it" },
    path: "/excluir-conta",
  },
  {
    kind: "server",
    slug: "maintenance",
    title: "Maintenance",
    page: "src/app/manutencao/page.tsx",
    states: { filled: "Closed for maintenance", empty: { none: NEVER_EMPTY }, loading: { none: NOTHING_TO_LOAD } },
    more: { outdated: "The app needs an update" },
    path: "/manutencao",
  },
];

const entries = new Map(PAGES.flatMap(screenEntries).map((entry) => [entry.ref, entry]));

export function findScreen(ref: string): ScreenEntry | null {
  return entries.get(ref) ?? null;
}
