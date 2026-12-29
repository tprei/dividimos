import { afterAll, beforeAll } from "vitest";

const finished = { finished: Promise.resolve(), finish: () => undefined, cancel: () => undefined };
const STUBS = {
  animate: () => ({ ...finished }) as unknown as Animation,
  getAnimations: (): Animation[] => [],
};

export function stubWebAnimations(): void {
  const originals = new Map<keyof typeof STUBS, PropertyDescriptor | undefined>();

  beforeAll(() => {
    for (const name of ["animate", "getAnimations"] as const) {
      originals.set(name, Object.getOwnPropertyDescriptor(Element.prototype, name));
      Object.defineProperty(Element.prototype, name, { configurable: true, writable: true, value: STUBS[name] });
    }
  });

  afterAll(() => {
    for (const [name, original] of originals) {
      if (original) Object.defineProperty(Element.prototype, name, original);
      else Reflect.deleteProperty(Element.prototype, name);
    }
  });
}
