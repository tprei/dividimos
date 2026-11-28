import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SignJWT } from "jose";
import { generateSymmetricKeyBytes, importAeadKey } from "../src/lib/e2ee/aead";
import { fromPgBytea, toBase64Url, toPgBytea, utf8 } from "../src/lib/e2ee/bytes";
import { generateEncryptionKeyPair, hpkeSeal } from "../src/lib/e2ee/hpke";
import { generateIdentityKeyPair } from "../src/lib/e2ee/identity";
import { sealInviteKeyring } from "../src/lib/e2ee/invite-keyring";
import { accountBundleBytes, KEYRING_WRAP_INFO, keyringWrapAad } from "../src/lib/e2ee/labels";
import { pixHint, type PixVaultV1 } from "../src/lib/e2ee/pix-vault";
import { openRoomBill } from "../src/lib/e2ee/room-bill";
import type { ValidationResult } from "../src/lib/expense-money";
import { allocateEvenly } from "../src/lib/expense-money";
import {
  decodeChatMessage,
  decodeExpenseDetail,
  decodeMutationAck,
} from "../src/lib/ledger/decode";
import { pgBytea } from "../src/lib/ledger/decode-expense";
import { decodeGroupOverviewV2 } from "../src/lib/ledger/decode-group-overview";
import { decodeSettlementDetail } from "../src/lib/ledger/decode-settlement-detail";
import { transfersFromBalances } from "../src/lib/ledger/transfers";
import type { ExpenseAppendAck, SettlementAppendAck } from "../src/lib/sync/ledger-append-args";
import type { AppendExpenseEditInput, AppendSettlementInput, AppendSettlementVoidInput } from "../src/lib/sync/ledger-write";
import type { ActorProjection, RoomVersionInput } from "../src/test/e2ee-actor";
import { actorRpcValue, actorRpcVoid } from "../src/test/e2ee-actor-rpc";
import type { Database } from "../src/types/database";
import type {
  BalanceRow,
  ExpenseDetail,
  ExpenseHeader,
  ExpenseItemAssignmentPayload,
  ExpenseItemPayload,
  ExpensePayerPayload,
  ExpensePayload,
  ExpenseStatus,
  ExpenseType,
  ParticipantRef,
  SettlementStatus,
} from "../src/types/ledger";
import { EncryptedSeedLedger } from "./encrypted-seed-ledger";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SeededUser {
  id: string;
  email: string;
  handle: string;
  name: string;
  pixKeyType: "cpf" | "email" | "random";
  pixKeyHint: string;
  onboarded: boolean;
  isBot: boolean;
  accessToken: string;
  refreshToken: string;
  /** The registered account keys as the app stores them; null until the user onboards. */
  accountKeys: { generation: number; bundle: string } | null;
}

interface SeededWrap {
  epoch: number;
  recipientId: string;
  recipientGeneration: number;
  sealed: string;
}

export interface SeededGroup {
  id: string;
  name: string;
  creatorId: string;
  memberIds: string[];
}

export interface SeededExpense {
  id: string;
  groupId: string;
  creatorId: string;
  title: string;
  totalCents: number;
  versionNo: number;
  status: ExpenseStatus;
}

export interface SeededSettlement {
  id: string;
  groupId: string;
  fromUserId: string;
  toUserId: string;
  amountCents: number;
  status: SettlementStatus;
}

export interface CreateUserOptions {
  handle?: string;
  name?: string;
  pixKeyType?: "cpf" | "email" | "random";
  pixKey?: string;
  onboarded?: boolean;
}

export interface CreateDmGroupOptions {
  autoAcceptCounterparty?: boolean;
}

export interface CreateExpenseOptions {
  title?: string;
  merchantName?: string | null;
  occurredOn?: string;
  expenseType?: ExpenseType;
  totalCents?: number;
  serviceFeeBps?: number;
  fixedFeeCents?: number;
  participants?: ParticipantRef[];
  shares?: number[];
  payers?: ExpensePayerPayload[];
  items?: ExpenseItemPayload[];
  itemAssignments?: ExpenseItemAssignmentPayload[] | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function generateTestId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

function unwrap<T, E>(result: ValidationResult<T, E>, context: string): T {
  if (!result.ok) {
    throw new Error(`${context}: ${JSON.stringify(result.issue)}`);
  }
  return result.value;
}


// ---------------------------------------------------------------------------
// SeedHelper
// ---------------------------------------------------------------------------

export class SeedHelper {
  private admin: SupabaseClient;
  private supabaseUrl: string;
  private supabaseAnonKey: string;
  private jwtSecret: Uint8Array | null;
  private clientFetch: typeof fetch | undefined;

  private userIds: string[] = [];
  private groupIds: string[] = [];
  private sessionCache = new Map<string, string>();
  private encryptionKeys = new Map<string, { generation: number; publicRaw: Uint8Array }>();
  private epochKeys = new Map<string, Uint8Array[]>();
  private devicePasswords = new Map<string, string>();
  private readonly encrypted: EncryptedSeedLedger | null;

  constructor(
    admin: SupabaseClient,
    ledger: "plaintext" | "encrypted" = "plaintext",
    clientFetch?: typeof fetch,
  ) {
    this.admin = admin;
    this.clientFetch = clientFetch;
    this.encrypted = ledger === "encrypted"
      ? new EncryptedSeedLedger((userId) => this.authenticatedClient(userId))
      : null;
    this.supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    this.supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

    const secret = process.env.SUPABASE_JWT_SECRET;
    this.jwtSecret = secret ? new TextEncoder().encode(secret) : null;

    if (!this.supabaseUrl || !this.supabaseAnonKey) {
      throw new Error(
        "SeedHelper requires NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY",
      );
    }
  }

  async mintAccessToken(
    userId: string,
    email: string,
    role: string = "authenticated",
  ): Promise<string> {
    if (!this.jwtSecret) {
      throw new Error(
        "SeedHelper.mintAccessToken: SUPABASE_JWT_SECRET is required to mint JWTs",
      );
    }

    const now = Math.floor(Date.now() / 1000);

    return new SignJWT({
      sub: userId,
      email,
      role,
      aud: "authenticated",
      iss: `${this.supabaseUrl}/auth/v1`,
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .sign(this.jwtSecret);
  }

  // -----------------------------------------------------------------------
  // User creation
  // -----------------------------------------------------------------------

  async createUser(options: CreateUserOptions = {}): Promise<SeededUser> {
    const testId = generateTestId();
    const handle = options.handle ?? `synth_${testId}`;
    const name = options.name ?? `Synth ${testId.slice(0, 8)}`;
    const pixKeyType = options.pixKeyType ?? "email";
    const onboarded = options.onboarded ?? true;

    const email = `synth_${testId}@test.dividimos.local`;

    const { data: authData, error: authError } =
      await this.admin.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: { full_name: name },
      });

    if (authError || !authData.user) {
      throw new Error(`SeedHelper.createUser: auth failed: ${authError?.message}`);
    }

    const userId = authData.user.id;
    this.userIds.push(userId);
    const pix: PixVaultV1 | undefined = options.pixKey === undefined
      ? undefined : { v: 1, type: pixKeyType, key: options.pixKey };

    const pixKeyHint = pix !== undefined ? pixHint(pix) :
      pixKeyType === "email"
        ? `synth_${testId.slice(0, 4)}***@test.dividimos.local`
        : `***@hint`;

    const profileUpdate = this.encrypted
      ? { handle, name, onboarded }
      : { handle, name, onboarded, pix_key_type: pixKeyType, pix_key_hint: pixKeyHint };

    const { error: profileError } = await this.admin
      .from("users")
      .update(profileUpdate)
      .eq("id", userId);

    if (profileError) {
      throw new Error(
        `SeedHelper.createUser: profile update failed: ${profileError.message}`,
      );
    }

    let accessToken: string;
    let refreshToken: string;

    if (this.jwtSecret) {
      accessToken = await this.mintAccessToken(userId, email);
      refreshToken = "noop";
    } else {
      const password = `synth_${testId}_pass!`;
      await this.admin.auth.admin.updateUserById(userId, { password });

      const anonClient = createClient(this.supabaseUrl, this.supabaseAnonKey, {
        auth: { persistSession: false },
        global: { fetch: this.clientFetch },
      });

      const { data: signInData, error: signInError } =
        await anonClient.auth.signInWithPassword({ email, password });

      if (signInError || !signInData.session) {
        throw new Error(
          `SeedHelper.createUser: sign-in failed: ${signInError?.message}`,
        );
      }

      accessToken = signInData.session.access_token;
      refreshToken = signInData.session.refresh_token;
    }

    this.sessionCache.set(userId, accessToken);
    const accountKeys = !onboarded ? null
      : this.encrypted ? await this.encrypted.register(userId, pix)
      : await this.registerAccountKeys(userId);

    return {
      id: userId,
      email,
      handle,
      name,
      pixKeyType,
      pixKeyHint,
      onboarded,
      isBot: false,
      accessToken,
      refreshToken,
      accountKeys,
    };
  }

  /**
   * Generates real account keys the way a first device does, registers the
   * public halves, and returns the private bundle the browser keystore holds.
   */
  private async registerAccountKeys(userId: string): Promise<{ generation: number; bundle: string }> {
    const [identity, encryption] = await Promise.all([
      generateIdentityKeyPair(),
      generateEncryptionKeyPair(),
    ]);
    const client = await this.authenticateAs(userId);
    const { data, error } = await client.rpc("register_account_keys", {
      p_identity_public_key: toPgBytea(identity.publicRaw),
      p_encryption_public_key: toPgBytea(encryption.publicRaw),
      p_device_label: "Navegador de teste",
    });
    if (error) {
      throw new Error(`SeedHelper.registerAccountKeys: register_account_keys failed: ${error.message}`);
    }
    const generation =
      typeof data === "object" && data !== null && "generation" in data ? data.generation : null;
    if (typeof generation !== "number") {
      throw new Error("SeedHelper.registerAccountKeys: register_account_keys returned no generation");
    }
    this.encryptionKeys.set(userId, { generation, publicRaw: encryption.publicRaw });
    const bundle = accountBundleBytes(userId, generation, identity.privatePkcs8, encryption.privatePkcs8);
    return { generation, bundle: toBase64Url(bundle) };
  }

  private async sealWraps(groupId: string, recipientIds: string[], epochs: Uint8Array[]): Promise<SeededWrap[]> {
    const wraps: SeededWrap[] = [];
    for (const recipientId of recipientIds) {
      const recipient = this.encryptionKeys.get(recipientId);
      if (!recipient) {
        throw new Error(`SeedHelper.sealWraps: ${recipientId} has no seeded keys to wrap for`);
      }
      for (const [index, raw] of epochs.entries()) {
        const epoch = index + 1;
        const sealed = await hpkeSeal({
          recipientPublicRaw: recipient.publicRaw,
          info: utf8(KEYRING_WRAP_INFO),
          aad: keyringWrapAad(groupId, epoch, recipientId, recipient.generation),
          plaintext: raw,
        });
        wraps.push({ epoch, recipientId, recipientGeneration: recipient.generation, sealed: toPgBytea(sealed) });
      }
    }
    return wraps;
  }

  async createUsers(
    count: number,
    baseOptions: CreateUserOptions = {},
  ): Promise<SeededUser[]> {
    return Promise.all(
      Array.from({ length: count }, (_, i) =>
        this.createUser({
          ...baseOptions,
          handle: baseOptions.handle ? `${baseOptions.handle}_${i + 1}` : undefined,
          name: baseOptions.name ? `${baseOptions.name} ${i + 1}` : undefined,
        }),
      ),
    );
  }

  // -----------------------------------------------------------------------
  // Group creation
  // -----------------------------------------------------------------------

  async createGroup(
    creatorId: string,
    memberIds: string[] = [],
    groupName?: string,
  ): Promise<SeededGroup> {
    const testId = generateTestId();
    const name = groupName ?? `Synth Group ${testId.slice(0, 8)}`;

    const ack = this.encrypted
      ? await this.encrypted.createGroup(creatorId, name, memberIds)
      : await this.createPlaintextGroup(creatorId, name, memberIds);
    this.groupIds.push(ack.groupId);

    for (const memberId of memberIds) {
      const memberClient = await this.authenticateAs(memberId);
      const { error: acceptError } = await memberClient.rpc("accept_invitation", {
        p_group_id: ack.groupId,
      });
      if (acceptError) {
        throw new Error(
          `SeedHelper.createGroup: accept_invitation failed for ${memberId}: ${acceptError.message}`,
        );
      }
    }
    await this.encrypted?.publishPix(ack.groupId, [creatorId, ...memberIds]);

    return {
      id: ack.groupId,
      name,
      creatorId,
      memberIds: [creatorId, ...memberIds],
    };
  }

  private async createPlaintextGroup(creatorId: string, name: string, memberIds: string[]) {
    const client = await this.authenticateAs(creatorId);
    const groupId = crypto.randomUUID();
    const epochKey = generateSymmetricKeyBytes();
    const { data, error } = await client.rpc("create_group", {
      p_group_id: groupId,
      p_name: name,
      p_member_ids: memberIds,
      p_wraps: await this.sealWraps(groupId, [creatorId, ...memberIds], [epochKey]),
    });
    if (error) throw new Error(`SeedHelper.createGroup: create_group failed: ${error.message}`);
    const ack = unwrap(decodeMutationAck(data), "SeedHelper.createGroup: malformed create_group acknowledgment");
    this.epochKeys.set(ack.groupId, [epochKey]);
    return ack;
  }

  async inviteMember(
    creatorId: string,
    groupId: string,
    userId: string,
  ): Promise<void> {
    if (this.encrypted) return this.encrypted.inviteMember(creatorId, groupId, userId);
    const client = await this.authenticateAs(creatorId);
    const epochs = this.epochKeys.get(groupId);
    const { data, error } = await client.rpc("invite_member", {
      p_group_id: groupId,
      p_user_id: userId,
      p_wraps: epochs === undefined ? null : await this.sealWraps(groupId, [userId], epochs),
    });

    if (error) {
      throw new Error(`SeedHelper.inviteMember: invite_member failed: ${error.message}`);
    }

    unwrap(
      decodeMutationAck(data),
      "SeedHelper.inviteMember: malformed invite_member acknowledgment",
    );
  }

  /**
   * Mints an invite link the way the invite modal does: a keyringed group's
   * link seals every epoch key under a fresh link key that only the returned
   * fragment carries.
   */
  async createInviteLink(
    creatorId: string,
    groupId: string,
  ): Promise<{ token: string; linkKey: string }> {
    if (this.encrypted) return this.encrypted.createInviteLink(creatorId, groupId);
    const client = await this.authenticateAs(creatorId);
    const keyring = await this.sealGroupKeyring(groupId);
    if (keyring === null) {
      throw new Error("SeedHelper.createInviteLink: only a keyringed group's link previews");
    }
    const { data, error } = await client.rpc("create_invite_link", {
      p_group_id: groupId,
      p_sealed_keyring: toPgBytea(keyring.sealed),
    });
    if (error) {
      throw new Error(`SeedHelper.createInviteLink: create_invite_link failed: ${error.message}`);
    }
    const token = typeof data === "object" && data !== null && "token" in data ? data.token : null;
    if (typeof token !== "string") {
      throw new Error("SeedHelper.createInviteLink: create_invite_link returned no token");
    }
    return { token, linkKey: toBase64Url(keyring.linkKey) };
  }

  /** Mints a guest claim link the way the guest invite dialog does. */
  async createGuestClaimToken(
    creatorId: string,
    groupId: string,
    guestId: string,
  ): Promise<{ token: string; linkKey: string | null }> {
    if (this.encrypted) return this.encrypted.createGuestClaimToken(creatorId, groupId, guestId);
    const client = await this.authenticateAs(creatorId);
    const keyring = await this.sealGroupKeyring(groupId);
    const { data, error } =
      keyring === null
        ? await client.rpc("create_guest_claim_token", { p_guest_id: guestId })
        : await client.rpc("create_guest_claim_token", {
            p_guest_id: guestId,
            p_sealed_keyring: toPgBytea(keyring.sealed),
          });
    if (error) {
      throw new Error(`SeedHelper.createGuestClaimToken: create_guest_claim_token failed: ${error.message}`);
    }
    const token = typeof data === "object" && data !== null && "token" in data ? data.token : null;
    if (typeof token !== "string") {
      throw new Error("SeedHelper.createGuestClaimToken: create_guest_claim_token returned no token");
    }
    return { token, linkKey: keyring === null ? null : toBase64Url(keyring.linkKey) };
  }

  private async sealGroupKeyring(groupId: string): Promise<{ linkKey: Uint8Array; sealed: Uint8Array } | null> {
    const epochs = this.epochKeys.get(groupId);
    if (epochs === undefined) return null;
    return sealInviteKeyring(
      groupId,
      epochs.map((key, index) => ({ epoch: index + 1, key })),
    );
  }

  // -----------------------------------------------------------------------
  // DM creation
  // -----------------------------------------------------------------------

  async createDmGroup(
    userA: SeededUser,
    userB: SeededUser,
    options: CreateDmGroupOptions = {},
  ): Promise<SeededGroup> {
    const ack = this.encrypted
      ? await this.encrypted.createDmGroup(userA.id, userB.id)
      : await this.createPlaintextDmGroup(userA.id, userB.id);

    if (!this.groupIds.includes(ack.groupId)) {
      this.groupIds.push(ack.groupId);
    }

    if (options.autoAcceptCounterparty ?? true) {
      const { data: membership, error: statusError } = await this.admin
        .from("group_members")
        .select("status")
        .eq("group_id", ack.groupId)
        .eq("user_id", userB.id)
        .maybeSingle();

      if (statusError) {
        throw new Error(
          `SeedHelper.createDmGroup: membership status query failed: ${statusError.message}`,
        );
      }

      if (membership?.status === "invited") {
        const counterpartyClient = await this.authenticateAs(userB.id);
        const { error: acceptError } = await counterpartyClient.rpc("accept_invitation", {
          p_group_id: ack.groupId,
        });

        if (acceptError) {
          throw new Error(
            `SeedHelper.createDmGroup: accept_invitation failed for ${userB.id}: ${acceptError.message}`,
          );
        }
      }
      await this.encrypted?.publishPix(ack.groupId, [userB.id]);
    }
    await this.encrypted?.publishPix(ack.groupId, [userA.id]);

    return {
      id: ack.groupId,
      name: "",
      creatorId: userA.id,
      memberIds: [userA.id, userB.id],
    };
  }

  private async createPlaintextDmGroup(creatorId: string, peerId: string) {
    const client = await this.authenticateAs(creatorId);
    const groupId = crypto.randomUUID();
    const epochKey = generateSymmetricKeyBytes();
    const { data, error } = await client.rpc("get_or_create_dm", {
      p_user_id: peerId,
      p_group_id: groupId,
      p_wraps: await this.sealWraps(groupId, [creatorId, peerId], [epochKey]),
    });
    if (error) throw new Error(`SeedHelper.createDmGroup: get_or_create_dm failed: ${error.message}`);
    const ack = unwrap(decodeMutationAck(data), "SeedHelper.createDmGroup: malformed get_or_create_dm acknowledgment");
    if (ack.created) this.epochKeys.set(ack.groupId, [epochKey]);
    return ack;
  }

  // -----------------------------------------------------------------------
  // Chat
  // -----------------------------------------------------------------------

  async sendChatMessage(
    groupId: string,
    senderId: string,
    content: string,
  ): Promise<string> {
    const client = await this.authenticateAs(senderId);

    const { data, error } = await client.rpc("send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: groupId,
      p_content: content,
    });

    if (error) {
      throw new Error(`SeedHelper.sendChatMessage: send_message failed: ${error.message}`);
    }

    const message = unwrap(
      decodeChatMessage(data),
      "SeedHelper.sendChatMessage: malformed send_message response",
    );

    return message.id;
  }

  // -----------------------------------------------------------------------
  // Expenses
  // -----------------------------------------------------------------------

  async createExpense(
    groupId: string,
    creatorId: string,
    participantIds: string[],
    options: CreateExpenseOptions = {},
  ): Promise<SeededExpense> {
    const testId = generateTestId();
    const title = options.title ?? `Synth Expense ${testId.slice(0, 8)}`;
    const totalCents = options.totalCents ?? 10000;
    const expenseType = options.expenseType ?? "single_amount";
    const serviceFeeBps = options.serviceFeeBps ?? 0;
    const fixedFeeCents = options.fixedFeeCents ?? 0;

    const participants: ParticipantRef[] =
      options.participants ??
      participantIds.map((userId) => ({ kind: "user" as const, userId }));

    if (participants.length === 0) {
      throw new Error("SeedHelper.createExpense: at least one participant is required");
    }

    const items = options.items ?? [];
    if (expenseType === "itemized" && items.length === 0) {
      throw new Error(
        "SeedHelper.createExpense: an itemized expense requires at least one item",
      );
    }

    const shares =
      options.shares ??
      unwrap(
        allocateEvenly(totalCents, participants.length),
        "SeedHelper.createExpense: even share allocation failed",
      ).map((cents) => cents as number);

    if (shares.length !== participants.length) {
      throw new Error(
        `SeedHelper.createExpense: ${shares.length} shares for ${participants.length} participants`,
      );
    }
    const shareTotal = shares.reduce((acc, cents) => acc + cents, 0);
    if (shareTotal !== totalCents) {
      throw new Error(
        `SeedHelper.createExpense: shares sum to ${shareTotal}, expected ${totalCents}`,
      );
    }

    let payers = options.payers;
    if (!payers) {
      const creatorIndex = participants.findIndex(
        (p) => p.kind === "user" && p.userId === creatorId,
      );
      if (creatorIndex < 0) {
        throw new Error(
          `SeedHelper.createExpense: creator ${creatorId} is not among the participants`,
        );
      }
      payers = [{ participantIndex: creatorIndex, amountCents: totalCents }];
    }
    const payerTotal = payers.reduce((acc, payer) => acc + payer.amountCents, 0);
    if (payerTotal !== totalCents) {
      throw new Error(
        `SeedHelper.createExpense: payers sum to ${payerTotal}, expected ${totalCents}`,
      );
    }

    const payload: ExpensePayload = {
      items,
      participants,
      shares,
      payers,
      itemAssignments: options.itemAssignments ?? null,
    };

    const header: ExpenseHeader = {
      title, totalCents, expenseType, fixedFeeCents,
      occurredOn: options.occurredOn ?? new Date().toISOString().slice(0, 10),
      merchantName: options.merchantName ?? null,
      serviceFeeBasisPoints: serviceFeeBps,
    };
    const clientId = crypto.randomUUID();
    const ack = this.encrypted
      ? await this.encrypted.createExpense(creatorId, {
        groupId, clientId, expenseId: clientId, header, payload, assignmentRoomId: null, receiptAccessKey: null,
      })
      : await this.createPlaintextExpense(creatorId, groupId, clientId, header, payload);

    return {
      id: ack.expenseId,
      groupId,
      creatorId,
      title,
      totalCents,
      versionNo: ack.versionNo,
      status: "active",
    };
  }

  async rotateGroup(actorId: string, groupId: string): Promise<void> {
    await this.encrypted?.rotateGroup(actorId, groupId);
  }

  private async createPlaintextExpense(
    creatorId: string, groupId: string, clientId: string, header: ExpenseHeader, payload: ExpensePayload,
  ) {
    const client = await this.authenticateAs(creatorId);
    const { data, error } = await client.rpc("create_expense", {
      p_client_id: clientId,
      p_group_id: groupId,
      p_occurred_on: header.occurredOn,
      p_title: header.title,
      p_merchant_name: header.merchantName,
      p_expense_type: header.expenseType,
      p_total_cents: header.totalCents,
      p_service_fee_bps: header.serviceFeeBasisPoints,
      p_fixed_fee_cents: header.fixedFeeCents,
      p_payload: payload,
    });
    if (error) throw new Error(`SeedHelper.createExpense: create_expense failed: ${error.message}`);
    const ack = unwrap(decodeMutationAck(data), "SeedHelper.createExpense: malformed create_expense acknowledgment");
    if (!ack.expenseId || ack.versionNo === undefined) {
      throw new Error("SeedHelper.createExpense: create_expense returned no expenseId or versionNo");
    }
    return { expenseId: ack.expenseId, versionNo: ack.versionNo };
  }

  async createExpenseWithSettlements(
    groupId: string,
    creatorId: string,
    participantIds: string[],
    options: CreateExpenseOptions = {},
  ): Promise<{ expense: SeededExpense; settlements: SeededSettlement[] }> {
    const expense = await this.createExpense(
      groupId,
      creatorId,
      participantIds,
      options,
    );

    const balances = await this.getBalances(creatorId, groupId);
    const settlements: SeededSettlement[] = [];

    for (const transfer of transfersFromBalances(balances)) {
      if (transfer.fromKind !== "user") {
        throw new Error(
          `SeedHelper.createExpenseWithSettlements: guest ${transfer.fromId} cannot settle; ` +
            `use a user-only fixture for settlements`,
        );
      }

      const id = crypto.randomUUID();
      const recordAck = await this.recordPayment(transfer.fromId, {
        groupId, settlementId: id, operationId: id, fromKind: transfer.fromKind, fromId: transfer.fromId,
        toUserId: transfer.toId, amountCents: transfer.amountCents, allowOverpay: false,
      });

      settlements.push({
        id: recordAck.settlementId,
        groupId,
        fromUserId: transfer.fromId,
        toUserId: transfer.toId,
        amountCents: transfer.amountCents,
        status: "confirmed",
      });
    }
    await this.encrypted?.assertSettlementAgreement(creatorId, groupId);

    return { expense, settlements };
  }

  async editRoomExpense(actorId: string, input: RoomVersionInput): Promise<ExpenseAppendAck> {
    if (!this.encrypted) throw new Error("editRoomExpense needs the encrypted backing");
    return this.encrypted.editRoomExpense(actorId, input);
  }

  async roomInitialBill(
    actorId: string,
    roomId: string,
  ): Promise<Pick<RoomVersionInput, "roomKey" | "bill" | "participantIndexes">> {
    if (!this.encrypted) throw new Error("roomInitialBill needs the encrypted backing");
    const roomKey = await (await this.encrypted.actor(actorId)).openRoomKey(roomId);
    const client = await this.authenticateAs(actorId);
    const ct = actorRpcValue(
      await client.rpc("get_assignment_room_initial_bill", { p_room_id: roomId }),
      (value) => pgBytea(value, []),
    );
    const { bill, participantIndexes } = await openRoomBill({
      roomId,
      key: await importAeadKey(roomKey),
      versionNo: 1,
      lifecycle: "active",
      ct: fromPgBytea(ct),
    });
    return { roomKey, bill, participantIndexes };
  }

  async getExpense(actorId: string, expenseId: string): Promise<ExpenseDetail> {
    if (this.encrypted) return this.encrypted.getExpense(actorId, expenseId);
    const client = await this.authenticateAs(actorId);
    const { data, error } = await client.rpc("get_expense", {
      p_expense_id: expenseId,
    });

    if (error) {
      throw new Error(`SeedHelper.getExpense: get_expense failed: ${error.message}`);
    }

    return unwrap(
      decodeExpenseDetail(data),
      "SeedHelper.getExpense: malformed get_expense response",
    );
  }

  // Structural columns only: money stays sealed in encrypted mode.
  async expenseIds(groupId: string): Promise<string[]> {
    const { data, error } = this.encrypted
      ? await this.admin.from("ledger_expenses").select("id").eq("group_id", groupId).order("created_at")
      : await this.admin.from("expenses").select("id").eq("group_id", groupId).order("created_at");
    if (error) throw new Error(`SeedHelper.expenseIds: ${error.message}`);
    return data.map((row) => row.id);
  }

  async expenseVersionNos(expenseId: string): Promise<number[]> {
    const { data, error } = this.encrypted
      ? await this.admin
          .from("ledger_expense_versions")
          .select("version_no")
          .eq("expense_id", expenseId)
          .order("version_no")
      : await this.admin
          .from("expense_versions")
          .select("version_no")
          .eq("expense_id", expenseId)
          .order("version_no");
    if (error) throw new Error(`SeedHelper.expenseVersionNos: ${error.message}`);
    return data.map((row) => row.version_no);
  }

  async settlementIds(groupId: string): Promise<string[]> {
    const { data, error } = this.encrypted
      ? await this.admin.from("ledger_settlements").select("id").eq("group_id", groupId)
      : await this.admin.from("settlements").select("id").eq("group_id", groupId);
    if (error) throw new Error(`SeedHelper.settlementIds: ${error.message}`);
    return data.map((row) => row.id);
  }

  async settlementIdsForOperation(operationId: string): Promise<string[]> {
    const { data, error } = this.encrypted
      ? await this.admin.from("ledger_settlements").select("id").eq("operation_id", operationId)
      : await this.admin.from("settlements").select("id").eq("operation_id", operationId);
    if (error) throw new Error(`SeedHelper.settlementIdsForOperation: ${error.message}`);
    return data.map((row) => row.id);
  }

  async groupEvents(
    groupId: string,
    kinds: Database["public"]["Enums"]["event_kind"][],
  ): Promise<
    Array<{ id: number; kind: string; expenseId: string | null; settlementId: string | null }>
  > {
    if (this.encrypted) {
      const { data, error } = await this.admin
        .from("group_events")
        .select("id, kind, ledger_expense_id, ledger_settlement_id")
        .eq("group_id", groupId)
        .in("kind", kinds);
      if (error) throw new Error(`SeedHelper.groupEvents: ${error.message}`);
      return data.map((row) => ({
        id: row.id,
        kind: row.kind,
        expenseId: row.ledger_expense_id,
        settlementId: row.ledger_settlement_id,
      }));
    }
    const { data, error } = await this.admin
      .from("group_events")
      .select("id, kind, expense_id, settlement_id")
      .eq("group_id", groupId)
      .in("kind", kinds);
    if (error) throw new Error(`SeedHelper.groupEvents: ${error.message}`);
    return data.map((row) => ({
      id: row.id,
      kind: row.kind,
      expenseId: row.expense_id,
      settlementId: row.settlement_id,
    }));
  }

  async ledgerProjection(actorId: string, groupId: string): Promise<ActorProjection> {
    if (!this.encrypted) throw new Error("ledgerProjection requires encrypted fixtures");
    return this.encrypted.ledgerProjection(actorId, groupId);
  }

  async getBalances(actorId: string, groupId: string): Promise<BalanceRow[]> {
    if (this.encrypted) return (await this.ledgerProjection(actorId, groupId)).balances;
    const client = await this.authenticateAs(actorId);
    return actorRpcValue(await client.rpc("get_group_overview_v2", {
      p_group_id: groupId,
    }), decodeGroupOverviewV2).balances;
  }

  async getSettlement(actorId: string, groupId: string, settlementId: string): Promise<ActorProjection["settlements"][number]> {
    if (this.encrypted) {
      const { settlements } = await this.ledgerProjection(actorId, groupId);
      const settlement = settlements.find(({ id }) => id === settlementId);
      if (!settlement) throw new Error(`No verified settlement ${settlementId}`);
      return settlement;
    }
    const client = await this.authenticateAs(actorId);
    const { id, fromUserId, toUserId, amountCents, status } = actorRpcValue(await client.rpc("get_settlement", {
      p_settlement_id: settlementId,
    }), decodeSettlementDetail);
    return { id, fromKind: "user", fromId: fromUserId, toUserId, amountCents, voided: status === "voided" };
  }

  async recordPayment(actorId: string, input: AppendSettlementInput): Promise<SettlementAppendAck> {
    if (this.encrypted) return this.encrypted.recordPayment(actorId, input);
    if (input.fromKind !== "user") throw new Error("Plaintext fixtures require a registered payer");
    const client = await this.authenticateAs(actorId);
    const { settlementId, eventId, ledgerVersion } = actorRpcValue(await client.rpc("record_settlement", {
      p_group_id: input.groupId,
      p_operation_id: input.operationId,
      p_from_user_id: input.fromId,
      p_to_user_id: input.toUserId,
      p_amount_cents: input.amountCents,
      p_allow_overpay: input.allowOverpay,
    }), decodeMutationAck);
    if (!settlementId) throw new Error("record_settlement returned no settlement ID");
    return { settlementId, eventId, ledgerVersion };
  }

  async voidPayment(actorId: string, input: AppendSettlementVoidInput): Promise<void> {
    if (this.encrypted) {
      await (await this.encrypted.actor(actorId)).voidSettlement(input);
      return;
    }
    const client = await this.authenticateAs(actorId);
    actorRpcVoid(await client.rpc("void_settlement", { p_settlement_id: input.settlementId }));
  }

  async editExpense(actorId: string, input: AppendExpenseEditInput): Promise<void> {
    if (this.encrypted) {
      await (await this.encrypted.actor(actorId)).editExpense(input);
      return;
    }
    const client = await this.authenticateAs(actorId);
    const { expenseId, expectedVersionNo, header, payload } = input;
    actorRpcVoid(await client.rpc("edit_expense", {
      p_expense_id: expenseId,
      p_expected_version_no: expectedVersionNo,
      p_occurred_on: header.occurredOn,
      p_title: header.title,
      p_merchant_name: header.merchantName,
      p_expense_type: header.expenseType,
      p_total_cents: header.totalCents,
      p_service_fee_bps: header.serviceFeeBasisPoints,
      p_fixed_fee_cents: header.fixedFeeCents,
      p_payload: payload,
    }));
  }

  // -----------------------------------------------------------------------
  // Auth helper
  // -----------------------------------------------------------------------

  async authenticateAs(userId: string): Promise<SupabaseClient> {
    return this.authenticatedClient(userId);
  }

  private authenticatedClient(userId: string): SupabaseClient<Database> {
    const cached = this.sessionCache.get(userId);
    if (cached) {
      return createClient<Database>(this.supabaseUrl, this.supabaseAnonKey, {
        global: {
          fetch: this.clientFetch,
          headers: {
            Authorization: `Bearer ${cached}`,
          },
        },
        auth: { persistSession: false, autoRefreshToken: false },
      });
    }

    throw new Error(
      `SeedHelper.authenticateAs: no cached session for userId=${userId}. ` +
        `The user must have been registered via createUser or registerSession.`,
    );
  }

  /** Adopt a session for a user this helper did not create; cleanup() never touches it. */
  registerSession(user: SeededUser): void {
    this.sessionCache.set(user.id, user.accessToken);
  }

  async createDeviceSession(user: SeededUser): Promise<SeededUser> {
    let password = this.devicePasswords.get(user.id);
    if (!password) {
      password = `device_${generateTestId()}_pass!`;
      const { error } = await this.admin.auth.admin.updateUserById(user.id, { password });
      if (error) {
        throw new Error(`SeedHelper.createDeviceSession: password set failed: ${error.message}`);
      }
      this.devicePasswords.set(user.id, password);
    }

    const anonClient = createClient(this.supabaseUrl, this.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await anonClient.auth.signInWithPassword({
      email: user.email,
      password,
    });
    if (error || !data.session) {
      throw new Error(`SeedHelper.createDeviceSession: sign-in failed: ${error?.message}`);
    }

    return {
      ...user,
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
    };
  }

  sessionClient(user: SeededUser): SupabaseClient {
    return createClient(this.supabaseUrl, this.supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${user.accessToken}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  async registerDevice(user: SeededUser, label: string): Promise<string> {
    const { data, error } = await this.sessionClient(user).rpc("register_device", {
      p_label: label,
    });
    if (error || typeof data?.deviceId !== "string") {
      throw new Error(`SeedHelper.registerDevice: ${error?.message ?? "no deviceId returned"}`);
    }
    return data.deviceId;
  }

  async deviceRowFor(user: SeededUser): Promise<{ id: string; revoked_at: string | null } | null> {
    const claims = JSON.parse(
      Buffer.from(user.accessToken.split(".")[1], "base64url").toString("utf8"),
    ) as { session_id?: string };
    if (!claims.session_id) {
      throw new Error("SeedHelper.deviceRowFor: access token has no session_id claim");
    }
    const { data, error } = await this.admin
      .from("account_devices")
      .select("id, revoked_at")
      .eq("user_id", user.id)
      .eq("session_id", claims.session_id)
      .maybeSingle();
    if (error) throw new Error(`SeedHelper.deviceRowFor: ${error.message}`);
    return data;
  }

  // -----------------------------------------------------------------------
  // Cleanup
  // -----------------------------------------------------------------------

  async cleanup(): Promise<void> {
    const groupIds = new Set(this.groupIds);

    if (this.userIds.length > 0) {
      const [memberships, created] = await Promise.all([
        this.admin.from("group_members").select("group_id").in("user_id", this.userIds),
        this.admin.from("groups").select("id").in("creator_id", this.userIds),
      ]);

      if (memberships.error) {
        throw new Error(
          `SeedHelper.cleanup: group membership query failed: ${memberships.error.message}`,
        );
      }
      if (created.error) {
        throw new Error(
          `SeedHelper.cleanup: created-group query failed: ${created.error.message}`,
        );
      }

      for (const row of memberships.data ?? []) groupIds.add(row.group_id as string);
      for (const row of created.data ?? []) groupIds.add(row.id as string);
    }

    if (groupIds.size > 0) {
      const { error } = await this.admin
        .from("groups")
        .delete()
        .in("id", [...groupIds]);
      if (error) {
        throw new Error(`SeedHelper.cleanup: group delete failed: ${error.message}`);
      }
    }

    if (this.userIds.length > 0) {
      const { error } = await this.admin.from("users").delete().in("id", this.userIds);
      if (error) {
        throw new Error(`SeedHelper.cleanup: user delete failed: ${error.message}`);
      }

      for (const userId of this.userIds) {
        const { error: authError } = await this.admin.auth.admin.deleteUser(userId);
        if (authError) {
          throw new Error(
            `SeedHelper.cleanup: auth user delete failed for ${userId}: ${authError.message}`,
          );
        }
      }
    }

    this.groupIds = [];
    this.userIds = [];
    this.sessionCache.clear();
    this.encryptionKeys.clear();
    this.epochKeys.clear();
    this.encrypted?.clear();
    this.devicePasswords.clear();
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createSeedHelper(): SeedHelper {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "createSeedHelper requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY",
    );
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  return new SeedHelper(admin);
}
