"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
} from "react";

export const HOLD_MS = 400;

const HOLD_SLOP_PX = 10;

export interface HoldActions {
  onHold: () => void;
  onSlide: (x: number, y: number) => void;
  onRelease: (x: number, y: number) => void;
  onCancel: () => void;
}

export interface HoldHandlers {
  onPointerDown: (event: ReactPointerEvent) => void;
  onTouchEnd: (event: ReactTouchEvent) => void;
}

function swallowClickOfThisRelease() {
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener("click", swallow, true);
  setTimeout(() => window.removeEventListener("click", swallow, true));
}

export function useHold(actions: HoldActions): HoldHandlers {
  const latest = useRef(actions);
  const held = useRef(false);
  const detach = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    latest.current = actions;
  });

  const stop = useCallback(() => {
    detach.current?.();
    detach.current = null;
  }, []);

  useEffect(() => stop, [stop]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent) => {
      stop();
      if (!event.isPrimary || event.button !== 0 || event.ctrlKey) return;
      held.current = false;
      const { pointerId, clientX, clientY } = event;

      const timer = setTimeout(() => {
        held.current = true;
        latest.current.onHold();
      }, HOLD_MS);

      const cancel = () => {
        stop();
        if (held.current) latest.current.onCancel();
      };
      const onMove = (moved: PointerEvent) => {
        if (moved.pointerId !== pointerId) return;
        if (held.current) latest.current.onSlide(moved.clientX, moved.clientY);
        else if (Math.hypot(moved.clientX - clientX, moved.clientY - clientY) > HOLD_SLOP_PX) stop();
      };
      const onUp = (released: PointerEvent) => {
        if (released.pointerId !== pointerId) return;
        stop();
        if (!held.current) return;
        latest.current.onRelease(released.clientX, released.clientY);
        swallowClickOfThisRelease();
      };
      const onOtherFinger = (pressed: PointerEvent) => {
        if (pressed.pointerId !== pointerId) cancel();
      };
      const onScroll = () => {
        if (!held.current) stop();
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", cancel);
      window.addEventListener("pointerdown", onOtherFinger, true);
      window.addEventListener("scroll", onScroll, true);
      detach.current = () => {
        clearTimeout(timer);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", cancel);
        window.removeEventListener("pointerdown", onOtherFinger, true);
        window.removeEventListener("scroll", onScroll, true);
      };
    },
    [stop],
  );

  const onTouchEnd = useCallback((event: ReactTouchEvent) => {
    if (held.current && event.cancelable) event.preventDefault();
  }, []);

  return { onPointerDown, onTouchEnd };
}
