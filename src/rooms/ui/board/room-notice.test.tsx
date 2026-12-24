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

  it("holds while focused and resumes with the time that was left", () => {
    const onDone = vi.fn();
    render(
      <RoomNotice icon={<Hash />} durationMs={8000} onDone={onDone} actionLabel="Desfazer" onAction={vi.fn()}>
        Porção de camarão virou por unidade
      </RoomNotice>,
    );
    const undo = screen.getByRole("button", { name: "Desfazer" });

    act(() => vi.advanceTimersByTime(5000));
    act(() => undo.focus());
    act(() => vi.advanceTimersByTime(20_000));
    expect(onDone).not.toHaveBeenCalled();

    act(() => undo.blur());
    act(() => vi.advanceTimersByTime(2999));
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
    act(() => vi.advanceTimersByTime(3000));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("runs the action when it is pressed", () => {
    const onAction = vi.fn();
    render(
      <RoomNotice icon={<Hash />} durationMs={8000} onDone={vi.fn()} actionLabel="Desfazer" onAction={onAction}>
        Porção de camarão virou por unidade
      </RoomNotice>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Desfazer" }));

    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("keeps the notice up while its action is pending and finishes once the action settles", () => {
    const onDone = vi.fn();
    const { rerender } = render(
      <RoomNotice icon={<Hash />} durationMs={4000} onDone={onDone} actionLabel="Desfazer" onAction={vi.fn()} actionPending>
        Porção de camarão virou por unidade
      </RoomNotice>,
    );

    act(() => vi.advanceTimersByTime(10_000));
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Desfazer" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Desfazer" })).toHaveAttribute("aria-busy", "true");

    rerender(
      <RoomNotice icon={<Hash />} durationMs={4000} onDone={onDone} actionLabel="Desfazer" onAction={vi.fn()}>
        Porção de camarão virou por unidade
      </RoomNotice>,
    );
    act(() => vi.advanceTimersByTime(3999));
    expect(onDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
