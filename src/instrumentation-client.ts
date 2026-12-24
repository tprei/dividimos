import { announceNavigationStart } from "@/shared/device/navigation-start";

export function onRouterTransitionStart(url: string): void {
  queueMicrotask(() => announceNavigationStart(url));
}
