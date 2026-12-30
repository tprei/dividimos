import type { ExampleSet } from "@/shared/ui/example";
import type { PixKeyType } from "@/settlements/domain/pix-key";
import { PixKeyForm } from "@/settlements/ui/pix-key/pix-key-form";
import { usePixKeyDraft } from "@/settlements/ui/pix-key/use-pix-key-draft";

function Demo({ type, email = "", error }: { type: PixKeyType; email?: string; error?: string }) {
  const draft = usePixKeyDraft(type);
  return (
    <div className="w-full max-w-sm">
      <PixKeyForm draft={error === undefined ? draft : { ...draft, input: "123.456.789-01", error }} email={email} />
    </div>
  );
}

export const pixKeyFormExamples: ExampleSet = {
  slug: "pix-key-form",
  name: "PixKeyForm",
  group: "shared",
  source: "src/settlements/ui/pix-key/pix-key-form.tsx",
  useWhen: "Use it wherever a person registers or replaces a Pix key, with the screen supplying its own save button.",
  examples: [
    { id: "email", title: "Offers the account e-mail", render: () => <Demo type="email" email="ana@exemplo.com" /> },
    { id: "random", title: "Random key", render: () => <Demo type="random" /> },
    {
      id: "invalid",
      title: "Refused key",
      render: () => <Demo type="cpf" error="CPF inválido. Confira os números." />,
    },
  ],
};
