import { createClient, type AdminUserAttributes, type SupabaseClient } from "@supabase/supabase-js";
import { SignJWT } from "jose";
import { importAeadKey } from "../src/keys/infrastructure/encryption";
import { fromPgBytea } from "../src/shared/kernel/bytes";
import type { PixVaultV1 } from "../src/settlements/domain/pix-key";
import { openRoomBill } from "../src/rooms/infrastructure/room-bill-format";
import type { ValidationResult } from "../src/shared/kernel/result";
import { allocateEvenly } from "../src/shared/kernel/allocation";
import { transfersFromBalances } from "../src/ledger/domain/transfers";
import type { ExpenseAppendAck, SettlementAppendAck } from "../src/ledger/infrastructure/append-wire";
import type { AppendExpenseEditInput, AppendSettlementInput, AppendSettlementVoidInput } from "../src/ledger/application/write-inputs";
import { decodeWire, PgByteaHex } from "../src/shared/kernel/wire";
import type { ActorProjection, RoomVersionInput } from "../src/test/e2ee-actor";
import { actorRpcValue } from "../src/test/e2ee-actor-rpc";
import type { Database } from "../src/shared/backend/database";
import type { SettlementStatus } from "../src/ledger/domain/settlement-record";
import type {
  ExpenseDetail,
  ExpenseHeader,
  ExpenseItemAssignmentPayload,
  ExpenseItemPayload,
  ExpensePayerPayload,
  ExpensePayload,
  ParticipantRef,
  ExpenseStatus,
  ExpenseType,
} from "../src/ledger/domain/expense-record";
import type { BalanceRow } from "../src/ledger/domain/balances";
import { EncryptedSeedLedger, syntheticUserId } from "./encrypted-seed-ledger";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SeededUser {
  id: string;
  email: string;
  handle: string;
  name: string;
  onboarded: boolean;
  isBot: boolean;
  accessToken: string;
  refreshToken: string;
  /** The registered account keys as the app stores them; null until the user onboards. */
  accountKeys: { generation: number; bundle: string } | null;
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
  id?: string;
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
  id?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function testIdFrom(uuid: string): string {
  return uuid.replace(/-/g, "").slice(0, 12);
}

function generateTestId(): string {
  return testIdFrom(crypto.randomUUID());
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

interface SeedHelperConnection {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  jwtSecret: string;
  fetch?: typeof fetch;
}

export class SeedHelper {
  readonly admin: SupabaseClient;
  private supabaseUrl: string;
  private supabaseAnonKey: string;
  private jwtSecret: Uint8Array | null;
  private clientFetch: typeof fetch | undefined;

  private userIds: string[] = [];
  private groupIds: string[] = [];
  private sessionCache = new Map<string, string>();
  private devicePasswords = new Map<string, string>();
  private readonly encrypted: EncryptedSeedLedger;

  constructor(source: SupabaseClient | SeedHelperConnection) {
    const explicit = "serviceRoleKey" in source;
    const url = explicit ? source.supabaseUrl : process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = explicit ? source.anonKey : process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const secret = explicit ? source.jwtSecret : process.env.SUPABASE_JWT_SECRET;
    if (!url || !anonKey) {
      throw new Error(explicit
        ? "SeedHelper requires a Supabase URL and anon key"
        : "SeedHelper requires NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY");
    }
    if (explicit && (!source.serviceRoleKey || !secret)) {
      throw new Error("SeedHelper requires a service role key and JWT secret");
    }

    this.supabaseUrl = url;
    this.supabaseAnonKey = anonKey;
    this.jwtSecret = secret ? new TextEncoder().encode(secret) : null;
    this.clientFetch = explicit ? source.fetch : undefined;
    this.admin = explicit ? createClient<Database>(url, source.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: this.clientFetch },
    }) : source;
    this.encrypted = new EncryptedSeedLedger((userId) => this.authenticatedClient(userId));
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
    const testId = options.id === undefined ? generateTestId() : testIdFrom(options.id);
    const handle = options.handle ?? `synth_${testId}`;
    const name = options.name ?? `Synth ${testId.slice(0, 8)}`;
    const pixKeyType = options.pixKeyType ?? "email";
    const onboarded = options.onboarded ?? true;

    const email = `synth_${testId}@test.dividimos.local`;

    const attributes: AdminUserAttributes & { id?: string } = {
      id: options.id ?? await syntheticUserId(),
      email,
      email_confirm: true,
      user_metadata: { full_name: name },
    };
    const { data: authData, error: authError } =
      await this.admin.auth.admin.createUser(attributes);

    if (authError || !authData.user) {
      throw new Error(`SeedHelper.createUser: auth failed: ${authError?.message}`);
    }

    const userId = authData.user.id;
    this.userIds.push(userId);
    const pix: PixVaultV1 | undefined = options.pixKey === undefined
      ? undefined : { v: 1, type: pixKeyType, key: options.pixKey };

    const { error: profileError } = await this.admin
      .from("users")
      .update({ handle, name, onboarded })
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
    const accountKeys = onboarded ? await this.encrypted.register(userId, pix) : null;

    return {
      id: userId,
      email,
      handle,
      name,
      onboarded,
      isBot: false,
      accessToken,
      refreshToken,
      accountKeys,
    };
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

    const ack = await this.encrypted.createGroup(creatorId, name, memberIds);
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
    await this.encrypted.publishPix(ack.groupId, [creatorId, ...memberIds]);

    return {
      id: ack.groupId,
      name,
      creatorId,
      memberIds: [creatorId, ...memberIds],
    };
  }

  async createGroupOf(
    groupName: string,
    creator: string,
    ...others: string[]
  ): Promise<{ users: SeededUser[]; group: SeededGroup }> {
    const users = await Promise.all([creator, ...others].map((name) => this.createUser({ name })));
    const [creatorId, ...memberIds] = users.map(({ id }) => id);
    return { users, group: await this.createGroup(creatorId, memberIds, groupName) };
  }

  async inviteMember(
    creatorId: string,
    groupId: string,
    userId: string,
  ): Promise<void> {
    return this.encrypted.inviteMember(creatorId, groupId, userId);
  }

  async resetKeyReadBudget(userId: string): Promise<void> {
    const { error } = await this.admin
      .from("rate_limit_counters")
      .delete()
      .eq("bucket", "account_keys.read")
      .eq("subject", userId);
    if (error) {
      throw new Error(`SeedHelper.resetKeyReadBudget: ${error.message}`);
    }
  }

  /**
   * Mints an invite link the way the invite modal does and returns its two
   * halves: `token` is the code in the path, `linkKey` the secret after the
   * `#`, which seals every epoch key.
   */
  async createInviteLink(
    creatorId: string,
    groupId: string,
  ): Promise<{ token: string; linkKey: string }> {
    return this.encrypted.createInviteLink(creatorId, groupId);
  }

  /** Mints a guest claim link the way the guest invite dialog does: `linkKey` is the secret, all that `/claim#` carries. */
  async createGuestClaimToken(
    creatorId: string,
    groupId: string,
    guestId: string,
  ): Promise<{ token: string; linkKey: string }> {
    return this.encrypted.createGuestClaimToken(creatorId, groupId, guestId);
  }

  // -----------------------------------------------------------------------
  // DM creation
  // -----------------------------------------------------------------------

  async createDmGroup(
    userA: SeededUser,
    userB: SeededUser,
    options: CreateDmGroupOptions = {},
  ): Promise<SeededGroup> {
    const ack = await this.encrypted.createDmGroup(userA.id, userB.id);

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
      await this.encrypted.publishPix(ack.groupId, [userB.id]);
    }
    await this.encrypted.publishPix(ack.groupId, [userA.id]);

    return {
      id: ack.groupId,
      name: "",
      creatorId: userA.id,
      memberIds: [userA.id, userB.id],
    };
  }

  async createDmOf(
    nameA: string,
    nameB: string,
    options?: CreateDmGroupOptions,
  ): Promise<{ users: [SeededUser, SeededUser]; dm: SeededGroup }> {
    const users = await Promise.all([this.createUser({ name: nameA }), this.createUser({ name: nameB })]);
    return { users, dm: await this.createDmGroup(...users, options) };
  }

  // -----------------------------------------------------------------------
  // Chat
  // -----------------------------------------------------------------------

  async sendChatMessage(
    groupId: string,
    senderId: string,
    content: string,
  ): Promise<string> {
    return (await this.encrypted.sendChat(senderId, groupId, content)).id;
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
      title, totalCents, expenseType, fixedFeeCents, discountCents: 0,
      occurredOn: options.occurredOn ?? new Date().toISOString().slice(0, 10),
      merchantName: options.merchantName ?? null,
      serviceFeeBasisPoints: serviceFeeBps,
    };
    const clientId = options.id ?? crypto.randomUUID();
    const ack = await this.encrypted.createExpense(creatorId, {
      groupId, clientId, expenseId: clientId, header, payload, assignmentRoomId: null, receiptAccessKey: null,
    });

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
    await this.encrypted.rotateGroup(actorId, groupId);
  }

  /** A bill the host paid, divided with one person who has no account. */
  async createGuestExpense(
    groupId: string,
    hostId: string,
    bill: { title: string; guestName: string; hostShareCents: number; guestShareCents: number },
  ): Promise<SeededExpense> {
    const totalCents = bill.hostShareCents + bill.guestShareCents;
    return this.createExpense(groupId, hostId, [hostId], {
      title: bill.title,
      totalCents,
      participants: [
        { kind: "user", userId: hostId },
        { kind: "guest", guestId: null, displayName: bill.guestName },
      ],
      shares: [bill.hostShareCents, bill.guestShareCents],
      payers: [{ participantIndex: 0, amountCents: totalCents }],
    });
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
    await this.encrypted.assertSettlementAgreement(creatorId, groupId);

    return { expense, settlements };
  }

  async editRoomExpense(actorId: string, input: RoomVersionInput): Promise<ExpenseAppendAck> {
    return this.encrypted.editRoomExpense(actorId, input);
  }

  async roomInitialBill(
    actorId: string,
    roomId: string,
  ): Promise<Pick<RoomVersionInput, "roomKey" | "bill" | "participantIndexes">> {
    const roomKey = await (await this.encrypted.actor(actorId)).openRoomKey(roomId);
    const client = await this.authenticateAs(actorId);
    const ct = actorRpcValue(
      await client.rpc("get_assignment_room_initial_bill", { p_room_id: roomId }),
      (value) => decodeWire(PgByteaHex, value),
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
    return this.encrypted.getExpense(actorId, expenseId);
  }

  // Structural columns only: money stays sealed.
  async expenseIds(groupId: string): Promise<string[]> {
    const { data, error } = await this.admin
      .from("ledger_expenses")
      .select("id")
      .eq("group_id", groupId)
      .order("created_at");
    if (error) throw new Error(`SeedHelper.expenseIds: ${error.message}`);
    return data.map((row) => row.id);
  }

  async expenseVersionNos(expenseId: string): Promise<number[]> {
    const { data, error } = await this.admin
      .from("ledger_expense_versions")
      .select("version_no")
      .eq("expense_id", expenseId)
      .order("version_no");
    if (error) throw new Error(`SeedHelper.expenseVersionNos: ${error.message}`);
    return data.map((row) => row.version_no);
  }

  async settlementIds(groupId: string): Promise<string[]> {
    const { data, error } = await this.admin.from("ledger_settlements").select("id").eq("group_id", groupId);
    if (error) throw new Error(`SeedHelper.settlementIds: ${error.message}`);
    return data.map((row) => row.id);
  }

  async settlementIdsForOperation(operationId: string): Promise<string[]> {
    const { data, error } = await this.admin.from("ledger_settlements").select("id").eq("operation_id", operationId);
    if (error) throw new Error(`SeedHelper.settlementIdsForOperation: ${error.message}`);
    return data.map((row) => row.id);
  }

  async groupEvents(
    groupId: string,
    kinds: Database["public"]["Enums"]["event_kind"][],
  ): Promise<
    Array<{ id: number; kind: string; expenseId: string | null; settlementId: string | null }>
  > {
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

  async ledgerProjection(actorId: string, groupId: string): Promise<ActorProjection> {
    return this.encrypted.ledgerProjection(actorId, groupId);
  }

  async getBalances(actorId: string, groupId: string): Promise<BalanceRow[]> {
    return (await this.ledgerProjection(actorId, groupId)).balances;
  }

  async getSettlement(actorId: string, groupId: string, settlementId: string): Promise<ActorProjection["settlements"][number]> {
    const { settlements } = await this.ledgerProjection(actorId, groupId);
    const settlement = settlements.find(({ id }) => id === settlementId);
    if (!settlement) throw new Error(`No verified settlement ${settlementId}`);
    return settlement;
  }

  async recordPayment(actorId: string, input: AppendSettlementInput): Promise<SettlementAppendAck> {
    return this.encrypted.recordPayment(actorId, input);
  }

  async voidPayment(actorId: string, input: AppendSettlementVoidInput): Promise<void> {
    await (await this.encrypted.actor(actorId)).voidSettlement(input);
  }

  async editExpense(actorId: string, input: AppendExpenseEditInput): Promise<void> {
    await (await this.encrypted.actor(actorId)).editExpense(input);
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
    this.encrypted.clear();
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
