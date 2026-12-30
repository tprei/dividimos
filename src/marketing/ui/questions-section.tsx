import { InstallPrompt } from "@/shell/ui/frame/install-prompt";
import { Prop } from "./prop";
import styles from "./questions-section.module.css";
import { Pop, Sign, Stretch } from "./stretch";

const QUESTIONS = [
  { question: "É de graça?", answer: "É. Sem assinatura, sem anúncio e sem taxa no seu Pix." },
  {
    question: "Preciso baixar alguma coisa?",
    answer:
      "Não. Funciona no navegador. Se preferir o app, no iPhone ele tá na App Store e no Android dá pra instalar por aqui.",
    action: <InstallPrompt />,
  },
  {
    question: "Meus amigos precisam ter conta?",
    answer: "Pra marcar os itens na sala, não. Pra acompanhar o saldo do grupo, entram com o Google.",
  },
  {
    question: "O Dividimos mexe no meu dinheiro?",
    answer: "Nunca. Ele gera o Pix com o valor certo; o pagamento sai do app do seu banco.",
  },
  {
    question: "Como vocês guardam minha chave Pix?",
    answer:
      "Trancada no seu celular antes de sair dele. Só os seus aparelhos e a galera dos seus grupos conseguem abrir.",
  },
];

export function QuestionsSection() {
  return (
    <Stretch ground="sea" id="duvidas" className={styles.pool}>
      <Prop name="capivara" className={styles.capivara} />
      <Sign>
        Perguntas de <Pop tone="primary">boteco</Pop>
      </Sign>
      <div className={styles.questions}>
        {QUESTIONS.map(({ question, answer, action }) => (
          <details key={question} name="duvidas">
            <summary>
              <i aria-hidden="true" className={styles.cap} />
              <h3>{question}</h3>
            </summary>
            <div className={styles.answer}>
              <p>{answer}</p>
              {action}
            </div>
          </details>
        ))}
      </div>
    </Stretch>
  );
}
