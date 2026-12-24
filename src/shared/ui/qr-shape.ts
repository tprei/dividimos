/**
 * QR shapes behind a dynamic import on purpose: `qrcode` is a heavy lib
 * and the plan keeps it loading on demand, so a static import here would
 * pull it into every bundle that renders a share surface.
 */
export interface QrShape {
  size: number;
  path: string;
}

export const QR_INK = "#1a1d2e";

export const QR_QUIET_ZONE = 2;

export async function qrShape(text: string): Promise<QrShape> {
  const QRCode = await import("qrcode");
  const { size, data } = QRCode.create(text).modules;
  let path = "";
  for (let y = 0; y < size; y += 1) {
    let x = 0;
    while (x < size) {
      const start = x;
      while (x < size && data[y * size + x]) x += 1;
      if (x > start) path += `M${start} ${y}h${x - start}v1H${start}z`;
      else x += 1;
    }
  }
  return { size, path };
}
