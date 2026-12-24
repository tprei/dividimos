type HandlerEntry = {
  id: number;
  handler: () => void | boolean;
};

let nextId = 0;
const stack: HandlerEntry[] = [];
const watchers = new Set<(depth: number) => void>();

function announceDepth(): void {
  for (const watch of watchers) watch(stack.length);
}

export function watchBackHandlers(watch: (depth: number) => void): () => void {
  watchers.add(watch);
  watch(stack.length);
  return () => {
    watchers.delete(watch);
  };
}

export function pushBackHandler(handler: () => void | boolean): () => void {
  const id = nextId++;
  stack.push({ id, handler });
  announceDepth();
  return () => {
    const index = stack.findIndex((entry) => entry.id === id);
    if (index === -1) return;
    stack.splice(index, 1);
    announceDepth();
  };
}

export function runBackHandlers(): boolean {
  for (let i = stack.length - 1; i >= 0; i--) {
    const result = stack[i].handler();
    if (result === true) return true;
  }
  return false;
}

export function __resetBackHandlerStackForTests(): void {
  stack.length = 0;
  watchers.clear();
  nextId = 0;
}
