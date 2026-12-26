export const EXAMPLE_QR_LINK = "https://youtu.be/dQw4w9WgXcQ";

const SIZE = 25;
const QUIET_ZONE = 2;

const ROWS = [
  0x1fd817f, 0x1040141, 0x1753a5d, 0x175b45d, 0x175e25d, 0x1049841, 0x1fd557f, 0x000a100, 0x1e5159d, 0x0128522, 0x0f63870,
  0x0f22ffc, 0x04c9af7, 0x019d371, 0x0a60d96, 0x17191f1, 0x03c9bff, 0x0019d15, 0x1fc0d57, 0x1045112, 0x174c1fb, 0x175acdf,
  0x1753656, 0x1053e94, 0x1fdc47f,
];

export const EXAMPLE_QR_VIEW_BOX = `${-QUIET_ZONE} ${-QUIET_ZONE} ${SIZE + 2 * QUIET_ZONE} ${SIZE + 2 * QUIET_ZONE}`;

export function exampleQrPath(): string {
  return ROWS.map((row, y) =>
    Array.from({ length: SIZE }, (_, x) => ((row >> (SIZE - 1 - x)) & 1 ? `M${x} ${y}h1v1h-1z` : "")).join(""),
  ).join("");
}
