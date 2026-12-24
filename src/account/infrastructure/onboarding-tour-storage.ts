const TOUR_KEY_PREFIX = "dividimos_tour_completed_";

function tourKey(userId: string): string {
  return `${TOUR_KEY_PREFIX}${userId}`;
}

export function hasFinishedTour(userId: string): boolean {
  try {
    return Boolean(localStorage.getItem(tourKey(userId)));
  } catch {
    return true;
  }
}

export function rememberTourFinished(userId: string): void {
  try {
    localStorage.setItem(tourKey(userId), "true");
  } catch {
    // Storage is blocked, so the tour shows again next time.
  }
}

export function removeOnboardingTour(userId: string): void {
  localStorage.removeItem(tourKey(userId));
}
