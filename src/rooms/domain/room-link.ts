import { isAcceptedAppOrigin, PRODUCTION_CLAIM_ORIGIN } from "@/groups/domain/claim-link";
import { parseRoomLinkFragment } from "@/rooms/infrastructure/room-key";

const ROOM_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ROOM_PATH_RE =
  /^\/room\/([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const WHITESPACE_RE = /\s/;

export interface AssignmentRoomQrResult {
  roomId: string;
  fragment: string;
  url: string;
}

function isRoomFragment(roomId: string, fragment: string): boolean {
  return !fragment.startsWith("#") && readAssignmentRoomFragment(roomId, fragment) !== null;
}

export function buildAssignmentRoomUrl(
  roomId: string,
  fragment: string
): string {
  if (!isRoomFragment(roomId, fragment)) {
    throw new Error("Invalid assignment room URL input");
  }

  const origin =
    process.env.NODE_ENV === "production"
      ? PRODUCTION_CLAIM_ORIGIN
      : window.location.origin;
  return `${origin}/room/${roomId.toLowerCase()}#${fragment}`;
}

// The room page reads the URL the browser already opened, so the accepted-origin
// rule for scanned payloads does not apply: any host serving this app may hand a
// guest an invite fragment.
export function readAssignmentRoomFragment(
  roomId: string, hash: string,
): { joinToken: string; roomKey: Uint8Array } | null {
  if (!ROOM_ID_RE.test(roomId)) return null;
  try {
    return parseRoomLinkFragment(hash.startsWith("#") ? hash.slice(1) : hash);
  } catch {
    return null;
  }
}

export function assignmentRoomPath(pathname: string): string | null {
  const roomId = ROOM_PATH_RE.exec(pathname)?.[1];
  return roomId ? `/room/${roomId.toLowerCase()}` : null;
}

export function parseAssignmentRoomQrCode(
  value: string
): AssignmentRoomQrResult | null {
  if (WHITESPACE_RE.test(value)) return null;

  let parsed: URL;
  try {
    parsed = new URL(value, PRODUCTION_CLAIM_ORIGIN);
  } catch {
    return null;
  }

  if (parsed.username !== "" || parsed.password !== "") return null;
  if (parsed.search !== "") return null;
  if (!isAcceptedAppOrigin(parsed.origin)) return null;

  const pathMatch = ROOM_PATH_RE.exec(parsed.pathname);
  if (!pathMatch || !parsed.hash.startsWith("#")) return null;

  const roomId = pathMatch[1]?.toLowerCase();
  const fragment = parsed.hash.slice(1);
  if (!roomId || !isRoomFragment(roomId, fragment)) return null;

  return {
    roomId,
    fragment,
    url: `/room/${roomId}#${fragment}`,
  };
}
