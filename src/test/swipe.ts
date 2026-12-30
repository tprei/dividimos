import { act, createEvent, fireEvent } from "@testing-library/react";

const frame = () => new Promise((resolve) => setTimeout(resolve, 20));

interface Swipe {
  /** Travel in pixels: negative goes left. */
  x: number;
  y?: number;
  pointerType?: "touch" | "mouse";
  /** The browser took the touch over instead of the finger lifting. */
  cancelled?: boolean;
}

/** Drags across `target` with real pointer events, a frame apart so the pan recognizer sees each one. */
export async function swipe(
  target: Element,
  { x, y = 0, pointerType = "touch", cancelled = false }: Swipe,
): Promise<void> {
  const fire = (type: "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel", progress: number) => {
    const event = createEvent[type](target, { isPrimary: true, pointerId: 1, pointerType, button: 0 });
    // happy-dom leaves the page position out, and the recognizer reads nothing else.
    Object.defineProperties(event, { pageX: { value: 200 + x * progress }, pageY: { value: 200 + y * progress } });
    fireEvent(target, event);
  };
  await act(async () => {
    fire("pointerDown", 0);
    await frame();
    for (const progress of [0.25, 0.5, 0.75, 1]) {
      fire("pointerMove", progress);
      await frame();
    }
    fire(cancelled ? "pointerCancel" : "pointerUp", 1);
    await frame();
  });
}
