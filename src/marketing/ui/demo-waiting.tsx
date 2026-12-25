import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import { Skeleton } from "@/shared/ui/skeleton";
import styles from "./demo-phone.module.css";

export interface WaitingProps {
  failed: boolean;
  onRetry: () => void;
}

const WAITING = { role: "status", "aria-label": "Carregando a demonstração" };

function NotLoaded({ onRetry }: Pick<WaitingProps, "onRetry">) {
  return (
    <div role="alert" className="m-auto space-y-4 px-6 text-center">
      <p className="text-base font-semibold text-foreground">Não deu pra carregar a demonstração.</p>
      <button type="button" onClick={onRetry} className={buttonVariants()}>
        Tentar de novo
      </button>
    </div>
  );
}

export function PhoneWaiting({ failed, onRetry, className }: WaitingProps & { className?: string }) {
  return (
    <div {...(failed ? {} : WAITING)} className={cn(styles.demo, className)}>
      <div className={styles.phone}>
        <div className={cn(styles.screen, "gap-4 px-4 pt-14")}>
          {failed ? (
            <NotLoaded onRetry={onRetry} />
          ) : (
            <>
              <Skeleton variant="static" className="h-7 w-44" />
              <Skeleton variant="static" className="h-72 w-full" />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function TuckedPhoneWaiting(props: WaitingProps) {
  return <PhoneWaiting {...props} className={styles.tucked} />;
}

export function RingWaiting({ failed, onRetry }: WaitingProps) {
  if (failed) {
    return (
      <div className="flex min-h-72 w-full max-w-lg">
        <NotLoaded onRetry={onRetry} />
      </div>
    );
  }
  return (
    <div {...WAITING} className="w-full max-w-lg space-y-6">
      <Skeleton variant="static" className="mx-auto h-72 w-72" />
      <Skeleton variant="static" className="h-28 w-full" />
    </div>
  );
}
