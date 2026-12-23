import { env } from "cloudflare:workers";
import type { House, Persona, Tally } from "../src/lib/house";

function object(building: string) {
  return env.HOUSES.get(env.HOUSES.idFromName(building));
}

export async function readHouse(building: string): Promise<House> {
  return (await object(building).read()).house;
}

/**
 * Changes one building's house and saves it. Steps of different runs can change the same house
 * at once (nine tenants hear the news together), so a change that lost the race runs again on
 * the fresh copy. Keep `edit` free of side effects for that reason.
 */
export async function change<T>(building: string, edit: (house: House) => T): Promise<T> {
  const house = object(building);
  for (let attempt = 0; attempt < 10; attempt++) {
    const saved = await house.read();
    const result = edit(saved.house);
    if (await house.write(saved.house, saved.version)) return result;
  }
  throw new Error(`The house in ${building} is too busy to change`);
}

/** Adds one scored run to the tally shared by every visitor, and returns the new tally. */
export async function recordEval(persona: Persona, litFirstTry: boolean): Promise<Tally> {
  return env.EVERYONE.get(env.EVERYONE.idFromName("everyone")).record(persona, litFirstTry);
}

/** Admit public actions through the account-wide demo budget: null, or when to come back. */
export function admit(cost: number): Promise<number | null> {
  return env.EVERYONE.get(env.EVERYONE.idFromName("everyone")).admit(cost);
}
