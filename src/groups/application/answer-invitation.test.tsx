import {
  GROUP,
  ledgerRpc,
  metadata,
  resetLedgerRefreshTest,
  sealedMetadata,
} from "@/test/encrypted-ledger-refresh-test-support";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openGroupProfileWire } from "@/groups/application/group-profile";
import { selectInvitations } from "@/groups/application/group-lists";
import { fenceDroppedGroupReads } from "@/groups/application/read-group";
import { InvitationsCard } from "@/groups/ui/list/invitations-card";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import { rpc } from "@/shared/backend/rpc";
import { startNewSession } from "@/shared/backend/session";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/notifications/application/announce-event", () => ({ notify: vi.fn() }));

const NAME = "Sítio em Cunha";

type Membership = "invited" | "accepted" | "none";

const server: { membership: Membership; refusal: RequestErrorCode; lost: string[] } = {
  membership: "invited",
  refusal: "not_invited",
  lost: [],
};

function loseAnswerOf(name: string): void {
  const index = server.lost.indexOf(name);
  if (index === -1) return;
  server.lost.splice(index, 1);
  throw new RequestError("network");
}

function answerInvite(name: string, next: Membership) {
  if (server.membership !== "invited") throw new RequestError(server.refusal);
  server.membership = next;
  loseAnswerOf(name);
  return { groupId: GROUP, ledgerVersion: 6, eventId: next === "accepted" ? 41 : null };
}

async function serverRpc(name: unknown, args: unknown): Promise<unknown> {
  if (name === "accept_invitation") return answerInvite(name, "accepted");
  if (name === "decline_invitation") return answerInvite(name, "none");
  if (name === "get_group_ledger_metadata") {
    loseAnswerOf(name);
    if (server.membership === "none") throw new RequestError("not_a_member");
    return sealedMetadata(GROUP, { status: server.membership });
  }
  return ledgerRpc(name, args);
}

function holdGroupRead(): { asked: Promise<void>; deliver: () => void } {
  const asked = Promise.withResolvers<void>();
  const delivery = Promise.withResolvers<void>();
  vi.mocked(rpc).mockImplementation(async (name, args) => {
    if (name === "get_group_ledger_metadata") {
      asked.resolve();
      await delivery.promise;
    }
    return serverRpc(name, args);
  });
  return { asked: asked.promise, deliver: delivery.resolve };
}

function Invites() {
  const invitations = useAppStore(selectInvitations);
  const { accept, decline, pendingGroupId, declineDialog } = useInvitationActions();
  return (
    <>
      <InvitationsCard
        invitations={invitations}
        pendingGroupId={pendingGroupId}
        onAccept={({ groupId }) => void accept(groupId)}
        onDecline={({ groupId }) => void decline(groupId)}
      />
      {declineDialog}
    </>
  );
}

const acceptButton = () => screen.findByRole("button", { name: `Aceitar convite para ${NAME}` });

async function expectInviteGone(): Promise<void> {
  await waitFor(() => expect(screen.queryByRole("region", { name: "Convites" })).not.toBeInTheDocument());
}

beforeEach(async () => {
  await resetLedgerRefreshTest();
  Object.assign(server, { membership: "invited", refusal: "not_invited", lost: [] });
  vi.mocked(rpc).mockImplementation(serverRpc);
  vi.mocked(openGroupProfileWire).mockResolvedValue({ v: 1, name: NAME, avatar: { kind: "initials" } });
  const invite = metadata(GROUP, { status: "invited" });
  useAppStore.getState().applyLedgerMetadata([{ ...invite, group: { ...invite.group, name: NAME } }]);
});

describe("answering an invite the server already holds an answer for", () => {
  it.each([
    ["the answer to the first tap is lost", "accept_invitation"],
    ["the group cannot be read after the first tap", "get_group_ledger_metadata"],
  ])("opens the group on the second tap when %s", async (_, lost) => {
    server.lost = [lost];
    const user = userEvent.setup();
    render(<Invites />);

    await user.click(await acceptButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Não deu para falar com o servidor. Tente de novo."));
    await user.click(await acceptButton());

    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Convite aceito"));
    expect(toast.error).toHaveBeenCalledOnce();
    await expectInviteGone();
    expect(useAppStore.getState().groups[GROUP]?.balances.map(({ netCents }) => netCents)).toEqual([500, -500]);
  });

  it("opens the group when the invite was accepted on another device", async () => {
    server.membership = "accepted";
    const user = userEvent.setup();
    render(<Invites />);

    await user.click(await acceptButton());

    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Convite aceito"));
    expect(toast.error).not.toHaveBeenCalled();
    await expectInviteGone();
  });

  it("does not claim success when the account changes before the group is read again", async () => {
    server.membership = "accepted";
    const read = holdGroupRead();
    const user = userEvent.setup();
    render(<Invites />);

    await user.click(await acceptButton());
    await read.asked;
    startNewSession();
    read.deliver();

    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each(["not_invited", "member_excluded", "group_not_found"] as const)(
    "takes a withdrawn invite off the screen when the server answers %s",
    async (refusal) => {
      Object.assign(server, { membership: "none", refusal });
      const user = userEvent.setup();
      render(<Invites />);

      await user.click(await acceptButton());

      await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith("Você não faz parte desse grupo."));
      expect(toast.success).not.toHaveBeenCalled();
      await expectInviteGone();
    },
  );

  it("keeps an invite the server still holds, with its reason for refusing", async () => {
    vi.mocked(rpc).mockImplementation(async (name, args) => {
      if (name === "accept_invitation") throw new RequestError("member_excluded");
      return serverRpc(name, args);
    });
    const user = userEvent.setup();
    render(<Invites />);

    await user.click(await acceptButton());

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledExactlyOnceWith("Não foi possível incluir essa pessoa nessa interação."),
    );
    expect(await acceptButton()).toBeEnabled();
  });

  it.each([
    ["the group goes on without them", "not_invited"],
    ["declining deleted the conversation", "group_not_found"],
  ] as const)("finishes on the second tap when the answer to the first decline is lost and %s", async (_, refusal) => {
    Object.assign(server, { refusal, lost: ["decline_invitation"] });
    const user = userEvent.setup();
    render(<Invites />);

    await user.click(await screen.findByRole("button", { name: `Recusar convite para ${NAME}` }));
    const question = await screen.findByRole("alertdialog", { name: `Recusar o convite pra ${NAME}?` });
    await user.click(within(question).getByRole("button", { name: "Recusar convite" }));
    expect(await within(question).findByRole("alert")).toHaveTextContent(
      "Não deu para falar com o servidor. Tente de novo.",
    );
    await user.click(within(question).getByRole("button", { name: "Recusar convite" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Convite recusado"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await expectInviteGone();
  });

  it("finishes a repeated decline when another read drops the group first", async () => {
    server.membership = "none";
    const read = holdGroupRead();
    const user = userEvent.setup();
    render(<Invites />);

    await user.click(await screen.findByRole("button", { name: `Recusar convite para ${NAME}` }));
    const question = await screen.findByRole("alertdialog");
    await user.click(within(question).getByRole("button", { name: "Recusar convite" }));
    await read.asked;
    act(() => {
      const before = useAppStore.getState();
      before.removeGroup(GROUP);
      fenceDroppedGroupReads([GROUP], before);
    });
    read.deliver();

    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Convite recusado"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });
});
