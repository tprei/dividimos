import type { ExampleSet } from "@/components/design/example";
import { QrCode } from "@/components/shared/qr-code";

const pixCode =
  "00020126580014br.gov.bcb.pix0136a1b2c3d4-0000-4000-8000-0123456789ab5204000053039865406042.505802BR5917DIVIDIMOS DEMO6009SAO PAULO62070503***63044F3A";
const profileUrl = "https://dividimos.ai/u/luiza";
const profileLabel = "QR code do perfil de @luiza";

export const qrCodeExamples: ExampleSet = {
  slug: "qr-code",
  name: "QrCode",
  group: "shared",
  source: "src/components/shared/qr-code.tsx",
  useWhen:
    "Use it to show a Pix code or a profile link for another phone to scan, and use a link when the person is on the same device and can simply tap.",
  examples: [
    {
      id: "pix",
      title: "Pix payment code",
      render: () => (
        <div className="w-fit max-w-full rounded-2xl bg-paper p-3">
          <QrCode value={pixCode} label="QR Pix de R$ 42,50" className="w-60" />
        </div>
      ),
    },
    {
      id: "pending",
      title: "While the code is prepared",
      render: () => (
        <div className="w-fit max-w-full rounded-2xl bg-paper p-3">
          <QrCode value={null} label="QR Pix de R$ 42,50" className="w-60" />
        </div>
      ),
    },
    {
      id: "sizes",
      title: "Two display sizes",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <div className="rounded-xl bg-paper p-2">
            <QrCode value={profileUrl} label={profileLabel} className="w-26" />
          </div>
          <div className="rounded-xl bg-paper p-2">
            <QrCode value={profileUrl} label={profileLabel} className="w-40" />
          </div>
        </div>
      ),
    },
  ],
};
