import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PickTarget } from "@/rooms/domain/pick-line";
import { useFaceFlights } from "@/rooms/ui/board/face-flights";

type Follow = (lineId: string, people: PickTarget, act: () => void) => void;

const FLIGHT_MS = 320;
const flights: { currentTime: number }[] = [];
const hidden: { seat: string | undefined; duration: number }[] = [];

function animate(this: HTMLElement, frames: Keyframe[], { duration }: { duration: number }) {
  if (!(duration >= 0)) throw new TypeError("Type error");
  if (frames.length === 2) hidden.push({ seat: this.dataset.seat, duration });
  const animation = {
    currentTime: 0,
    effect: { getComputedTiming: () => ({ endTime: duration }) },
    finished: Promise.resolve(),
    finish: () => undefined,
  };
  if (frames.length > 2) flights.push(animation);
  return animation;
}

function Board({ held, seat, onReady }: { held: boolean; seat: string; onReady: (follow: Follow) => void }) {
  const { attachBoard, attachLayer, follow } = useFaceFlights();
  onReady(follow);
  return (
    <div>
      <div ref={attachBoard}>
        <div data-line="beer">
          <div data-spot="1" data-holders={held ? "bia" : ""}>
            {held && <span key={seat} data-face="bia" data-seat={seat} />}
          </div>
        </div>
        <div data-rail-window="">
          <span data-rail-face="bia" />
        </div>
      </div>
      <div ref={attachLayer} />
    </div>
  );
}

function flyTo(seat: string) {
  const onReady = vi.fn<(follow: Follow) => void>();
  const { container, rerender } = render(<Board held={false} seat={seat} onReady={onReady} />);
  const show = (at: string) => rerender(<Board held seat={at} onReady={onReady} />);
  const [follow] = onReady.mock.calls[0];
  act(() => follow("beer", ["bia"], () => show(seat)));
  return { container, show };
}

describe("useFaceFlights", () => {
  beforeEach(() => {
    flights.length = 0;
    hidden.length = 0;
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    Object.defineProperty(Element.prototype, "animate", { configurable: true, writable: true, value: animate });
    Object.defineProperty(Element.prototype, "getAnimations", { configurable: true, writable: true, value: () => [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(Element.prototype, "animate");
    Reflect.deleteProperty(Element.prototype, "getAnimations");
  });

  it("hides the new seat for the rest of a flight when the seat changes on the way", () => {
    const { show } = flyTo("first");
    expect(flights).toHaveLength(1);

    flights[0].currentTime = 200;
    show("second");

    expect(hidden).toEqual([
      { seat: "first", duration: FLIGHT_MS },
      { seat: "second", duration: 120 },
    ]);
  });

  it("keeps the board up when the seat changes just after the face landed", () => {
    const { container, show } = flyTo("first");

    flights[0].currentTime = 320.4;
    show("second");

    expect(container.querySelector("[data-spot] [data-seat='second']")).not.toBeNull();
    expect(hidden).toEqual([{ seat: "first", duration: FLIGHT_MS }]);
  });
});
