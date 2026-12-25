import Link from "next/link";
import { Logo } from "@/shared/ui/logo";
import styles from "./landing-header.module.css";
import { LightSwitch } from "./light-switch";

const NAV = [
  { href: "#como-funciona", label: "Como funciona" },
  { href: "#seguranca", label: "Segurança" },
  { href: "#duvidas", label: "Dúvidas" },
];

export function LandingHeader() {
  return (
    <header className={styles.header}>
      <a href="#main" className={styles.skipLink}>
        Pular para o conteúdo
      </a>
      <div className={styles.bar}>
        <a href="#top" aria-label="Dividimos, início" className={styles.brand}>
          <Logo />
        </a>
        <nav aria-label="Seções" className={styles.nav}>
          {NAV.map((item) => (
            <a key={item.href} href={item.href}>
              {item.label}
            </a>
          ))}
        </nav>
        <LightSwitch />
        <Link href="/app" prefetch={false} className={styles.enter}>
          Entrar
        </Link>
      </div>
    </header>
  );
}
