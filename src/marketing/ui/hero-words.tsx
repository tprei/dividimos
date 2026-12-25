import styles from "./hero-words.module.css";

const FALLING = "prejú?";

export function FallingWord() {
  return (
    <>
      <span className="sr-only">{FALLING}</span>
      <span aria-hidden="true" className={styles.falling}>
        {[...FALLING].map((letter) => (
          <i key={letter}>{letter}</i>
        ))}
      </span>
    </>
  );
}

export function BrandWord() {
  return (
    <b className={styles.brand}>
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <rect x="1" y="1" width="34" height="34" rx="10" className={styles.tile} />
        <path className={styles.dots} d="M9.6 18h0M26.4 18h0" />
        <path className={styles.bar} d="M18 12v12" />
      </svg>
      dividimos
    </b>
  );
}

export function CheapWord() {
  return (
    <span className={styles.end}>
      no{" "}
      <span className="sr-only">precinho</span>
      <strong aria-hidden="true" className={styles.cheap}>
        pre<i>$</i>
        <i>$</i>inho
      </strong>
      <svg viewBox="0 0 36 36" aria-hidden="true" className={styles.wink}>
        <rect x="1" y="1" width="34" height="34" rx="10" className={styles.tile} />
        <path className={styles.dots} d="M9.8 13.8h0" />
        <path className={styles.nose} d="M18 8.9v9.6" />
        <path className={styles.openEye} d="M26.2 13.8h0" />
        <path className={styles.shutEye} d="M22.6 15.2Q26.2 10.2 29.8 15.2" />
        <path className={styles.smile} d="M10.4 24.6Q18.5 32.2 27 23.4" />
      </svg>
    </span>
  );
}
