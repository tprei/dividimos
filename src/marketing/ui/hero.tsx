import { AppStoreLink } from "./app-store-link";
import { HeroReceipt } from "./hero-receipt";
import { HeroSea } from "./hero-sea";
import { BrandWord, CheapWord, FallingWord } from "./hero-words";
import { LandingLink } from "./landing-link";
import styles from "./hero.module.css";
import table from "./hero-table.module.css";

export function Hero() {
  return (
    <section id="top" className={styles.hero}>
      <div className={styles.stage}>
        <div className={styles.copy}>
          <h1 className={styles.title}>
            Saiu com os amigos e ficou no <FallingWord />
          </h1>
          <p className={styles.sub}>
            No <BrandWord /> você marca só o que comeu e bebeu, a gente faz as contas e seu rolê sai <CheapWord />
          </p>
          <LandingLink href="/app" size="lg" className={styles.cta}>
            Bora rachar
          </LandingLink>
          <AppStoreLink className={styles.appStore} />
        </div>
        <div className={table.scene}>
          <div className={table.art} />
          <HeroReceipt className={table.bill} />
        </div>
        <HeroSea />
      </div>
    </section>
  );
}
