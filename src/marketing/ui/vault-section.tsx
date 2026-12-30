import { KeyDemo } from "./demos";
import { Prop } from "./prop";
import { Pop, Sign, Stretch } from "./stretch";
import styles from "./vault-section.module.css";

const PROMISES = [
  { lead: "Cada grupo tem sua chave.", rest: "Saiu alguém? A chave troca." },
  { lead: "Toda conta vai assinada.", rest: "Mudou, fica no histórico." },
  { lead: "O dinheiro nem passa por aqui.", rest: "O Pix sai do seu banco." },
];

export function VaultSection() {
  return (
    <Stretch ground="sand" id="seguranca" className={styles.vault}>
      <div className={styles.words}>
        <Sign>
          Fechou a conta, <Pop tone="info">só a mesa abre.</Pop>
        </Sign>
        <p className={styles.lede}>
          As contas salvas e as mensagens saem trancadas do seu celular. No nosso servidor, elas são só letra
          embaralhada.
        </p>
      </div>
      <div className={styles.demo}>
        <KeyDemo />
      </div>
      <ul className={styles.promises}>
        {PROMISES.map(({ lead, rest }) => (
          <li key={lead}>
            <b>{lead}</b> {rest}
          </li>
        ))}
      </ul>
      <Prop name="bau" className={styles.bau} />
    </Stretch>
  );
}
