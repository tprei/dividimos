export const ROOM_NUMBER_LENGTH = 4;
const ROOM_NUMBER = /^\d{4}$/;

export function digitsOf(text: string): string {
  return text.replace(/\D+/g, "");
}

export function isRoomNumber(digits: string): boolean {
  return ROOM_NUMBER.test(digits);
}

/** Draws a number. `pick(count)` returns a random index below `count`. */
export function drawRoomNumber(pick: (count: number) => number): string {
  return String(pick(10 ** ROOM_NUMBER_LENGTH)).padStart(ROOM_NUMBER_LENGTH, "0");
}

/** What tells someone they typed the right number, before they join. */
export interface RoomBillName {
  title: string;
  host: string;
}
