import { PausedOffscreen } from "./paused-offscreen";
import styles from "./hero-sea.module.css";

export function HeroSea() {
  return (
    <PausedOffscreen className={styles.sea}>
      <i className={styles.trace} />
      <i className={styles.wash} />
      <i className={styles.crest} />
      <i className={styles.mid} />
      <i className={styles.far} />
    </PausedOffscreen>
  );
}
