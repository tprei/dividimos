import {
  INTRO_ITEMS,
  INTRO_SERVICE_CENTS,
  INTRO_TOTAL_CENTS,
  type IntroItemId,
} from "@/account/domain/intro-demo-expense";
import { centsText } from "@/expenses/domain/item-division";
import styles from "./printed-bill.module.css";

const PRINTED_NAMES: Record<IntroItemId, string> = {
  chopp: "Chopp 300ml",
  batata: "Batata frita",
  caipirinha: "Caipirinha",
  pastel: "Pastel 6 un",
  guarana: "Guaraná lata",
};

export function PrintedBill() {
  return (
    <div className={styles.bill}>
      <b>Boteco da Esquina</b>
      <small>Mesa 07</small>
      <ul>
        {INTRO_ITEMS.map((item) => (
          <li key={item.id}>
            <span>{`${item.quantity} ${PRINTED_NAMES[item.id]}`}</span>
            <span>{centsText(item.totalCents)}</span>
          </li>
        ))}
        <li>
          <span>Serviço 10%</span>
          <span>{centsText(INTRO_SERVICE_CENTS)}</span>
        </li>
      </ul>
      <strong>
        <span>Total</span>
        <span>{centsText(INTRO_TOTAL_CENTS)}</span>
      </strong>
    </div>
  );
}
