import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import {
  openGroupPix,
  openOwnPix,
  pixHint,
  sealGroupPix,
  sealOwnPix,
} from "@/settlements/infrastructure/pix-key-format";
import { type PixVaultV1 } from "../domain/pix-key";
import { generatePixCopiaECola, merchantNameOf } from "@/settlements/domain/pix-code";
import { decodeGroupPix, decodeMyPix, decodeMyPixCopies } from "@/settlements/infrastructure/pix-key-wire";
import { useAppStore, type AppState } from "@/store/app-store";
import { selectPairEdgeCents } from "@/settlements/application/amount-owed";
import { selectOutstandingCents } from "@/groups/domain/debts";
import { selectLedgerRead, selectMoneyPending } from "@/groups/application/money-read";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupPixCiphertext, MyPixCiphertext } from "@/settlements/domain/pix-key";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { supersedeHeldAccount } from "@/keys/application/unlock-account";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { epochKey } from "@/keys/application/epoch-keys";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import { currentSession } from "@/shared/backend/session";
import { isAcceptedMember, acceptedMember } from "@/groups/domain/membership";

export type PixVaultOutcome =
  | { kind: "ready"; pix: PixVaultV1; hint: string }
  | { kind: "missing" }
  | { kind: "invalid" }
  | { kind: "locked" };

/** The own key and the exact ciphertext the server holds for it; group posts are bound to that ciphertext. */
export type OwnPixSeal = { pix: PixVaultV1; ct: Uint8Array };
export type OwnPixOutcome =
  | { kind: "missing" }
  | { kind: "locked" }
  | { kind: "invalid"; ct: Uint8Array }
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
    !isAcceptedMember(snapshot.members, viewerId)
  ) {
    throw new PixRequestError(403, DENIED);
  }
  const read = selectLedgerRead(state, groupId);
  if (read.kind === "locked") throw new RequestError("group_locked");
  if (read.kind !== "ready" || selectMoneyPending(state, groupId)) throw new RequestError("network");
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
  if (outcome.kind === "locked") throw new RequestError(own ? "account_locked" : "group_locked");
  throw new PixRequestError(
    500,
    own ? "Erro ao processar sua chave Pix" : "Erro ao processar chave Pix do destinatário",
  );
}

async function awaitVault(outcome: Promise<PixVaultOutcome>): Promise<PixVaultOutcome> {
  try {
    return await outcome;
  } catch (error) {
    if (error instanceof RequestError && error.code === "pix_rate_limited") {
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
  const session = currentSession();
  const pix = vaultKey(await awaitVault(loadMyPix()), true);
  const code = generatePixCopiaECola({
    pixKey: pix.key,
    merchantName: merchantNameOf(me),
    merchantCity: "SAO PAULO",
    amountCents: input.amountCents,
  });
  assertNotAborted(input.signal);
  if (!session.isCurrent()) throw new PixRequestError(401, "Não autenticado");
  return code;
}

/** `forBill`: the payment belongs to a bill, which is offered against the two net balances instead of the simplified edge. */
type PixPayee = { groupId: string; recipientUserId: string; forBill?: boolean };

/** Builds the code for one amount. It throws the same refusals as opening the key did. */
export type PixCodeFor = (amountCents: number) => string;

/**
 * The pay gate on this state. A collect needs only the group gate; a payment also needs the payee
 * accepted and the amount inside the exact minimized edge, or for a bill inside what the two net
 * balances leave open. Returns the name the code carries.
 */
function requirePixGate(state: AppState, input: PixPayee, amountCents: number, me: Me): string {
  const snapshot = requireReadyGroup(state, input.groupId, me.id);
  if (input.recipientUserId === me.id) return merchantNameOf(me);
  const payee = acceptedMember(snapshot.members, input.recipientUserId);
  if (payee === undefined) throw new PixRequestError(403, DENIED);
  // Outside a bill only the exact minimized edge of this group's ready projection pays;
  // sums across groups never fabricate a payable pair.
  const limitOf = input.forBill === true ? selectOutstandingCents : selectPairEdgeCents;
  if (amountCents > limitOf(state, input.groupId, me.id, input.recipientUserId)) {
    throw new PixRequestError(403, DENIED);
  }
  return merchantNameOf(payee.user);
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
  const session = currentSession();
  const outcome = await awaitVault(
    own ? loadMyPix() : loadGroupPix(input.groupId, input.recipientUserId),
  );
  assertNotAborted(input.signal);
  if (!session.isCurrent()) throw new PixRequestError(401, "Não autenticado");
  const pix = vaultKey(outcome, own);
  return (amountCents) => {
    if (!session.isCurrent()) throw new PixRequestError(401, "Não autenticado");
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
  if (account === null) throw new RequestError("account_locked");
  return account;
}

/**
 * Seals and stores the key over the exact copy named, or null when there is none; `pix_changed` means the server holds
 * another one by now. A changed key drops every sharing row server-side, so callers re-share the returned seal, the
 * exact ciphertext group posts bind to. A generation the server has superseded marks the held account superseded.
 */
export async function saveMyPix(pix: PixVaultV1, replacedCt: Uint8Array | null): Promise<OwnPixSeal> {
  const account = requireAccount();
  const session = currentSession();
  const ct = await sealOwnPix(account, pix);
  session.assertCurrent();
  try {
    await rpcVoid("put_my_pix", {
      p_ct: toPgBytea(ct),
      p_account_generation: account.generation,
      p_owner_id: account.userId,
      p_expected_ct: replacedCt === null ? null : toPgBytea(replacedCt),
    });
  } catch (error) {
    if (error instanceof RequestError && error.code === "stale_account_key") await supersedeHeldAccount(account, session);
    throw error;
  }
  session.assertCurrent();
  return { pix, ct };
}

/**
 * Leaves the group with a copy of the key under its current epoch, and returns that epoch. `held` is the copy the group
 * already has: nothing is sent when it opens to this same key.
 */
export async function publishGroupPix(groupId: string, own: OwnPixSeal, held?: GroupPixCiphertext): Promise<number> {
  const { userId } = requireAccount();
  return withCurrentEpoch(groupId, async () => {
    const { epoch, key } = await currentEpochKey(groupId);
    if (held?.epoch === epoch) {
      const kept = await openOutcome(openGroupPix({ groupId, userId, epoch, key, ct: fromPgBytea(held.ct) }));
      if (kept.kind === "ready" && kept.pix.type === own.pix.type && kept.pix.key === own.pix.key) return epoch;
    }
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

export async function loadMyPix(): Promise<OwnPixOutcome> {
  const account = useKeyStore.getState().account;
  if (account === null) return { kind: "locked" };
  const row: MyPixCiphertext = await rpc("get_my_pix", {}, decodeMyPix);
  if (row.ct === null) return { kind: "missing" };
  const ct = fromPgBytea(row.ct);
  return { ...(await openOutcome(openOwnPix(account, ct))), ct };
}

/** The copies of the own key that its groups can use now, by group. */
export async function loadMyPixCopies(): Promise<ReadonlyMap<string, GroupPixCiphertext>> {
  const copies = await rpc("get_my_pix_copies", {}, decodeMyPixCopies);
  return new Map(copies.map(({ groupId, epoch, ct }) => [groupId, { epoch, ct }]));
}

export async function loadGroupPix(groupId: string, userId: string): Promise<PixVaultOutcome> {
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

function openOutcome(
  promise: Promise<PixVaultV1>,
): Promise<Extract<PixVaultOutcome, { kind: "ready" | "invalid" }>> {
  return promise.then(
    (pix) => ({ kind: "ready", pix, hint: pixHint(pix) }),
    (error: unknown) => {
      if (error instanceof CryptoError) return { kind: "invalid" };
      throw error;
    },
  );
}

