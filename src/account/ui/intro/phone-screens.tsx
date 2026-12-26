import { Check } from "lucide-react";
import { INTRO_ITEMS, INTRO_SERVICE_CENTS, INTRO_TOTAL_CENTS } from "@/account/domain/intro-demo-expense";
import { centsText } from "@/expenses/domain/item-division";
import { formatBRL } from "@/shared/kernel/cents";
import styles from "./phone-screens.module.css";
import { PixTicket } from "./pix-ticket";
import { PrintedBill } from "./printed-bill";
import { Prop } from "./prop";

const CLOCK = "21:47";

export function ScannedItems() {
  return (
    <div className={styles.app}>
      <span className={styles.status}>{CLOCK}</span>
      <div className={styles.title}>
        Itens da conta
        <span data-ends="scan" className={styles.found}>
          <Check strokeWidth={4} />
        </span>
      </div>
      <ul className={styles.items}>
        {INTRO_ITEMS.map((item) => (
          <li key={item.id}>
            <span className={styles.thumb}>
              <Prop name={item.id} />
            </span>
            <span>{item.name}</span>
            <span>{centsText(item.totalCents)}</span>
          </li>
        ))}
        <li>
          <span>Serviço 10%</span>
          <span>{centsText(INTRO_SERVICE_CENTS)}</span>
        </li>
      </ul>
      <div className={styles.total}>
        <span>Total</span>
        <span>{formatBRL(INTRO_TOTAL_CENTS)}</span>
      </div>
    </div>
  );
}

interface PaidScreenProps {
  payer: string;
  amount: string;
}

export function PaidScreen({ payer, amount }: PaidScreenProps) {
  return (
    <div className={styles.app}>
      <span className={styles.status}>{CLOCK}</span>
      <div className={styles.receipt}>
        <span className={styles.sent}>
          <Check strokeWidth={3.5} />
        </span>
        <span>Pix enviado</span>
        <b>{amount}</b>
        <small>pra {payer}</small>
      </div>
    </div>
  );
}

interface ViewfinderProps {
  payer: string;
  /** What the Pix code charges, or null when the camera is on the bill. */
  amount: string | null;
}

export function Viewfinder({ payer, amount }: ViewfinderProps) {
  return (
    <>
      <div className={styles.camera}>
        <span className={styles.status}>{CLOCK}</span>
        <div className={styles.preview}>
          {amount === null ? <PrintedBill /> : <PixTicket payer={payer} amount={amount} />}
        </div>
        <span className={styles.finder} />
        <span className={styles.shutter} />
      </div>
      <span className={styles.flash} />
    </>
  );
}
