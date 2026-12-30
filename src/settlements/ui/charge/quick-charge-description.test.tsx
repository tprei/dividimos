import { resetKeysTest, useLocalAccount as openLocalAccount } from "@/test/keys-test-support";
import { render, screen } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useKeyStore } from "@/keys/application/keys-store";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import type { Me } from "@/people/domain/person";
import { type ChargeV1, openCharge } from "@/settlements/infrastructure/charge-format";
import type { ChargeWire } from "@/settlements/infrastructure/charge-wire";
import { sealOwnPix } from "@/settlements/infrastructure/pix-key-format";
import { rpc } from "@/shared/backend/rpc";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { ME } from "@/test/keys-test-fixtures";
import { QuickChargeModal } from "./quick-charge-modal";

const RECORD_FAILED = "Não deu para registrar a cobrança.";

const dirce: Me = {
  id: ME,
  handle: "dirce.amaral",
  name: "Dirce Amaral",
  avatarUrl: null,
  isBot: false,
  email: "dirce@example.com",
  onboarded: true,
  notificationPreferences: {},
};

type ChargeArgs = { p_charge_id: string; p_account_generation: number; p_ct: string };

let account: UnlockedAccount;
let ownPixCt: string;
let stored: Map<string, ChargeWire>;
let recordAnswersToLose: number;

function serve(name: string, args: ChargeArgs): unknown {
  const { p_charge_id: id, p_account_generation: generation, p_ct: ct } = args;
  const held = stored.get(id);
  switch (name) {
    case "get_my_pix":
      return { ct: ownPixCt };
    case "record_vendor_charge": {
      if (held !== undefined && held.ct !== ct) throw new RequestError("invalid_argument");
      const charge: ChargeWire = held ?? {
        id,
        userId: ME,
        generation,
        ct,
        status: "pending",
        createdAt: "2026-12-26T22:31:08.000000Z",
        confirmedAt: null,
      };
      stored.set(id, charge);
      if (recordAnswersToLose > 0) {
        recordAnswersToLose -= 1;
        throw new RequestError("network");
      }
      return charge;
    }
    case "confirm_vendor_charge": {
      if (held === undefined) throw new RequestError("charge_not_found");
      const received: ChargeWire = { ...held, status: "received", confirmedAt: "2026-12-26T22:33:40.000000Z" };
      stored.set(id, received);
      return received;
    }
    case "get_vendor_charges":
      return {
        charges: [...stored.values()],
        nextCursor: null,
        complete: true,
        total: stored.size,
        receivedCount: [...stored.values()].filter(({ status }) => status === "received").length,
      };
    case "get_vendor_charges_today":
      return { charges: [], nextCursor: null, complete: true };
    default:
      throw new Error(`unexpected rpc: ${name}`);
  }
}

function storedValues(): Promise<ChargeV1[]> {
  return Promise.all(
    [...stored.values()].map(({ id, generation, ct }) => openCharge({ account, id, generation, ct: fromPgBytea(ct) })),
  );
}

async function openForm(): Promise<UserEvent> {
  const user = userEvent.setup();
  render(<QuickChargeModal anchor={null} onClose={vi.fn()} />);
  await user.type(screen.getByRole("textbox", { name: "Valor da cobrança" }), "43,22");
  return user;
}

const description = () => screen.getByRole("textbox", { name: "Descrição (opcional)" });
const generate = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Gerar QR" }));
const qrCode = () => screen.findByRole("img", { name: /^QR Pix de R\$\s*43,22$/ });

beforeEach(async () => {
  await resetKeysTest();
  await openLocalAccount();
  const opened = useKeyStore.getState().account;
  if (opened === null) throw new Error("the local account did not open");
  account = opened;
  ownPixCt = toPgBytea(await sealOwnPix(account, { v: 1, type: "email", key: "dirce@example.com" }));
  stored = new Map();
  recordAnswersToLose = 0;
  useAppStore.getState().reset();
  useAppStore.setState({ hydrated: true, me: dirce });
  vi.mocked(rpc).mockImplementation(async (name, args, decode) => {
    const decoded = decode(serve(name, args as ChargeArgs));
    if (!decoded.ok) throw new RequestError("invalid_wire");
    return decoded.value;
  });
});

describe("the description of a quick charge", () => {
  it("records the charge when the phone keyboard leaves a space after the last word", async () => {
    const user = await openForm();
    await user.type(description(), "Tapioca da feira ");
    await generate(user);

    expect(await qrCode()).toBeInTheDocument();
    expect(screen.queryByText(RECORD_FAILED)).not.toBeInTheDocument();
    expect(await storedValues()).toEqual([{ v: 1, amountCents: 4322, description: "Tapioca da feira" }]);

    await user.click(screen.getByRole("button", { name: "Já recebi" }));
    expect(await screen.findByRole("heading", { name: "Pagamento recebido" })).toBeInTheDocument();
    expect([...stored.values()].map(({ status }) => status)).toEqual(["received"]);
  });

  it("records a charge without a description when only spaces were typed", async () => {
    const user = await openForm();
    await user.type(description(), "  ");
    await generate(user);

    expect(await qrCode()).toBeInTheDocument();
    expect(await storedValues()).toEqual([{ v: 1, amountCents: 4322, description: null }]);
  });

  it("stores one charge when its answer was lost and only a space was added before trying again", async () => {
    recordAnswersToLose = 1;
    const user = await openForm();
    await user.type(description(), "Tapioca da feira");
    await generate(user);
    expect(await screen.findByText(RECORD_FAILED)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Alterar valor" }));
    await user.type(description(), " ");
    await generate(user);

    expect(await qrCode()).toBeInTheDocument();
    expect(await storedValues()).toEqual([{ v: 1, amountCents: 4322, description: "Tapioca da feira" }]);
  });
});
