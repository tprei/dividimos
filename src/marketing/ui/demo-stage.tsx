import type { Ref } from "react";
import { RotateCcw } from "lucide-react";
import { cn } from "@/shared/ui/cn";
import styles from "./demo-stage.module.css";

export function Finger({ ref }: { ref: Ref<HTMLElement> }) {
  return <i ref={ref} aria-hidden="true" className={styles.finger} />;
}

interface ReplayButtonProps {
  shown: boolean;
  className?: string;
  onReplay: () => void;
}

export function ReplayButton({ shown, className, onReplay }: ReplayButtonProps) {
  return (
    <button type="button" onClick={onReplay} className={cn(styles.again, className, !shown && "invisible")}>
      <RotateCcw aria-hidden="true" />
      Ver de novo
    </button>
  );
}
