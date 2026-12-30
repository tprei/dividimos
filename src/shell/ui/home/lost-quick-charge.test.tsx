import { resetKeysTest, useLocalAccount as openLocalAccount } from "@/test/keys-test-support";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useKeyStore } from "@/keys/application/keys-store";
import { loadAccount, saveAccountBundle, type UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { accountBundleBytes } from "@/keys/infrastructure/labels";
import type { Me } from "@/people/domain/person";
import { clearPendingChargeCancellations } from "@/settlements/application/charge-someone";
import { type ChargeV1, openCharge } from "@/settlements/infrastructure/charge-format";
import type { ChargeWire } from "@/settlements/infrastructure/charge-wire";
import { sealOwnPix } from "@/settlements/infrastructure/pix-key-format";
import { ChargeHistoryList } from "@/settlements/ui/charge/charge-history-list";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { startNewSession } from "@/shared/backend/session";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { makeKeys, ME, VENDOR_SEED } from "@/test/keys-test-fixtures";
import { DashboardContent } from "./dashboard-content";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/app",
}));

const PATIENCE = { timeout: 15_000 };
const RECORD_FAILED = "Não deu para registrar a cobrança.";
const BOLO: ChargeV1 = { v: 1, amountCents: 13_152, description: "Bolo de rolo" };

const zuleide: Me = {
  id: ME,
  handle: "zuleide.bezerra",
  name: "Zuleide Bezerra",
  avatarUrl: null,
  isBot: false,
  email: "zuleide@example.com",
  onboarded: true,
  notificationPreferences: {},
};

type ChargeArgs = { p_charge_id: string; p_account_generation: number; p_ct: string };

let account: UnlockedAccount;
let ownPixCt: string;
let stored: Map<string, ChargeWire>;
let cancelled: Set<string>;
let answers: ((charge: ChargeWire) => ChargeWire | Promise<ChargeWire>)[];
let pixReads: Promise<void>[];
let refusals: RequestErrorCode[];

const lost = (): never => {
  throw new RequestError("network");
};

async function serve(name: string, args: ChargeArgs): Promise<unknown> {
  const { p_charge_id: id, p_account_generation: generation, p_ct: ct } = args;
  const held = stored.get(id);
  switch (name) {
    case "get_my_pix":
      await pixReads.shift();
      return { ct: ownPixCt };
    case "record_vendor_charge": {
      const refusal = refusals.shift();
      if (refusal !== undefined) throw new RequestError(refusal);
      if (held !== undefined && held.ct !== ct) throw new RequestError("invalid_argument");
      if (cancelled.has(id)) throw new RequestError("charge_cancelled");
      const charge: ChargeWire = held ?? {
        id,
        userId: ME,
        generation,
        ct,
        status: "pending",
        createdAt: "2026-12-27T13:15:22.000000Z",
        confirmedAt: null,
      };
      stored.set(id, charge);
      const answer = answers.shift();
      return answer === undefined ? charge : answer(charge);
    }
    case "confirm_vendor_charge": {
      if (held === undefined) throw new RequestError("charge_not_found");
      if (cancelled.has(id)) throw new RequestError("charge_cancelled");
      const received: ChargeWire = { ...held, status: "received", confirmedAt: "2026-12-27T13:20:09.000000Z" };
      stored.set(id, received);
      return received;
    }
    case "get_vendor_charges": {
      const charges = [...stored.values()].filter((charge) => !cancelled.has(charge.id));
      return {
        charges,
        nextCursor: null,
        complete: true,
        total: charges.length,
        receivedCount: charges.filter(({ status }) => status === "received").length,
      };
    }
    case "get_vendor_charges_today":
      return { charges: [], nextCursor: null, complete: true };
    default:
      throw new RequestError("unknown", { message: `unexpected rpc: ${name}` });
  }
}

function storedValues(): Promise<ChargeV1[]> {
  return Promise.all(
    [...stored.values()].map(({ id, generation, ct }) => openCharge({ account, id, generation, ct: fromPgBytea(ct) })),
  );
}

const press = async (user: UserEvent, name: string) =>
  user.click(await screen.findByRole("button", { name }, PATIENCE));

async function charge(user: UserEvent, amount: string, description: string): Promise<void> {
  await press(user, "Cobrar rápido");
  await user.type(await screen.findByRole("textbox", { name: "Valor da cobrança" }, PATIENCE), amount);
  await user.type(screen.getByRole("textbox", { name: "Descrição (opcional)" }), description);
  await press(user, "Gerar QR");
}

async function closeFailedCharge(user: UserEvent): Promise<void> {
  expect(await screen.findByText(RECORD_FAILED, {}, PATIENCE)).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await press(user, "Descartar");
  await waitFor(() => expect(screen.queryByTestId("quick-charge-modal")).not.toBeInTheDocument(), PATIENCE);
}

async function holdAccount(opened: UnlockedAccount | null): Promise<void> {
  if (opened === null) throw new Error("the local account did not open");
  account = opened;
  ownPixCt = toPgBytea(await sealOwnPix(account, { v: 1, type: "email", key: "zuleide@example.com" }));
}

async function replaceAccountKeys(vendorSeed: Uint8Array): Promise<void> {
  const { identity, encryption } = await makeKeys();
  await saveAccountBundle({
    userId: ME,
    generation: 2,
    bundle: accountBundleBytes(ME, 2, identity.privatePkcs8, encryption.privatePkcs8, vendorSeed),
  });
  const opened = await loadAccount(ME);
  await holdAccount(opened);
  act(() => useKeyStore.getState().setAccount(account));
}

async function received(user: UserEvent): Promise<void> {
  await press(user, "Já recebi");
  expect(await screen.findByRole("heading", { name: "Pagamento recebido" }, PATIENCE)).toBeInTheDocument();
}

async function retryWhileTheFirstAnswerIsLost(user: UserEvent): Promise<void> {
  const firstAnswer = Promise.withResolvers<void>();
  const secondPixRead = Promise.withResolvers<void>();
  answers.unshift(() => firstAnswer.promise.then(lost));
  render(<ChargeHistoryList />);
  await charge(user, "131,52", "Bolo de rolo");
  expect(await screen.findByText("Registrando cobrança…", {}, PATIENCE)).toBeInTheDocument();
  pixReads = [secondPixRead.promise];
  await press(user, "Alterar valor");
  await press(user, "Gerar QR");
  await act(async () => firstAnswer.resolve());
  await act(async () => secondPixRead.resolve());
}

beforeEach(async () => {
  await resetKeysTest();
  await openLocalAccount();
  await holdAccount(useKeyStore.getState().account);
  stored = new Map();
  cancelled = new Set();
  answers = [];
  pixReads = [];
  refusals = [];
  clearPendingChargeCancellations();
  useAppStore.getState().reset();
  useAppStore.setState({
    hydrated: true,
    me: zuleide,
    ownPix: { kind: "ready", type: "email", hint: "z**@example.com" },
  });
  vi.mocked(rpc).mockImplementation(async (name, args, decode) => {
    const decoded = decode(await serve(name, args as ChargeArgs));
    if (!decoded.ok) throw new RequestError("invalid_wire");
    return decoded.value;
  });
  vi.mocked(rpcVoid).mockImplementation(async (name, args) => {
    if (name !== "cancel_vendor_charge") return;
    cancelled.add((args as ChargeArgs).p_charge_id);
  });
});

describe("a quick charge the server stored without its answer arriving", () => {
  it.each([
    { screenName: "Início", Screen: DashboardContent },
    { screenName: "Cobranças", Screen: ChargeHistoryList },
  ])("is not stored again when the person closes the form and charges the same in $screenName", async ({ Screen }) => {
    answers = [lost];
    const user = userEvent.setup();
    render(<Screen />);
    await charge(user, "131,52", "Bolo de rolo");
    await closeFailedCharge(user);
    expect(await storedValues()).toEqual([BOLO]);

    await charge(user, "131,52", "Bolo de rolo");
    expect(await screen.findByRole("img", { name: /^QR Pix de R\$\s131,52$/ }, PATIENCE)).toBeInTheDocument();
    expect(await storedValues()).toEqual([BOLO]);

    await received(user);
    cleanup();
    render(<ChargeHistoryList />);
    expect(await screen.findByText("1 recebida de 1 cobrança", {}, PATIENCE)).toBeInTheDocument();
    expect(screen.queryByText("Pendente")).not.toBeInTheDocument();
  });

  it("is not stored again when the session expires between the lost answer and the last try", async () => {
    answers = [lost];
    const user = userEvent.setup();
    render(<ChargeHistoryList />);
    await charge(user, "131,52", "Bolo de rolo");
    expect(await screen.findByText(RECORD_FAILED, {}, PATIENCE)).toBeInTheDocument();
    refusals = ["unauthenticated"];
    await press(user, "Tentar de novo");
    await waitFor(() => expect(refusals).toEqual([]), PATIENCE);
    await closeFailedCharge(user);

    await charge(user, "131,52", "Bolo de rolo");
    expect(await screen.findByRole("img", { name: /^QR Pix de R\$\s131,52$/ }, PATIENCE)).toBeInTheDocument();
    expect(await storedValues()).toEqual([BOLO]);
  });

  it("does not stand in for a charge of another amount", async () => {
    answers = [lost];
    const user = userEvent.setup();
    render(<ChargeHistoryList />);
    await charge(user, "131,52", "Bolo de rolo");
    await closeFailedCharge(user);

    await charge(user, "20,90", "Bolo de rolo");
    expect(await screen.findByRole("img", { name: /^QR Pix de R\$\s20,90$/ }, PATIENCE)).toBeInTheDocument();
    expect(await storedValues()).toEqual([BOLO, { v: 1, amountCents: 2_090, description: "Bolo de rolo" }]);
  });

  it("does not stand in for a charge made after the account got new keys", async () => {
    answers = [lost];
    const user = userEvent.setup();
    render(<ChargeHistoryList />);
    await charge(user, "131,52", "Bolo de rolo");
    await closeFailedCharge(user);
    await replaceAccountKeys(new Uint8Array(32).fill(9));

    await charge(user, "131,52", "Bolo de rolo");
    expect(await screen.findByRole("img", { name: /^QR Pix de R\$\s131,52$/ }, PATIENCE)).toBeInTheDocument();
    expect([...stored.values()].map(({ generation }) => generation)).toEqual([1, 2]);
  });

  it("is not stored again when another phone is disconnected before trying again", async () => {
    answers = [lost];
    const user = userEvent.setup();
    render(<ChargeHistoryList />);
    await charge(user, "131,52", "Bolo de rolo");
    expect(await screen.findByText(RECORD_FAILED, {}, PATIENCE)).toBeInTheDocument();
    await replaceAccountKeys(VENDOR_SEED);

    await press(user, "Tentar de novo");
    expect(await screen.findByRole("img", { name: /^QR Pix de R\$\s131,52$/ }, PATIENCE)).toBeInTheDocument();
    expect(await storedValues()).toEqual([BOLO]);
  });

  it("is not stored again when the form was opened again and another phone is disconnected after that", async () => {
    answers = [lost, lost];
    const user = userEvent.setup();
    render(<ChargeHistoryList />);
    await charge(user, "131,52", "Bolo de rolo");
    await closeFailedCharge(user);
    await charge(user, "131,52", "Bolo de rolo");
    expect(await screen.findByText(RECORD_FAILED, {}, PATIENCE)).toBeInTheDocument();
    await replaceAccountKeys(VENDOR_SEED);

    await press(user, "Tentar de novo");
    expect(await screen.findByRole("img", { name: /^QR Pix de R\$\s131,52$/ }, PATIENCE)).toBeInTheDocument();
    expect(await storedValues()).toEqual([BOLO]);
  });

  it("is not carried into the next sign-in when the person signs out before its answer is lost", async () => {
    const answer = Promise.withResolvers<void>();
    answers = [() => answer.promise.then(lost)];
    const user = userEvent.setup();
    render(<DashboardContent />);
    await charge(user, "131,52", "Bolo de rolo");
    expect(await screen.findByText("Registrando cobrança…", {}, PATIENCE)).toBeInTheDocument();
    cleanup();
    startNewSession();
    clearPendingChargeCancellations();
    await act(async () => answer.resolve());

    render(<DashboardContent />);
    await charge(user, "131,52", "Bolo de rolo");
    expect(await screen.findByRole("img", { name: /^QR Pix de R\$\s131,52$/ }, PATIENCE)).toBeInTheDocument();
    expect(await storedValues()).toEqual([BOLO, BOLO]);
  });

  it("can be charged once more after the attempt that took its place was given up", async () => {
    const user = userEvent.setup();
    await retryWhileTheFirstAnswerIsLost(user);
    expect(await screen.findByRole("img", { name: /^QR Pix de R\$\s131,52$/ }, PATIENCE)).toBeInTheDocument();
    expect(await storedValues()).toEqual([BOLO]);

    await press(user, "Alterar valor");
    await press(user, "Gerar QR");
    expect(await screen.findByRole("img", { name: /^QR Pix de R\$\s131,52$/ }, PATIENCE)).toBeInTheDocument();
    await received(user);
    expect(await storedValues()).toEqual([BOLO, BOLO]);
    expect([...cancelled]).toEqual([[...stored.keys()][0]]);
  });

  it("is not shared by two attempts, so giving one up does not cancel the other", async () => {
    const secondAnswer = Promise.withResolvers<void>();
    answers = [(second) => secondAnswer.promise.then(() => second)];
    const user = userEvent.setup();
    await retryWhileTheFirstAnswerIsLost(user);
    expect(await screen.findByText("Registrando cobrança…", {}, PATIENCE)).toBeInTheDocument();
    await waitFor(() => expect(answers).toEqual([]), PATIENCE);

    await press(user, "Alterar valor");
    await press(user, "Gerar QR");
    expect(await screen.findByRole("img", { name: /^QR Pix de R\$\s131,52$/ }, PATIENCE)).toBeInTheDocument();
    secondAnswer.resolve();
    await waitFor(() => expect(cancelled.size).toBe(1), PATIENCE);
    await received(user);
  });
});

it("leaves a new charge alone when the abandoned one before it is answered late and cancelled", async () => {
  const late = Promise.withResolvers<void>();
  answers = [(first) => late.promise.then(() => first)];
  const user = userEvent.setup();
  render(<ChargeHistoryList />);
  await charge(user, "131,52", "Bolo de rolo");
  expect(await screen.findByText("Registrando cobrança…", {}, PATIENCE)).toBeInTheDocument();
  await press(user, "Alterar valor");
  await press(user, "Gerar QR");
  expect(await screen.findByRole("img", { name: /^QR Pix de R\$\s131,52$/ }, PATIENCE)).toBeInTheDocument();
  const [first, second] = [...stored.keys()];

  late.resolve();
  await waitFor(() => expect([...cancelled]).toEqual([first]), PATIENCE);
  await received(user);
  expect(stored.get(second)?.status).toBe("received");
});
