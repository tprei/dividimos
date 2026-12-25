import { PaidScreen, ScannedItems, Viewfinder } from "./phone-screens";
import styles from "./story-phone.module.css";

interface StoryPhoneProps {
  paying: boolean;
  payer: string;
  amount: string;
}

/** Your own phone: it comes up from where your hands are, takes the picture, and shows what it got. */
export function StoryPhone({ paying, payer, amount }: StoryPhoneProps) {
  return (
    <div aria-hidden="true" className={styles.phone}>
      <div className={styles.screen}>
        {paying ? <PaidScreen payer={payer} amount={amount} /> : <ScannedItems />}
        <Viewfinder payer={payer} amount={paying ? amount : null} />
      </div>
      <span className={styles.frame} />
    </div>
  );
}
