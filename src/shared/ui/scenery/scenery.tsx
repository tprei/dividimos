import { cn } from "@/shared/ui/cn";
import { NightBar } from "./night-bar";
import { SceneryDefs } from "./scenery-parts";
import { SundayBeach } from "./sunday-beach";
import styles from "./scenery.module.css";

export function Scenery({ className }: { className?: string }) {
  return (
    <div className={cn(styles.frame, styles.onboard, className)} aria-hidden="true">
      <SceneryDefs />
      <NightBar />
      <SundayBeach />
    </div>
  );
}
