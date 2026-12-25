import { printedBill } from "@/marketing/domain/sample-bill";
import { formatBRL } from "@/shared/kernel/cents";
import { cn } from "@/shared/ui/cn";
import link from "./landing-link.module.css";
import styles from "./hero-receipt.module.css";

const ACTION = "Ver quem comeu o quê";

export function HeroReceipt({ className }: { className?: string }) {
  const { place, table, lines, totalCents } = printedBill();
  const total = formatBRL(totalCents);
  return (
    <a
      href="#como-funciona"
      aria-label={`${ACTION}: conta do ${place}, ${total}`}
      className={cn(styles.bill, className)}
    >
      <span className={styles.paper}>
        <b className={styles.place}>{place}</b>
        <small className={styles.table}>{table}</small>
        {lines.map(({ description, quantity, cents }) => (
          <span key={description} className={styles.line}>
            <i>{quantity}</i>
            {description}
            <em>{formatBRL(cents).replace("R$\u00a0", "")}</em>
          </span>
        ))}
        <span className={styles.total}>
          Total
          <em>{total}</em>
        </span>
        <span className={cn(link.bora, styles.action)}>{ACTION}</span>
      </span>
    </a>
  );
}
