import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  redirect: vi.fn((destination: string) => {
    throw new Error(`REDIRECT:${destination}`);
  }),
}));

vi.mock("@/shared/backend/maintenance-gate", () => ({ evaluateServerFinancialGate: mocks.gate }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/shell/ui/enter-room/enter-room-page", () => ({ EnterRoomPage: () => <div data-enter="" /> }));

import EnterRoomRoute from "./page";

beforeEach(() => {
  mocks.gate.mockReset().mockReturnValue({ compatible: true });
});

it("lets anyone in", () => {
  expect(renderToStaticMarkup(<EnterRoomRoute />)).toContain("data-enter");
});

it("sends everyone to maintenance while the financial gate is closed", () => {
  mocks.gate.mockReturnValue({ compatible: false, issue: { code: "schema_outdated" } });

  expect(() => EnterRoomRoute()).toThrow("REDIRECT:/manutencao?reason=schema_outdated");
});
