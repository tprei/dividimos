import { announceNavigationStart } from "@/lib/navigation-start";

export function onRouterTransitionStart(url: string): void {
  queueMicrotask(() => announceNavigationStart(url));
}
