import styles from "./pix-ticket.module.css";

interface PixTicketProps {
  payer: string;
  amount: string;
}

export function PixTicket({ payer, amount }: PixTicketProps) {
  return (
    <div className={styles.ticket}>
      <p>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M10 1.2 18.8 10 10 18.8 1.2 10Z M10 6.4 6.4 10 10 13.6 13.6 10Z" />
        </svg>
        Pix pra {payer}
      </p>
      <span className={styles.qr} />
      <b>{amount}</b>
    </div>
  );
}
