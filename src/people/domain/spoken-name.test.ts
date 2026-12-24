import { describe, expect, it } from "vitest";
import type { Person } from "@/people/domain/person";
import { isFirstPersonMention, matchSpokenName } from "./spoken-name";

function person(id: string, handle: string, name: string): Person {
  return { id, handle, name, avatarUrl: null, isBot: false };
}

const joao = person("user-joao", "joao123", "João Silva");
const lucia = person("user-lucia", "lu_c", "Lúcia Costa");
const bruno = person("user-bruno", "bruno", "Bruno Lopes");

describe("matchSpokenName", () => {
  it("matches a first name regardless of case and accents", () => {
    expect(matchSpokenName("JOAO", [bruno, joao]).match).toBe(joao);
  });

  it("matches a full name or a handle", () => {
    expect(matchSpokenName("Lúcia Costa", [bruno, lucia]).match).toBe(lucia);
    expect(matchSpokenName("lu_c", [bruno, lucia]).match).toBe(lucia);
  });

  it("ignores a leading @ in the spoken name", () => {
    expect(matchSpokenName("@bruno", [joao, bruno]).match).toBe(bruno);
  });

  it("leaves a shared first name unmatched and lists both people first in input order", () => {
    const anaSouza = person("user-ana-souza", "ana_s", "Ana Souza");
    const anaLima = person("user-ana-lima", "ana_l", "Ana Lima");
    const carla = person("user-carla", "carla", "Carla Mendes");
    const result = matchSpokenName("Ana", [carla, anaSouza, bruno, anaLima]);
    expect(result.match).toBeNull();
    expect(result.ranked).toEqual([anaSouza, anaLima, carla, bruno]);
    expect(result.suggested).toBe(2);
  });

  it("ranks people whose name starts with the spoken text before those containing it", () => {
    const gustavo = person("user-gustavo", "gustavo", "Gustavo Lima");
    const carlos = person("user-carlos", "carlos", "Carlos Lucena");
    const lucas = person("user-lucas", "lucas", "Lucas Pedro");
    const result = matchSpokenName("Lu", [gustavo, carlos, lucas]);
    expect(result.match).toBeNull();
    expect(result.ranked).toEqual([lucas, carlos, gustavo]);
    expect(result.suggested).toBe(2);
  });

  it("matches nobody for a blank spoken name and keeps the input order", () => {
    const people = [joao, bruno];
    expect(matchSpokenName("  @ ", people)).toEqual({ match: null, ranked: people, suggested: 0 });
  });

  it("does not match anyone when no name or handle fits", () => {
    expect(matchSpokenName("Pedro", [joao, bruno])).toMatchObject({ match: null, suggested: 0 });
  });
});

describe("isFirstPersonMention", () => {
  it.each(["Eu", "eu", " EU ", "mim", "Comigo", "eu mesmo"])("treats %j as the speaker", (spoken) => {
    expect(isFirstPersonMention(spoken)).toBe(true);
  });

  it.each(["Eugênio", "Meire", "Berg", ""])("does not treat %j as the speaker", (spoken) => {
    expect(isFirstPersonMention(spoken)).toBe(false);
  });
});
