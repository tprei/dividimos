import { rememberHoldHintSeen } from "@/account/infrastructure/onboarding-tour-storage";
import { marina } from "./people";

const USER_AGENTS = {
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36",
};

export function openOnPhone(phone: keyof typeof USER_AGENTS): void {
  Object.defineProperty(navigator, "userAgent", { configurable: true, get: () => USER_AGENTS[phone] });
  window.__pwaInstallPrompt = null;
  Reflect.deleteProperty(window, "PushManager");
  rememberHoldHintSeen(marina.id);
}
