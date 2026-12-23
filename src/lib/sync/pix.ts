import { fromPgBytea, toPgBytea } from "@/lib/e2ee/bytes";
import { E2eeError } from "@/lib/e2ee/errors";
import type { UnlockedAccount } from "@/lib/e2ee/keystore";
import {
  openGroupPix,
  openOwnPix,
  pixHint,
  sealGroupPix,
  sealOwnPix,
  type PixVaultV1,
} from "@/lib/e2ee/pix-vault";
import { generatePixCopiaECola } from "@/lib/pix";
import { decodeGroupPix, decodeMyPix, decodeOnboardingAck } from "@/lib/ledger/decode";
import { useAppStore, type AppState } from "@/stores/app-store";
import { selectLedgerRead, selectMoneyPending, selectPairEdgeCents } from "@/stores/app-selectors";
import { useKeyStore } from "@/stores/key-store";
import type {
  GroupPixCiphertext,
  GroupSnapshot,
  Me,
  MyPixCiphertext,
  OnboardingAck,
} from "@/types/ledger";
import { getAuthGeneration, rpc, rpcVoid } from "./client";
import { LedgerError } from "./errors";
import { ensureAccountKeys, sessionUserId, supersedeHeldAccount } from "./keys";
import { currentEpochKey, epochKey } from "./keyring";
import { withCurrentEpoch } from "./keyring-rotation";

export type PixVaultOutcome =
  | { kind: "ready"; pix: PixVaultV1; hint: string }
  | { kind: "missing" }
  | { kind: "invalid" }
  | { kind: "locked" };

/** The own key and the exact ciphertext the server holds for it; group posts are bound to that ciphertext. */
export type OwnPixSeal = { pix: PixVaultV1; ct: Uint8Array };
export type OwnPixOutcome =
  | Exclude<PixVaultOutcome, { kind: "ready" }>
  | { kind: "ready"; pix: PixVaultV1; hint: string; ct: Uint8Array };

/**
 * Refusal of a Pix code request: a status plus its own PT-BR message, in the
 * shape the pay and charge surfaces already map to their cards.
 */
export class PixRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "PixRequestError";
    this.status = status;
  }
}

const DENIED = "Acesso negado";
const MAX_PIX_CENTS = 100_000_00;

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException("pix code generation aborted", "AbortError");
}

function requireViewer(): Me {
  const me = useAppStore.getState().me;
  if (me === null) throw new PixRequestError(401, "Não autenticado");
  return me;
}

function requireAmountCents(amountCents: number, refusal: string): void {
  if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > MAX_PIX_CENTS) {
    throw new PixRequestError(400, refusal);
  }
}

/**
 * The group a code may be generated in: the viewer is an accepted member and
 * this device finished the encrypted read. A locked fold is reported as
 * group_locked, never as a payable-looking guess.
 */
function requireReadyGroup(state: AppState, groupId: string, viewerId: string): GroupSnapshot {
  const snapshot = state.groups[groupId];
  if (
    snapshot === undefined ||
    !snapshot.members.some((member) => member.userId === viewerId && member.status === "accepted")
  ) {
    throw new PixRequestError(403, DENIED);
  }
  const read = selectLedgerRead(state, groupId);
  if (read.kind === "locked") throw new LedgerError("group_locked");
  if (read.kind !== "ready" || selectMoneyPending(state, groupId)) throw new LedgerError("network");
  return snapshot;
}

function vaultKey(outcome: PixVaultOutcome, own: boolean): PixVaultV1 {
  if (outcome.kind === "ready") return outcome.pix;
  if (outcome.kind === "missing") {
    throw new PixRequestError(
      404,
      own ? "Voce nao tem chave Pix configurada" : "Destinatário sem chave Pix configurada",
    );
  }
  if (outcome.kind === "locked") throw new LedgerError(own ? "account_locked" : "group_locked");
  throw new PixRequestError(
    500,
    own ? "Erro ao processar sua chave Pix" : "Erro ao processar chave Pix do destinatário",
  );
}

async function awaitVault(outcome: Promise<PixVaultOutcome>): Promise<PixVaultOutcome> {
  try {
    return await outcome;
  } catch (error) {
    if (error instanceof LedgerError && error.code === "pix_rate_limited") {
      throw new PixRequestError(429, "Muitas requisições. Tente novamente em alguns segundos.");
    }
    throw error;
  }
}

/** Pix "copia e cola" for charging through the caller's own key. */
export async function generateSelfPixCode(input: {
  amountCents: number;
  signal?: AbortSignal;
}): Promise<string> {
  const me = requireViewer();
  requireAmountCents(input.amountCents, "Valor invalido");
  assertNotAborted(input.signal);
  const auth = getAuthGeneration();
  const pix = vaultKey(await awaitVault(readMyPix()), true);
  const code = generatePixCopiaECola({
    pixKey: pix.key,
    merchantName: me.name,
    merchantCity: "SAO PAULO",
    amountCents: input.amountCents,
  });
  assertNotAborted(input.signal);
  if (getAuthGeneration() !== auth) throw new PixRequestError(401, "Não autenticado");
  return code;
}

type PixPayee = { groupId: string; recipientUserId: string };

/** Builds the code for one amount. It throws the same refusals as opening the key did. */
export type PixCodeFor = (amountCents: number) => string;

/**
 * The pay gate on this state. A collect needs only the group gate; a payment also needs the payee
 * accepted and the amount inside the exact minimized edge. Returns the name the code carries.
 */
function requirePixGate(state: AppState, input: PixPayee, amountCents: number, me: Me): string {
  const snapshot = requireReadyGroup(state, input.groupId, me.id);
  if (input.recipientUserId === me.id) return me.name;
  const payee = snapshot.members.find(
    (member) => member.userId === input.recipientUserId && member.status === "accepted",
  );
  if (payee === undefined) throw new PixRequestError(403, DENIED);
  // Only the exact minimized edge of this group's ready projection pays;
  // sums across groups never fabricate a payable pair.
  if (amountCents > selectPairEdgeCents(state, input.groupId, me.id, input.recipientUserId)) {
    throw new PixRequestError(403, DENIED);
  }
  return payee.user.name;
}

/**
 * Reads the key a Pix goes to once and returns the maker of its "copia e cola", so changing the
 * amount costs no round trip. The maker judges the session and the ledger again for every code.
 */
export async function openPixCode(input: PixPayee & { signal?: AbortSignal }): Promise<PixCodeFor> {
  const me = requireViewer();
  if (!input.groupId || !input.recipientUserId) throw new PixRequestError(400, "Dados inválidos");
  assertNotAborted(input.signal);
  // One cent is the least anyone can pay, so a pair without a debt never reaches the vault.
  requirePixGate(useAppStore.getState(), input, 1, me);
  const own = input.recipientUserId === me.id;
  const auth = getAuthGeneration();
  const outcome = await awaitVault(
    own ? readMyPix() : readGroupPix(input.groupId, input.recipientUserId),
  );
  assertNotAborted(input.signal);
  if (getAuthGeneration() !== auth) throw new PixRequestError(401, "Não autenticado");
  const pix = vaultKey(outcome, own);
  return (amountCents) => {
    if (getAuthGeneration() !== auth) throw new PixRequestError(401, "Não autenticado");
    requireAmountCents(amountCents, "Dados inválidos");
    return generatePixCopiaECola({
      pixKey: pix.key,
      merchantName: requirePixGate(useAppStore.getState(), input, amountCents, me),
      merchantCity: "SAO PAULO",
      amountCents,
    });
  };
}

function requireAccount(): UnlockedAccount {
  const account = useKeyStore.getState().account;
  if (account === null) throw new LedgerError("account_locked");
  return account;
}

/**
 * Seals and stores the key. A changed key drops every sharing row server-side,
 * so callers re-share the returned seal, the exact ciphertext group posts bind to.
 * A generation the server has superseded marks the held account superseded.
 */
export async function saveMyPix(pix: PixVaultV1): Promise<OwnPixSeal> {
  const account = requireAccount();
  const auth = getAuthGeneration();
  const ct = await sealOwnPix(account, pix);
  try {
    await rpcVoid("put_my_pix", { p_ct: toPgBytea(ct), p_account_generation: account.generation });
  } catch (error) {
    if (error instanceof LedgerError && error.code === "stale_account_key") await supersedeHeldAccount(account, auth);
    throw error;
  }
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  return { pix, ct };
}

export async function publishGroupPix(groupId: string, own: OwnPixSeal): Promise<number> {
  const { userId } = requireAccount();
  return withCurrentEpoch(groupId, async () => {
    const { epoch, key } = await currentEpochKey(groupId);
    const ct = await sealGroupPix({ groupId, userId, epoch, key, pix: own.pix });
    await rpcVoid("put_group_pix", {
      p_group_id: groupId,
      p_epoch: epoch,
      p_ct: toPgBytea(ct),
      p_own_ct: toPgBytea(own.ct),
    });
    return epoch;
  });
}

export async function readMyPix(): Promise<OwnPixOutcome> {
  const account = useKeyStore.getState().account;
  if (account === null) return { kind: "locked" };
  const row: MyPixCiphertext = await rpc("get_my_pix", {}, decodeMyPix);
  if (row.ct === null) return { kind: "missing" };
  const ct = fromPgBytea(row.ct);
  const outcome = await openOutcome(openOwnPix(account, ct));
  return outcome.kind === "ready" ? { ...outcome, ct } : outcome;
}

export async function readGroupPix(groupId: string, userId: string): Promise<PixVaultOutcome> {
  const row: GroupPixCiphertext | null = await rpc(
    "get_group_pix",
    { p_group_id: groupId, p_user_id: userId },
    decodeGroupPix,
  );
  if (row === null) return { kind: "missing" };
  const key = await epochKey(groupId, row.epoch);
  if (key === null) return { kind: "locked" };
  return openOutcome(openGroupPix({ groupId, userId, epoch: row.epoch, key, ct: fromPgBytea(row.ct) }));
}

function openOutcome(promise: Promise<PixVaultV1>): Promise<PixVaultOutcome> {
  return promise.then(
    (pix) => ({ kind: "ready", pix, hint: pixHint(pix) }),
    (error: unknown) => {
      if (error instanceof E2eeError) return { kind: "invalid" };
      throw error;
    },
  );
}

export async function completeOnboarding(input: {
  expectedUserId: string;
  handle: string;
  name: string;
  pix: PixVaultV1 | null;
}): Promise<OnboardingAck> {
  const handle = input.handle.trim().toLowerCase();
  const name = input.name.trim();
  if (!/^[a-z0-9_]{3,30}$/.test(handle)) throw new LedgerError("invalid_handle");
  if (name.length < 1 || name.length > 80) throw new LedgerError("invalid_name");
  const auth = getAuthGeneration();
  if ((await sessionUserId()) !== input.expectedUserId || getAuthGeneration() !== auth) {
    throw new LedgerError("unauthenticated");
  }
  let ct: string | null = null;
  if (input.pix !== null) {
    await ensureAccountKeys(input.expectedUserId);
    if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
    const account = useKeyStore.getState().account;
    if (account?.userId !== input.expectedUserId) throw new LedgerError("account_locked");
    ct = toPgBytea(await sealOwnPix(account, input.pix));
  }
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  const ack = await rpc(
    "complete_onboarding",
    { p_handle: handle, p_name: name, p_pix_ct: ct },
    decodeOnboardingAck,
  );
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  return ack;
}
