import { DurableObject } from "cloudflare:workers";
import { emptyHouse, type House } from "../src/lib/house";

// A visitor's house is forgotten a day after anything last happened in it
const FORGET_MS = 24 * 60 * 60 * 1000;

type Saved = { house: House; version: number };

/** One visitor's building. Durable Objects run one at a time, so a version number is enough to spot a stale write. */
export class HouseObject extends DurableObject<Env> {
  private saved: Saved = { house: emptyHouse(), version: 0 };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.saved = (await ctx.storage.get<Saved>("house")) ?? this.saved;
    });
  }

  read(): Saved {
    return this.saved;
  }

  /** Saves the house unless someone else saved it since `version` was read. */
  async write(house: House, version: number): Promise<boolean> {
    if (version !== this.saved.version) return false;
    this.saved = { house, version: version + 1 };
    await this.ctx.storage.put("house", this.saved);
    await this.ctx.storage.setAlarm(Date.now() + FORGET_MS);
    return true;
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
    this.saved = { house: emptyHouse(), version: 0 };
  }
}
