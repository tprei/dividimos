import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UnsupportedDeviceScreen } from "./unsupported-device-screen";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function setUserAgent(userAgent: string) {
  Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });
}

function androidUserAgent(version: string): string {
  return `Mozilla/5.0 (Linux; Android ${version}; SM-G960F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36`;
}

describe("UnsupportedDeviceScreen", () => {
  const originalUserAgent = navigator.userAgent;

  afterEach(() => {
    setUserAgent(originalUserAgent);
  });

  it("shows every failed check on one support line", () => {
    render(
      <UnsupportedDeviceScreen
        platform="ios"
        failures={[
          { reason: "ed25519", detail: "sign: OperationError: boom" },
          { reason: "indexeddb", detail: "timeout 2000ms" },
        ]}
        retrying={false} onRetry={vi.fn()}
      />,
    );

    expect(
      screen.getByText(
        "Código para o suporte: ed25519 (sign: OperationError: boom); indexeddb (timeout 2000ms)",
      ),
    ).toBeInTheDocument();
  });

  it("omits the support line when no check failed", () => {
    render(<UnsupportedDeviceScreen platform="web" failures={[]} retrying={false} onRetry={vi.fn()} />);

    expect(screen.queryByText(/Código para o suporte/)).not.toBeInTheDocument();
  });

  it("tells an Android 7 phone that no update fixes it and keeps the support code", () => {
    setUserAgent(androidUserAgent("7.1.2"));
    render(
      <UnsupportedDeviceScreen
        platform="android"
        failures={[{ reason: "ed25519", detail: "sign: OperationError: boom" }]}
        retrying={false} onRetry={vi.fn()}
      />,
    );

    expect(screen.getByText("Seu Android é antigo demais")).toBeInTheDocument();
    expect(screen.getByText(/Android 8 ou mais novo/)).toBeInTheDocument();
    expect(screen.queryByText(/atualiz/i)).not.toBeInTheDocument();
    expect(
      screen.getByText("Código para o suporte: ed25519 (sign: OperationError: boom)"),
    ).toBeInTheDocument();
  });

  it("gives a browser on Android 7 the same honest message", () => {
    setUserAgent(androidUserAgent("7.1.2"));
    render(<UnsupportedDeviceScreen platform="web" failures={[]} retrying={false} onRetry={vi.fn()} />);

    expect(screen.getByText("Seu Android é antigo demais")).toBeInTheDocument();
    expect(screen.queryByText(/atualiz/i)).not.toBeInTheDocument();
  });

  it.each(["8.1.0", "9"])("keeps the Chrome update instruction on Android %s", (version) => {
    setUserAgent(androidUserAgent(version));
    render(<UnsupportedDeviceScreen platform="android" failures={[]} retrying={false} onRetry={vi.fn()} />);

    expect(screen.getByText("Atualize o Chrome")).toBeInTheDocument();
    expect(screen.getByText("Os dois se atualizam pela Play Store.")).toBeInTheDocument();
  });

  it("keeps the iOS update instruction", () => {
    setUserAgent(IPHONE_UA);
    render(<UnsupportedDeviceScreen platform="ios" failures={[]} retrying={false} onRetry={vi.fn()} />);

    expect(screen.getByText("Atualize o iOS")).toBeInTheDocument();
    expect(screen.getByText(/iOS 18\.4/)).toBeInTheDocument();
  });

  it("points an iOS engine without Promise.withResolvers to the update and shows the reason", () => {
    setUserAgent(IPHONE_UA);
    render(
      <UnsupportedDeviceScreen
        platform="ios"
        failures={[{ reason: "promise-with-resolvers", detail: "undefined" }]}
        retrying={false} onRetry={vi.fn()}
      />,
    );

    expect(screen.getByText("Atualize o iOS")).toBeInTheDocument();
    expect(
      screen.getByText("Código para o suporte: promise-with-resolvers (undefined)"),
    ).toBeInTheDocument();
  });
});
