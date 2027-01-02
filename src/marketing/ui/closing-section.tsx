import { cn } from "@/shared/ui/cn";
import { AppStoreLink } from "./app-store-link";
import styles from "./closing-section.module.css";
import { LandingLink } from "./landing-link";
import { Prop } from "./prop";
import { Pop, Sign, Stretch } from "./stretch";

export function ClosingSection() {
  return (
    <Stretch ground="sand" className={styles.closing}>
      <div className={styles.table}>
        <div className={cn("light-object", styles.bill)}>
          <Sign className={styles.sign}>
            Fecha a conta, <Pop tone="primary">garçom.</Pop>
          </Sign>
          <LandingLink href="/app" size="lg">
            Bora rachar
          </LandingLink>
        </div>
        <AppStoreLink className={styles.appStore} />
        <Prop name="copo" className={styles.copo} />
        <Prop name="caipi" className={styles.caipi} />
        <Prop name="litrao" className={styles.litrao} />
        <Prop name="fritas" className={styles.fritas} />
        <Prop name="copo" className={styles.half} />
        <Prop name="cofrinho" className={styles.cofrinho} />
        <Prop name="tampa" className={styles.tampa} />
      </div>
    </Stretch>
  );
}
