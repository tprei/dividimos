import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { UnsupportedDeviceScreen } from "./unsupported-device-screen";

describe("UnsupportedDeviceScreen", () => {
  it("shows every failed check on one support line", () => {
    render(
      <UnsupportedDeviceScreen
        platform="ios"
        failures={[
          { reason: "ed25519", detail: "sign: OperationError: boom" },
          { reason: "indexeddb", detail: "timeout 2000ms" },
        ]}
        onRetry={vi.fn()}
      />,
    );

    expect(
      screen.getByText(
        "Código para o suporte: ed25519 (sign: OperationError: boom); indexeddb (timeout 2000ms)",
      ),
    ).toBeInTheDocument();
  });

  it("omits the support line when no check failed", () => {
    render(<UnsupportedDeviceScreen platform="web" failures={[]} onRetry={vi.fn()} />);

    expect(screen.queryByText(/Código para o suporte/)).not.toBeInTheDocument();
  });
});
