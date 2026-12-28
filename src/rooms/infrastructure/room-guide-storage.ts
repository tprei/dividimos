const KEY = "dividimos_room_guide_seen";

type GuideRole = "host" | "participant";

export function hasSeenRoomGuide(role: GuideRole): boolean {
  try {
    const seen = localStorage.getItem(KEY);
    return seen === "host" || seen === role;
  } catch {
    return true;
  }
}

export function rememberRoomGuide(role: GuideRole): void {
  try {
    if (localStorage.getItem(KEY) !== "host") localStorage.setItem(KEY, role);
  } catch {
    return;
  }
}
