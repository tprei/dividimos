export const CELEBRATION_STORAGE_KEY = "celebrations";

export function readCelebrationPreference(): boolean {
  try {
    return localStorage.getItem(CELEBRATION_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setCelebrationPreference(enabled: boolean): void {
  if (enabled) {
    delete document.documentElement.dataset.celebrate;
  } else {
    document.documentElement.dataset.celebrate = "off";
  }
  try {
    if (enabled) {
      localStorage.removeItem(CELEBRATION_STORAGE_KEY);
    } else {
      localStorage.setItem(CELEBRATION_STORAGE_KEY, "off");
    }
  } catch {
    return;
  }
}

export const CELEBRATION_BOOT_SCRIPT = `(function(){try{if(localStorage.getItem("${CELEBRATION_STORAGE_KEY}")==="off")document.documentElement.dataset.celebrate="off"}catch(e){}})();`;
