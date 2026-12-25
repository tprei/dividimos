import { BRUNO, CARLA, DIEGO, type SamplePerson } from "./sample-people";

export interface SpokenBill {
  phrase: string;
  title: string;
  titleAfter: number;
  cents: number;
  centsAfter: number;
  people: readonly SamplePerson[];
  peopleAfter: readonly number[];
}

export const SPOKEN_BILLS: readonly SpokenBill[] = [
  {
    phrase: "mercado 86 reais, divide com a Carla",
    title: "Mercado",
    titleAfter: 1,
    cents: 8_600,
    centsAfter: 2,
    people: [CARLA],
    peopleAfter: [7],
  },
  {
    phrase: "uber 32 reais com o Bruno",
    title: "Uber",
    titleAfter: 1,
    cents: 3_200,
    centsAfter: 2,
    people: [BRUNO],
    peopleAfter: [6],
  },
  {
    phrase: "pizza 90 reais com o Diego",
    title: "Pizza",
    titleAfter: 1,
    cents: 9_000,
    centsAfter: 2,
    people: [DIEGO],
    peopleAfter: [6],
  },
];

export interface HeardSoFar {
  title: string | null;
  cents: number | null;
  people: readonly SamplePerson[];
}

export function heardSoFar(bill: SpokenBill, words: number): HeardSoFar {
  return {
    title: words >= bill.titleAfter ? bill.title : null,
    cents: words >= bill.centsAfter ? bill.cents : null,
    people: bill.people.filter((_, index) => words >= bill.peopleAfter[index]),
  };
}
