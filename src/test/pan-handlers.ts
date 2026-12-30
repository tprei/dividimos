/** The shared setup renders motion elements as plain ones, so a screen test calls their pan handlers itself. */
export function panHandlersOf(root: HTMLElement) {
  const candidates = [root, ...root.querySelectorAll<HTMLElement>("*")];
  for (const element of candidates) {
    const propsKey = Object.keys(element).find((key) => key.startsWith("__reactProps$"));
    if (!propsKey) continue;
    const props = (element as unknown as Record<string, unknown>)[propsKey] as {
      onPanStart?: (event: { target: Element }) => void;
      onPanEnd?: (
        event: unknown,
        info: { offset: { x: number; y: number }; velocity: { x: number; y: number } },
      ) => void;
    };
    if (props.onPanStart && props.onPanEnd) {
      return {
        container: element,
        start: (target: Element) => props.onPanStart!({ target }),
        end: (offset: { x: number; y: number }) =>
          props.onPanEnd!({ target: element }, { offset, velocity: { x: 0, y: 0 } }),
      };
    }
  }
  throw new Error("No element carries pan handlers");
}
