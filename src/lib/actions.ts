import { z } from "zod";
import { BASES, ROOMS } from "./house";

export const Action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("change"), room: z.enum(ROOMS), base: z.enum(BASES) }),
  z.object({ type: z.literal("hold"), jobId: z.string() }),
  z.object({ type: z.literal("flip"), on: z.boolean() }),
  z.object({ type: z.literal("rush") }),
]);

export type Action = z.infer<typeof Action>;

/** Every visitor gets a building of their own, so one viewer's rush hour doesn't queue another's bulb. */
export const Building = z.string().regex(/^[a-z0-9]{8,32}$/);

export const ActRequest = z.object({ building: Building, action: Action });
