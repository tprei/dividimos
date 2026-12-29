import type { Me, Person } from "@/people/domain/person";

function samplePerson(id: string, name: string): Person {
  return { id, handle: id, name, avatarUrl: null, isBot: false };
}

export const marina: Me = {
  ...samplePerson("marina", "Marina Prado"),
  email: "marina@example.com",
  onboarded: true,
  notificationPreferences: {},
};
export const caio = samplePerson("caio", "Caio Nunes");
export const bia = samplePerson("bia", "Bia Ferraz");
export const rafa = samplePerson("rafa", "Rafa Moreira");
export const duda = samplePerson("duda", "Duda Lins");
export const nina = samplePerson("nina", "Nina Teles");
export const leo = samplePerson("leoandrade", "Léo Andrade");
export const tati = samplePerson("tati", "Tatiana Reis");
