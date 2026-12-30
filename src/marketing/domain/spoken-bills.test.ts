import { describe, expect, it } from "vitest";
import { sketchSpokenDraft } from "@/expenses/domain/spoken-draft-sketch";
import { heardSoFar, SPOKEN_BILLS } from "./spoken-bills";

describe("spoken bills", () => {
  it.each(SPOKEN_BILLS.map((bill) => [bill.phrase, bill] as const))(
    "fills in “%s” the way the app hears it",
    (phrase, bill) => {
      const words = phrase.split(" ");
      for (let count = 0; count <= words.length; count += 1) {
        const heard = heardSoFar(bill, count);
        const { title, amountCents, people } = sketchSpokenDraft(words.slice(0, count).join(" "));
        expect({
          title: heard.title,
          amountCents: heard.cents,
          people: heard.people.map(({ firstName }) => firstName),
        }).toEqual({
          title,
          amountCents,
          people,
        });
      }
    },
  );
});
