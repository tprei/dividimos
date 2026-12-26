import styles from "./brazil-section.module.css";
import { Prop } from "./prop";
import { Pop, Sign, Stretch } from "./stretch";

const COMPARISON = [
  { topic: "Moeda", us: "R$, com o centavo certo", them: "dólar, arredondado" },
  { topic: "Acerto", us: "Pix com QR e copia e cola", them: "transferência na mão" },
  { topic: "Na conta", us: "10% do garçom e couvert", them: "taxa genérica" },
  { topic: "Preço", us: "de graça", them: "assinatura" },
];

export function BrazilSection() {
  return (
    <Stretch ground="brazil" className={styles.brazil}>
      <Sign>
        Feito pra conta <Pop tone="success">brasileira.</Pop>
      </Sign>
      <div className={styles.cloth}>
        <Prop name="canga" className={styles.canga} />
        <Prop name="chinelos" className={styles.chinelos} />
      </div>
      <div className={styles.receipt}>
        <table className={styles.table}>
          <thead>
            <tr>
              <td />
              <th scope="col">Dividimos</th>
              <th scope="col">Apps gringos</th>
            </tr>
          </thead>
          <tbody>
            {COMPARISON.map(({ topic, us, them }) => (
              <tr key={topic}>
                <th scope="row">{topic}</th>
                <td>{us}</td>
                <td>{them}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Prop name="maquininha" className={styles.maquininha} />
      </div>
    </Stretch>
  );
}
