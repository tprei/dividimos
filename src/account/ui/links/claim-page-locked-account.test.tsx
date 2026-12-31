import { authState, EMPTY_GROUP_STATE, resetKeysTest, respondWith } from "@/test/keys-test-support";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ClaimPageClient } from "@/account/ui/links/claim-page-client";
import { sealGuestClaimPreview } from "@/groups/infrastructure/claim-preview-format";
import { useKeyStore } from "@/keys/application/keys-store";
import { loadEpochKeyBytes } from "@/keys/infrastructure/epoch-key-storage";
import { sealInviteKeyring } from "@/keys/infrastructure/invite-keyring";
import { loadAccount, saveAccountBundle } from "@/keys/infrastructure/key-storage";
import { accountBundleBytes } from "@/keys/infrastructure/labels";
import { toBase64Url, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import {
  G1,
  type Generated,
  keyRow,
  makeKeys,
  ME,
  OTHER,
  signedProofRow,
  VENDOR_SEED,
} from "@/test/keys-test-fixtures";

const mocks = vi.hoisted(() => ({ replace: vi.fn(), session: vi.fn<() => Promise<string | null>>() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace, push: vi.fn() }) }));
vi.mock("@/account/application/sign-in-listener", () => ({
  currentSessionUserId: mocks.session,
  attachAuthListener: () => () => {},
}));
vi.mock("@/groups/application/read-group", () => ({ readGroup: vi.fn(async () => undefined) }));
vi.mock("@/notifications/application/announce-event", () => ({ notify: vi.fn() }));

const GUEST = "77777777-7777-4777-8777-777777777777";
const BILL = "88888888-8888-4888-8888-888888888888";
const TOKEN = `gst1_${"D".repeat(43)}`;
const EPOCH_KEY = utf8("0123456789abcdef0123456789abcdef");

let redeemed = 0;
let mine: Generated;
let linkKey: string;

beforeEach(async () => {
  await resetKeysTest();
  sessionStorage.clear();
  authState.sessionUserId = ME;
  mocks.session.mockResolvedValue(ME);
  redeemed = 0;
  mine = await makeKeys();
  const host = await makeKeys();
  const keyring = await sealInviteKeyring(G1, [{ epoch: 1, key: EPOCH_KEY }]);
  linkKey = toBase64Url(keyring.linkKey);
  const sealedPreview = await sealGuestClaimPreview({
    linkKey: keyring.linkKey,
    scope: { groupId: G1, guestId: GUEST, versionNo: 1 },
    preview: {
      v: 3,
      displayName: "Davi",
      expenseTitle: "Açaí",
      shareCents: 3057,
      groupName: "Praia",
      owedCents: 3057,
      countedAtSeq: 3,
    },
  });
  const proof = await signedProofRow(host, { groupId: G1, epoch: 1, creatorId: OTHER, raw: EPOCH_KEY });
  respondWith({
    get_account_keys: () => [
      keyRow({ userId: ME, generation: 1, keys: mine }),
      keyRow({ userId: OTHER, generation: 1, keys: host }),
    ],
    get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [proof] }),
    get_my_keyring_state: () => ({
      groups: redeemed > 0 ? [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }] : [],
      wraps: [],
      pending: [],
      epochs: redeemed > 0 ? [proof] : [],
    }),
    resolve_ledger_guest_claim: () => ({
      status: "ready",
      guestId: GUEST,
      versionNo: 1,
      groupId: G1,
      currentEpoch: 1,
      sealedKeyring: toPgBytea(keyring.sealed),
      sealedPreview: toPgBytea(sealedPreview),
      billCount: 1,
      changedAtSeq: 3,
    }),
    redeem_ledger_guest_claim: () => {
      redeemed += 1;
      return { groupId: G1, expenseId: BILL, ledgerVersion: 4, eventId: 9 };
    },
  });
});

async function openAccountHere(): Promise<void> {
  await saveAccountBundle({
    userId: ME,
    generation: 1,
    bundle: accountBundleBytes(ME, 1, mine.identity.privatePkcs8, mine.encryption.privatePkcs8, VENDOR_SEED),
  });
  useKeyStore.getState().setAccount(await loadAccount(ME));
  useKeyStore.getState().setStatus("ready");
}

it("unlocks this phone before recording the claim of someone whose account opens on another one", async () => {
  history.replaceState(null, "", `/claim#${TOKEN}~${linkKey}`);
  const user = userEvent.setup();
  const locked = render(<ClaimPageClient />);
  expect(await screen.findByRole("definition")).toHaveTextContent(/^R\$\s30,57$/);
  await user.click(screen.getByRole("button", { name: "Confirmar minha parte" }));

  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/auth/unlock?next=%2Fclaim%3Fhandoff%3D1"));
  expect(redeemed).toBe(0);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Confirmando…" })).toBeDisabled();
  locked.unmount();

  await openAccountHere();
  history.replaceState(null, "", "/claim?handoff=1");
  render(<ClaimPageClient />);
  await user.click(await screen.findByRole("button", { name: "Confirmar minha parte" }));

  await waitFor(() => expect(mocks.replace).toHaveBeenLastCalledWith(`/app/bill/${BILL}`));
  expect(redeemed).toBe(1);
  expect(await loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).toEqual(EPOCH_KEY);
});
