import type { ExampleSet } from "@/components/design/example";
import { QrCanvas } from "@/components/shared/qr-canvas";

const pixCode =
  "00020126580014br.gov.bcb.pix0136a1b2c3d4-0000-4000-8000-0123456789ab5204000053039865406042.505802BR5917DIVIDIMOS DEMO6009SAO PAULO62070503***63044F3A";
const profileUrl = "https://dividimos.ai/u/luiza";
const profileLabel = "QR code do perfil de @luiza";

export const qrCanvasExamples: ExampleSet = {
  slug: "qr-canvas",
  name: "QrCanvas",
  group: "shared",
  source: "src/components/shared/qr-canvas.tsx",
  useWhen:
    "Use it to show a Pix code or a profile link for another phone to scan, and use a link when the person is on the same device and can simply tap.",
  examples: [
    {
      id: "pix",
      title: "Pix payment code",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <QrCanvas value={pixCode} label="QR Pix de R$ 42,50" options={{ width: 240, margin: 2 }} />
        </div>
      ),
    },
    {
      id: "profile",
      title: "Profile link",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <QrCanvas value={profileUrl} label={profileLabel} options={{ width: 200, margin: 2 }} />
        </div>
      ),
    },
    {
      id: "sizes",
      title: "Two display sizes",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <QrCanvas value={profileUrl} label={profileLabel} options={{ width: 200, margin: 2 }} className="size-40" />
          <QrCanvas value={profileUrl} label={profileLabel} options={{ width: 200, margin: 2 }} className="size-60" />
        </div>
      ),
    },
  ],
};
