import { findJob, fire, say, updateJob, warmingJob } from "@/lib/house";
import { TENANTS } from "@/lib/tenants";
import { change } from "../../worker/store";
import { inngest } from "./client";
import { meterRead, switchFlipped, tenantNotified, warmUpCancelled } from "./events";

// One run per flat, each with its own retries.
export const notifyTenant = inngest.createFunction(
  {
    id: "notify-tenant",
    triggers: [tenantNotified],
    // Each building's intercom can only reach three flats every three seconds
    throttle: { key: "event.data.building", limit: 3, period: "3s" },
  },
  async ({ event, step }) => {
    const { jobId, building, tenant, room } = event.data;
    const reply = TENANTS.find((t) => t.name === tenant)?.reply ?? "Thanks!";

    await step.run("hear-the-news", () =>
      change(building, (house) => {
        const text = reply.replace("{agents}", String(findJob(house, jobId)?.agents.length ?? "How many"));
        // Tenants are people being told, not agents doing the job, so they stay out of the tally
        house.tenants.push({ at: Date.now(), jobId, name: tenant, text });
        say(house, tenant, text, jobId);
        const heard = house.tenants.filter((t) => t.jobId === jobId).length;
        fire(house, "Throttling", `${heard} of ${TENANTS.length} flats told about the ${room}, three every three seconds.`);
      }),
    );

    // Good news: every flat turns its own lights on too
    await step.sendEvent(
      "turn-on-their-lights",
      meterRead.create({ building, tenant, watts: 40 + (tenant.length % 5) * 10 }),
    );
  },
);

// The utility bills per write, so readings are billed in batches.
export const billTheElectricity = inngest.createFunction(
  {
    id: "bill-the-electricity",
    triggers: [meterRead],
    // Up to five readings per bill, or whatever arrived in five seconds; one building per bill
    batchEvents: { key: "event.data.building", maxSize: 5, timeout: "5s" },
  },
  async ({ events, step }) => {
    const { building } = events[0].data;
    const watts = events.reduce((sum, event) => sum + event.data.watts, 0);

    return step.run("write-one-bill", () =>
      change(building, (house) => {
        house.bills.push({ at: Date.now(), readings: events.length, watts });
        say(house, "Utility company", `One bill for ${events.length} meter readings, ${watts} W.`);
        const readings = house.bills.reduce((sum, bill) => sum + bill.readings, 0);
        const bills = house.bills.length;
        fire(house, "Batching", `${readings} meter readings so far, written as ${bills} bill${bills === 1 ? "" : "s"}.`);
        return { readings: events.length, watts };
      }),
    );
  },
);

// People yank the pull chain over and over. Only the last pull, after a quiet second, counts.
export const flipTheSwitch = inngest.createFunction(
  {
    id: "flip-the-switch",
    triggers: [switchFlipped],
    debounce: { key: "event.data.building", period: "1s" },
  },
  async ({ event, step }) => {
    const { building, on } = event.data;

    const decision = await step.run("read-the-last-flip", () =>
      change(building, (house) => {
        const flips = house.switchFlips - house.switchDecisions;
        house.switchDecisions = house.switchFlips;
        house.lightOn = on;
        // A run that lost the race to an earlier one has no pulls left to count.
        // One pull is just a pull; it takes two or more to show the debounce.
        if (flips > 1) {
          fire(house, "Debounce", `${flips} pulls of the chain, one decision.`);
          say(house, "Pull chain", `${flips} pulls, settled on ${on ? "on" : "off"}.`);
        }
        const warming = warmingJob(house);
        return { cancelJobId: !on && warming ? warming.id : null };
      }),
    );

    if (decision.cancelJobId) {
      const jobId = decision.cancelJobId;
      await step.sendEvent("cancel-the-warm-up", warmUpCancelled.create({ jobId, building }));
      return { cancelRequested: jobId };
    }

    return { on };
  },
);


// Only Inngest itself can confirm that a sleeping run was actually cancelled.
export const confirmWarmUpCancellation = inngest.createFunction(
  {
    id: "confirm-warm-up-cancellation",
    triggers: [
      { event: "inngest/function.cancelled", if: "event.data.function_id == 'lightbulb-agents-change-lightbulb'" },
    ],
  },
  async ({ event, step }) => {
    const original = event.data.event;
    if (original?.name !== "bulb/change.requested") return;
    const { building, jobId } = original.data;
    if (typeof building !== "string" || typeof jobId !== "string") return;

    await step.run("note-the-cancellation", () =>
      change(building, (house) => {
        if (findJob(house, jobId)?.status !== "warming") return;
        updateJob(house, jobId, { status: "cancelled", finishedAt: Date.now(), note: "Inngest confirmed cancellation." });
        fire(house, "Sleep and cancel", "Inngest confirmed that the sleeping run was cancelled.");
        say(house, "Pull chain", "Off during warm-up. Job cancelled, bulb stays dark.", jobId);
      }),
    );
  },
);
