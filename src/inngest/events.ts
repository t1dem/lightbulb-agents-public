import { eventType, staticSchema } from "inngest";
import type { Base, Room } from "@/lib/house";

// Every event names its building: each visitor has one, and the flow control keys on it

export const bulbRequested = eventType("bulb/change.requested", {
  // The first proper bulb in a building gets the physicist, so everyone sees the house turn once
  schema: staticSchema<{ jobId: string; building: string; room: Room; base: Base; firstInBuilding: boolean }>(),
});

export const ladderInspectionRequested = eventType("ladder/inspection.requested", {
  schema: staticSchema<{ jobId: string; building: string }>(),
});

export const holderNeeded = eventType("ladder/holder.needed", {
  schema: staticSchema<{ jobId: string; building: string }>(),
});

export const ladderHeld = eventType("ladder/held", {
  schema: staticSchema<{ jobId: string; building: string; by: "you" | "neighbor" }>(),
});

export const warmUpCancelled = eventType("bulb/warm-up.cancelled", {
  schema: staticSchema<{ jobId: string; building: string }>(),
});

export const switchFlipped = eventType("switch/flipped", {
  schema: staticSchema<{ building: string; on: boolean }>(),
});

export const tenantNotified = eventType("tenant/notified", {
  schema: staticSchema<{ jobId: string; building: string; tenant: string; room: Room }>(),
});

export const meterRead = eventType("meter/read", {
  schema: staticSchema<{ building: string; tenant: string; watts: number }>(),
});
