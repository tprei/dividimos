import { Celebration } from "@/shared/ui/celebration";
import { Miniature } from "@/shared/ui/miniature";

export function SettledMessage({ hadExpenses, still }: { hadExpenses: boolean; still: boolean }) {
  return (
    <div role="status" className="flex flex-col items-center py-12 text-center">
      {hadExpenses ? (
        <Celebration
          kind="brinde"
          still={still}
          className="[--size:8rem]"
        />
      ) : (
        <Miniature kind="capivara" className="[--size:9rem] compact:[--size:6rem]" />
      )}
      <h2 className="mt-2 text-lg font-bold">Tudo acertado</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Ninguém deve nada por aqui.
      </p>
    </div>
  );
}
