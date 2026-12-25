import type { Page } from "@playwright/test";

export async function settleLayout(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const boxes = () =>
      Array.from(document.querySelectorAll("button, a, input, select, textarea, label, [role]"), (element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return `${x},${y},${width},${height}`;
      }).join("|");
    let previous = boxes();
    let stableFrames = 0;
    for (let frame = 0; frame < 120 && stableFrames < 3; frame += 1) {
      const nextFrame = Promise.withResolvers<number>();
      requestAnimationFrame(nextFrame.resolve);
      await nextFrame.promise;
      const current = boxes();
      stableFrames = current === previous ? stableFrames + 1 : 0;
      previous = current;
    }
    return stableFrames >= 3;
  });
}

export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}
