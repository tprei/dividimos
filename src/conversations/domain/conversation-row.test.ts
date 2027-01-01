import { describe, expect, it } from "vitest";
import { conversationRow, matchesFilter, matchesQuery } from "./conversation-row";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Person } from "@/people/domain/person";
import { person, membership, snapshot as sharedSnapshot, balance } from "@/test/store-fixtures";
import { lastMessage } from "@/test/conversation-fixtures";

const me: Person = person({ id: "user-me", handle: "alice", name: "Alice Souza", avatarUrl: null });

const carol: Person = person({ id: "user-carol", handle: "carol", name: "Carol Souza", avatarUrl: null });

const dan: Person = person({ id: "user-dan", handle: "dan", name: "Dan Lima", avatarUrl: null });

const botUser: Person = person(
  person({ id: "user-bot", handle: "dividimos-bot", name: "Dividimos Bot", avatarUrl: null, isBot: true }),
);

function member(groupId: string, user: Person) {
  return membership(groupId, user);
}

function makeSnapshot(kind: "dm" | "group", overrides: Partial<GroupSnapshot> = {}): GroupSnapshot {
  const groupId = kind === "dm" ? "dm-1" : "group-1";
  return sharedSnapshot(groupId, {
    group: {
      kind,
      name: kind === "dm" ? carol.name : "Churrasco",
      creatorId: me.id,
      dmUserA: kind === "dm" ? me.id : null,
      dmUserB: kind === "dm" ? carol.id : null,
    },
    dmCounterparty: kind === "dm" ? carol : null,
    members:
      kind === "dm"
        ? [member(groupId, me), member(groupId, carol)]
        : [member(groupId, me), member(groupId, carol), member(groupId, dan)],
    lastActivityAt: "2026-01-01T00:00:00Z",
    ...overrides,
  });
}

describe("conversationRow", () => {
  it("keeps the group identity independent from the last speaker", () => {
    const snapshot = makeSnapshot("group", {
      lastMessage: lastMessage(carol, "Comprei o carvão", "2026-01-01T10:00:00Z"),
    });

    const row = conversationRow(snapshot, me.id, true);

    expect(row).toMatchObject({
      kind: "group",
      title: "Churrasco",
      avatarName: "Churrasco",
      avatarUrl: null,
      speaker: carol,
      href: "/app/groups/group-1/chat",
    });
  });

  it("marks an own DM message without changing another sender's preview", () => {
    const ownSnapshot = makeSnapshot("dm", {
      lastMessage: lastMessage(me, "Eu pago hoje", "2026-01-01T10:00:00Z"),
    });
    const otherSnapshot = makeSnapshot("dm", {
      lastMessage: lastMessage(carol, "Pode deixar", "2026-01-01T10:00:00Z"),
    });

    expect(conversationRow(ownSnapshot, me.id, true)).toMatchObject({
      preview: "Eu pago hoje",
      previewIsMine: true,
      speaker: me,
    });
    expect(conversationRow(otherSnapshot, me.id, true)).toMatchObject({
      preview: "Pode deixar",
      previewIsMine: false,
      speaker: carol,
    });
  });

  it("derives the net balance from group balances", () => {
    const snapshot = makeSnapshot("dm", {
      balances: [balance(me.id, -1800), balance(carol.id, 1800)],
    });

    expect(conversationRow(snapshot, me.id, true)?.netCents).toBe(-1800);
  });

  it("leaves the net balance unknown while the group's money is not ready", () => {
    const snapshot = makeSnapshot("dm", {
      balances: [balance(me.id, -1800), balance(carol.id, 1800)],
    });

    expect(conversationRow(snapshot, me.id, false)?.netCents).toBeNull();
  });

  it("includes a group without a last message", () => {
    const row = conversationRow(makeSnapshot("group"), me.id, true);

    expect(row).toMatchObject({ preview: "Sem mensagens", lastMessageAt: null });
  });

  it("excludes groups where the viewer is still invited", () => {
    const invitedMember = { ...member("group-1", me), status: "invited" as const };
    const snapshot = makeSnapshot("group", {
      members: [invitedMember, member("group-1", carol), member("group-1", dan)],
      lastMessage: lastMessage(carol, "Bem-vindo", "2026-01-01T10:00:00Z"),
    });

    expect(conversationRow(snapshot, me.id, true)).toBeNull();
  });

  it("sets avatarIsBot from the DM counterparty or false for groups", () => {
    const groupSnapshot = makeSnapshot("group");
    const dmSnapshot = makeSnapshot("dm");
    const botDmSnapshot = makeSnapshot("dm", {
      members: [member("dm-1", me), member("dm-1", botUser)],
    });

    expect(conversationRow(groupSnapshot, me.id, true)?.avatarIsBot).toBe(false);
    expect(conversationRow(dmSnapshot, me.id, true)?.avatarIsBot).toBe(false);
    expect(conversationRow(botDmSnapshot, me.id, true)?.avatarIsBot).toBe(true);
  });

  it("shows an erased last message as Mensagem apagada without leaking text", () => {
    const groupSnapshot = makeSnapshot("group", {
      lastMessage: {
        content: null,
        erased: true,
        senderId: carol.id,
        createdAt: "2026-01-01T10:00:00Z",
        sender: carol,
      },
    });
    const dmSnapshot = makeSnapshot("dm", {
      lastMessage: {
        content: null,
        erased: true,
        senderId: me.id,
        createdAt: "2026-01-01T10:00:00Z",
        sender: me,
      },
    });

    expect(conversationRow(groupSnapshot, me.id, true)).toMatchObject({
      preview: "Mensagem apagada",
      speaker: carol,
    });
    expect(conversationRow(dmSnapshot, me.id, true)).toMatchObject({
      preview: "Mensagem apagada",
      previewIsMine: true,
    });
  });

  it("labels a locked or invalid last message without dropping its speaker, time or unread count", () => {
    const locked = makeSnapshot("group", {
      unreadCount: 2,
      lastMessage: {
        content: null,
        erased: false,
        status: "locked",
        senderId: carol.id,
        createdAt: "2026-01-01T10:00:00Z",
        sender: carol,
      },
    });
    const invalid = makeSnapshot("dm", {
      unreadCount: 1,
      lastMessage: {
        content: null,
        erased: false,
        status: "invalid",
        senderId: carol.id,
        createdAt: "2026-01-01T11:00:00Z",
        sender: carol,
      },
    });

    expect(conversationRow(locked, me.id, true)).toMatchObject({
      preview: "Mensagem protegida neste aparelho",
      speaker: carol,
      lastMessageAt: "2026-01-01T10:00:00Z",
      unreadCount: 2,
    });
    expect(conversationRow(invalid, me.id, true)).toMatchObject({
      preview: "Não foi possível verificar esta mensagem",
      previewIsMine: false,
      lastMessageAt: "2026-01-01T11:00:00Z",
      unreadCount: 1,
    });
  });

  it("keeps a DM visible through the profile projection when the counterpart membership is gone", () => {
    const scrubbed: Person = { ...carol, name: "Conta excluída" };
    const snapshot = makeSnapshot("dm", {
      members: [member("dm-1", me)],
      dmCounterparty: scrubbed,
      lastMessage: {
        content: null,
        erased: true,
        senderId: carol.id,
        createdAt: "2026-01-01T10:00:00Z",
        sender: scrubbed,
      },
    });

    expect(conversationRow(snapshot, me.id, true)).toMatchObject({
      kind: "dm",
      title: "Conta excluída",
      href: "/app/conversations/user-carol",
      statusLine: null,
      preview: "Mensagem apagada",
    });
  });

  it("links a closed DM copy through its group id and keeps the active pair bare", () => {
    const closed = makeSnapshot("dm", { dmState: "declined" });
    const active = makeSnapshot("dm");

    expect(conversationRow(closed, me.id, true)).toMatchObject({
      kind: "dm",
      href: `/app/conversations/${carol.id}?groupId=dm-1`,
    });
    expect(conversationRow(active, me.id, true)).toMatchObject({
      kind: "dm",
      href: `/app/conversations/${carol.id}`,
    });
  });

  it("reports whether the viewer has accepted each kind of conversation", () => {
    const invited = makeSnapshot("dm", {
      members: [membership("dm-1", me, { status: "invited", invitedBy: carol.id }), member("dm-1", carol)],
    });

    expect(conversationRow(makeSnapshot("dm"), me.id, true)).toMatchObject({
      viewerAccepted: true,
    });
    expect(conversationRow(makeSnapshot("group"), me.id, true)).toMatchObject({
      viewerAccepted: true,
    });
    expect(conversationRow(invited, me.id, true)).toMatchObject({ viewerAccepted: false });
  });
});

describe("conversation filters", () => {
  const row = conversationRow(
    makeSnapshot("dm", {
      balances: [balance(me.id, -1000), balance(carol.id, 1000)],
    }),
    me.id,
    true,
  )!;

  it("matches all balance filters by net sign", () => {
    expect(matchesFilter("all", row.netCents)).toBe(true);
    expect(matchesFilter("owes", row.netCents)).toBe(true);
    expect(matchesFilter("owed", row.netCents)).toBe(false);
    expect(matchesFilter("none", row.netCents)).toBe(false);
    expect(matchesFilter("none", 0)).toBe(true);
  });

  it("keeps a row with unknown money only under the all filter", () => {
    expect(matchesFilter("all", null)).toBe(true);
    expect(matchesFilter("owes", null)).toBe(false);
    expect(matchesFilter("owed", null)).toBe(false);
    expect(matchesFilter("none", null)).toBe(false);
  });

  it("composes query and filter predicates", () => {
    expect(matchesQuery(" car ", row)).toBe(true);
    expect(matchesQuery("dan", row)).toBe(false);
    expect(matchesFilter("owes", row.netCents) && matchesQuery("car", row)).toBe(true);
    expect(matchesFilter("owed", row.netCents) && matchesQuery("car", row)).toBe(false);
  });
});
