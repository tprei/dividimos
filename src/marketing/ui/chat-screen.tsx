import { printedBill } from "@/marketing/domain/sample-bill";
import { ANA, BRUNO, DIEGO, type SamplePerson } from "@/marketing/domain/sample-people";
import { UserAvatar } from "@/people/ui/user-avatar";
import { cn } from "@/shared/ui/cn";
import { AppHeader } from "./app-header";
import styles from "./chat-screen.module.css";

interface ChatScreenProps {
  arriving: boolean;
  onOpen: () => void;
}

const CHATTER: readonly { from: SamplePerson; text: string }[] = [
  { from: BRUNO, text: "já marquei meus 3 chopps" },
  { from: DIEGO, text: "só falta a Carla" },
];

function Bubble({ from, children }: { from: SamplePerson; children: React.ReactNode }) {
  return (
    <div className="flex items-end gap-2">
      <UserAvatar id={from.id} name={from.name} size="sm" />
      <div className={styles.bubble}>
        <p className={styles.sender}>{from.firstName}</p>
        {children}
      </div>
    </div>
  );
}

export function ChatScreen({ arriving, onOpen }: ChatScreenProps) {
  const { place } = printedBill();
  return (
    <div className={cn("flex flex-1 flex-col", styles.chat)}>
      <div className="border-b bg-card">
        <AppHeader title="Galera do boteco" subtitle="Ana, Bruno, Diego, Carla" />
      </div>
      <div className={cn("flex flex-1 flex-col justify-end gap-3 px-3 pt-4 pb-10", arriving && styles.arriving)}>
        <Bubble from={ANA}>
          <p>Marque o que você consumiu em “{place}” no Dividimos!</p>
          <button type="button" data-tap="link" onClick={onOpen} className={styles.link}>
            <i className={styles.preview} />
            <b>dividimos.ai</b>
            <span>Te chamaram pra dividir uma conta</span>
          </button>
        </Bubble>
        {CHATTER.map(({ from, text }) => (
          <Bubble key={from.id} from={from}>
            <p>{text}</p>
          </Bubble>
        ))}
      </div>
    </div>
  );
}
