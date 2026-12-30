import { Merge, Split } from "lucide-react";
import { useId } from "react";
import { PillButton } from "@/shared/ui/pill-button";

export interface CombineLinesActionProps {
  count: number;
  onCombine: () => void;
}

export interface CombineLinesPromptProps extends CombineLinesActionProps {
  onKeepSeparate: () => void;
}

const focusClass =
  "focus-visible:[&>span]:ring-foreground forced-colors:focus-visible:rounded-full forced-colors:focus-visible:outline-2";

export function CombineLinesPrompt({ count, onCombine, onKeepSeparate }: CombineLinesPromptProps) {
  const headingId = useId();
  const orders = count === 2 ? "os dois pedidos" : `os ${count} pedidos`;
  const emphasis = "font-bold text-foreground";

  return (
    <section
      aria-labelledby={headingId}
      className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 bg-muted/60 px-4 pt-3 pb-1"
    >
      <Merge aria-hidden="true" className="mt-1 size-5 justify-self-center text-muted-foreground" strokeWidth={2.25} />
      <div>
        <h2 id={headingId} className="leading-7 font-bold">
          Combinar itens?
        </h2>
        <p className="mt-0.5 text-sm leading-6 text-pretty text-muted-foreground">
          Se as <strong className={emphasis}>mesmas pessoas</strong> dividiram {orders},{" "}
          <strong className={emphasis}>combinar</strong> facilita; se a{" "}
          <strong className={emphasis}>divisão for diferente</strong>, melhor{" "}
          <strong className={emphasis}>manter separado</strong>.
        </p>
        <div className="-ml-1 flex flex-wrap gap-x-1">
          <PillButton
            tone="primary"
            onClick={onCombine}
            className={`${focusClass} [&>span]:text-warning-text dark:[&>span]:text-primary-text`}
          >
            <Merge aria-hidden="true" />
            Combinar
          </PillButton>
          <PillButton tone="outline" onClick={onKeepSeparate} className={focusClass}>
            <Split aria-hidden="true" />
            Manter separado
          </PillButton>
        </div>
      </div>
    </section>
  );
}

export function CombineLinesAction({ count, onCombine, id }: CombineLinesActionProps & { id?: string }) {
  return (
    <div className="px-4 pb-1">
      <PillButton id={id} tone="ghost" onClick={onCombine} className={`-ml-[0.3125rem] ${focusClass}`}>
        <Merge aria-hidden="true" />
        <span className="ml-[0.3125rem]">Combinar os {count} pedidos</span>
      </PillButton>
    </div>
  );
}
