import { BrandMark } from "@/shared/ui/brand-mark";
import styles from "./scan-screen.module.css";

export function ScanScreen() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 pb-10">
      <i className={styles.machine} />
      <p className="text-xl font-bold tracking-tight">Lendo a nota…</p>
      <BrandMark state="working" className="size-8" />
    </div>
  );
}
