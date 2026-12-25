const TOUR_KEY_PREFIX = "dividimos_tour_completed_";
const HOLD_HINT_KEY_PREFIX = "dividimos_hold_hint_seen_";

function isRemembered(key: string): boolean {
  try {
    return Boolean(localStorage.getItem(key));
  } catch {
    return true;
  }
}

function remember(key: string): void {
  try {
    localStorage.setItem(key, "true");
  } catch {
    // Storage is blocked, so it shows again next time.
  }
}

export function hasFinishedTour(userId: string): boolean {
  return isRemembered(`${TOUR_KEY_PREFIX}${userId}`);
}

export function rememberTourFinished(userId: string): void {
  remember(`${TOUR_KEY_PREFIX}${userId}`);
}

export function hasSeenHoldHint(userId: string): boolean {
  return isRemembered(`${HOLD_HINT_KEY_PREFIX}${userId}`);
}

export function rememberHoldHintSeen(userId: string): void {
  remember(`${HOLD_HINT_KEY_PREFIX}${userId}`);
}

export function removeOnboardingTour(userId: string): void {
  localStorage.removeItem(`${TOUR_KEY_PREFIX}${userId}`);
  localStorage.removeItem(`${HOLD_HINT_KEY_PREFIX}${userId}`);
}
