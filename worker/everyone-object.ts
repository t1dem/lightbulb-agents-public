import { DurableObject } from "cloudflare:workers";
import { emptyTally, type Persona, type Tally } from "../src/lib/house";

/** One tally for every visitor: how often each prompt got the bulb in on the first try. */
export class EveryoneObject extends DurableObject<Env> {
  /**
   * Cap public activity across all buildings; opening a new tab does not reset it.
   * Returns null when there is room, else the time the exhausted limit starts over.
   */
  async admit(cost: number): Promise<number | null> {
    const now = Date.now();
    const utc = new Date(now);
    const month = utc.getUTCFullYear() * 12 + utc.getUTCMonth();
    const day = Math.floor(now / 86_400_000);
    const minute = Math.floor(now / 60_000);
    type Window = { month?: number; monthly?: number; day: number; daily: number; minute: number; recent: number };
    const saved = await this.ctx.storage.get<Window>("admission");
    const monthly = saved?.month === month ? (saved.monthly ?? 0) : 0;
    const daily = saved?.day === day ? saved.daily : 0;
    const recent = saved?.minute === minute ? saved.recent : 0;
    if (monthly + cost > 12_000) return Date.UTC(utc.getUTCFullYear(), utc.getUTCMonth() + 1);
    if (daily + cost > 2_400) return (day + 1) * 86_400_000;
    if (recent + cost > 250) return (minute + 1) * 60_000;
    await this.ctx.storage.put("admission", {
      month, monthly: monthly + cost, day, daily: daily + cost, minute, recent: recent + cost,
    });
    return null;
  }

  async record(persona: Persona, litFirstTry: boolean): Promise<Tally> {
    const tally = (await this.ctx.storage.get<Tally>("tally")) ?? emptyTally();
    tally[persona].runs += 1;
    if (litFirstTry) tally[persona].litFirstTry += 1;
    await this.ctx.storage.put("tally", tally);
    return tally;
  }
}
