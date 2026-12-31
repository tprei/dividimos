import { act, fireEvent } from "@testing-library/react";

/** Drags a finger down from `target` by `travel` pixels and lifts it. */
export async function pull(target: Element, travel: number): Promise<void> {
  fireEvent.touchStart(target, { touches: [{ identifier: 1, clientX: 100, clientY: 100 }] });
  fireEvent.touchMove(target, { touches: [{ identifier: 1, clientX: 100, clientY: 100 + travel }] });
  await act(async () => {
    fireEvent.touchEnd(target);
  });
}
