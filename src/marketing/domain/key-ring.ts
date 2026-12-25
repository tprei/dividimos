import { ANA, BRUNO, CARLA, DIEGO } from "./sample-people";

export interface LockedBill {
  title: string;
  cents: number;
  scrambled: readonly [string, string];
}

export const RING_VIEWER = CARLA;
export const RING_PEOPLE = [ANA, BRUNO, CARLA, DIEGO];

export const LOCKED_BILLS: readonly LockedBill[] = [
  { title: "Picanha na chapa", cents: 8_990, scrambled: ["x7Qm2vK9+hLw4T", "b0/ZeR"] },
  { title: "Rodada da saideira", cents: 5_160, scrambled: ["Jf3+Yq81sWdN6u", "tP5/oC"] },
  { title: "Açaí na volta", cents: 3_200, scrambled: ["m9Vz/G4kTeX2ra", "8Hq+Lb"] },
  { title: "Uber pra casa", cents: 2_740, scrambled: ["R1c+uA7nBy/5Ks", "wE6zQd"] },
];
