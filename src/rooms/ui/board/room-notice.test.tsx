import { act, fireEvent, render, screen } from "@testing-library/react";
import { Hash } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomNotice } from "./room-notice";

describe("RoomNotice", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("finishes after its duration", () => {
    const onDone = vi.fn();
    render(
      <RoomNotice icon={<Hash />} durationMs={4000} onDone={onDone}>
        Porção de camarão virou por unidade
      </RoomNotice>,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Porção de camarão virou por unidade");
    act(() => vi.advanceTimersByTime(3999));
    expect(onDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("stays paused until both hover and touch have ended", () => {
    const onDone = vi.fn();
    render(
      <RoomNotice icon={<Hash />} durationMs={4000} onDone={onDone}>
        Porção de camarão virou por unidade
      </RoomNotice>,
    );
    const message = screen.getByRole("status");

    act(() => vi.advanceTimersByTime(1000));
    fireEvent.pointerOver(message, { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(5000));
    expect(onDone).not.toHaveBeenCalled();

    fireEvent.touchStart(message);
    fireEvent.pointerOut(message, { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(5000));
    expect(onDone).not.toHaveBeenCalled();

    fireEvent.touchEnd(message, { targetTouches: [] });
    act(() => vi.advanceTimersByTime(2999));
    expect(onDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
