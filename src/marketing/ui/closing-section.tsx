import Image from "next/image";
import { BRAND } from "@/shared/kernel/brand";
import { cn } from "@/shared/ui/cn";
import appStoreBadge from "./art/app-store-badge-pt-br.svg";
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
        <a href={BRAND.appStoreUrl} className={styles.appStore}>
          <Image src={appStoreBadge} alt="Baixar na App Store" width={119.66407} height={40} />
        </a>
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
