type Listener = (pathname: string) => void;

const listeners = new Set<Listener>();

export function onNavigationStart(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function announceNavigationStart(url: string): void {
  const { pathname } = new URL(url, window.location.href);
  for (const listener of listeners) listener(pathname);
}
