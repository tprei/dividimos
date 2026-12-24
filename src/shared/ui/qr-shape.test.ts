import QRCode from "qrcode";
import { describe, expect, it } from "vitest";
import { qrShape } from "@/shared/ui/qr-shape";

const PIX_CODE =
  "00020126580014br.gov.bcb.pix0136a1b2c3d4-0000-4000-8000-0123456789ab5204000053039865406042.505802BR5917DIVIDIMOS DEMO6009SAO PAULO62070503***63044F3A";

function darkModules(path: string): Set<string> {
  const dark = new Set<string>();
  for (const [, x, y, width] of path.matchAll(/M(\d+) (\d+)h(\d+)v1H\d+z/g)) {
    for (let step = 0; step < Number(width); step += 1) dark.add(`${Number(x) + step},${y}`);
  }
  return dark;
}

describe("qrShape", () => {
  it("covers exactly the dark modules the QR library computes", async () => {
    const { modules } = QRCode.create(PIX_CODE);
    const expected = new Set<string>();
    modules.data.forEach((bit, index) => {
      if (bit) expected.add(`${index % modules.size},${Math.floor(index / modules.size)}`);
    });

    const shape = await qrShape(PIX_CODE);

    expect(shape.size).toBe(modules.size);
    expect(darkModules(shape.path)).toEqual(expected);
  });
});
