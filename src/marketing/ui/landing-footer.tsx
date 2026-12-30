import { Github } from "lucide-react";
import Link from "next/link";
import { BRAND } from "@/shared/kernel/brand";
import { HeroSea } from "./hero-sea";
import styles from "./landing-footer.module.css";

export function LandingFooter() {
  return (
    <footer className={styles.footer}>
      <div className={styles.tide}>
        <HeroSea />
      </div>
      <nav aria-label="Links">
        <Link href="/privacy" prefetch={false}>
          Privacidade
        </Link>
        <Link href="/terms" prefetch={false}>
          Termos
        </Link>
        <a href="https://github.com/tprei/dividimos">
          <Github aria-hidden="true" />
          GitHub
        </a>
      </nav>
      <p>{BRAND.copyright}</p>
      <p className={styles.credit}>
        Apple e o logotipo da Apple são marcas comerciais da Apple Inc. App Store é uma marca de serviço da Apple Inc.
      </p>
    </footer>
  );
}
