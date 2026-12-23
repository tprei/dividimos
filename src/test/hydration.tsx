import { act, type ReactElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { useReducedMotion } from "framer-motion";
import { vi } from "vitest";
import { MotionProvider } from "@/components/motion-provider";

function withMotionProvider(tree: ReactElement) {
  return <MotionProvider>{tree}</MotionProvider>;
}

export async function collectReducedMotionHydrationErrors(
  renderTree: () => ReactElement,
): Promise<string[]> {
  vi.mocked(useReducedMotion).mockReturnValue(null);
  const serverHtml = renderToString(withMotionProvider(renderTree()));

  vi.mocked(useReducedMotion).mockReturnValue(true);
  const container = document.createElement("div");
  container.innerHTML = serverHtml;
  document.body.append(container);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const root = await act(async () => hydrateRoot(container, withMotionProvider(renderTree())));
    const messages = consoleError.mock.calls.map((args) => args.map(String).join(" "));
    act(() => root.unmount());
    return messages.filter((message) => /hydrat/i.test(message));
  } finally {
    consoleError.mockRestore();
    vi.unstubAllGlobals();
    container.remove();
  }
}
