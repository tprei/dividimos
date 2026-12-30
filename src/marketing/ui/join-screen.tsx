import { useId, useState, type FormEvent, type Ref } from "react";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import { Label } from "@/shared/ui/label";
import { Logo } from "@/shared/ui/logo";
import styles from "./join-screen.module.css";

const LONGEST_NAME = 80;

interface JoinScreenProps {
  titleRef: Ref<HTMLHeadingElement>;
  onJoin: (name: string) => void;
}

export function JoinScreen({ titleRef, onJoin }: JoinScreenProps) {
  const id = useId();
  const [empty, setEmpty] = useState(false);

  const join = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("nome")).trim();
    if (name.length === 0) setEmpty(true);
    else onJoin(name);
  };

  return (
    <div className={cn("flex flex-1 flex-col", styles.join)}>
      <i className={styles.beach} />
      <form noValidate onSubmit={join} className="flex flex-1 flex-col px-4 pt-2 pb-8">
        <h3
          ref={titleRef}
          tabIndex={-1}
          className="text-center text-2xl leading-8 font-bold tracking-tight text-balance outline-none"
        >
          Te chamaram pra dividir uma conta
        </h3>
        <p className="mt-1 text-center text-base text-pretty text-muted-foreground">
          Cada um marca o que consumiu, no próprio celular.
        </p>
        <div className="mt-6 space-y-2">
          <Label htmlFor={id}>Seu nome</Label>
          <input
            id={id}
            name="nome"
            data-tap="nome"
            placeholder="Como te chamam?"
            maxLength={LONGEST_NAME}
            autoComplete="off"
            aria-invalid={empty}
            aria-describedby={empty ? `${id}-erro` : undefined}
            className="h-11 w-full min-w-0 rounded-panel border border-input bg-card px-3 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20"
          />
          {empty && (
            <p id={`${id}-erro`} role="alert" className="text-sm text-destructive-text">
              O nome precisa ter de 1 a 80 caracteres.
            </p>
          )}
        </div>
        <button type="submit" data-tap="entrar" className={cn(buttonVariants({ size: "lg" }), "mt-6")}>
          Entrar na sala
        </button>
        <p className="mt-2 text-center text-sm text-muted-foreground">Não precisa criar conta.</p>
        <div className="mt-auto flex flex-col items-center gap-2 pt-10 text-center">
          <Logo size="sm" />
          <p className="text-sm text-pretty text-muted-foreground">Racha a conta e cada um paga sua parte no Pix.</p>
        </div>
      </form>
    </div>
  );
}
