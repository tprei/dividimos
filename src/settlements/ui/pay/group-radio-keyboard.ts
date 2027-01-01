import type { KeyboardEvent } from "react";

/** WAI-ARIA radio pattern movements; every key wraps around the group. */
const RADIO_MOVES: Record<string, (index: number, count: number) => number> = {
  ArrowRight: (index, count) => (index + 1) % count,
  ArrowDown: (index, count) => (index + 1) % count,
  ArrowLeft: (index, count) => (index - 1 + count) % count,
  ArrowUp: (index, count) => (index - 1 + count) % count,
  Home: () => 0,
  End: (_, count) => count - 1,
};

/**
 * Roving-tabindex keyboard support for a radio group: arrows and Home/End
 * select the neighbouring radio and move focus to it.
 */
export function handleRadioNav(event: KeyboardEvent<HTMLButtonElement>, onPick: (index: number) => void) {
  const move = RADIO_MOVES[event.key];
  if (!move) return;
  const group = event.currentTarget.closest<HTMLElement>('[role="radiogroup"]');
  if (!group) return;
  const radios = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]:not([aria-disabled="true"])'));
  const current = radios.indexOf(event.currentTarget);
  if (current < 0) return;
  event.preventDefault();
  const nextIndex = move(current, radios.length);
  const next = radios.at(nextIndex);
  if (!next) return;
  next.focus();
  onPick(nextIndex);
}
