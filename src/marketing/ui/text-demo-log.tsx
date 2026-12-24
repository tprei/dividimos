import type { DemoExpenseDraft } from "@/marketing/domain/demo-expense";
import { DraftCard } from "./draft-card";
import styles from "./text-demo.module.css";

export type TextLog =
  | { id: number; status: "pending"; text: string }
  | { id: number; status: "done"; text: string; draft: DemoExpenseDraft | null };

export function TextDemoLog({ log, userDriven }: { log: TextLog; userDriven: boolean }) {
  return (
    <div className={styles.log} aria-live={userDriven ? "polite" : "off"}>
      <p key={`text-${log.id}`} className={styles.userBubble}>
        <span className={styles.clamp}>{log.text}</span>
      </p>
      {log.status === "pending" && (
        <p className={styles.typing}>
          <span className="sr-only">Montando o rascunho</span>
          <i aria-hidden="true" />
          <i aria-hidden="true" />
          <i aria-hidden="true" />
        </p>
      )}
      {log.status === "done" && log.draft && <DraftCard key={`draft-${log.id}`} draft={log.draft} />}
      {log.status === "done" && !log.draft && (
        <p className={styles.miss}>Faltou o valor. Tenta “pizza 90 em 3”.</p>
      )}
    </div>
  );
}
