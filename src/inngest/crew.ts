import { RetryAfterError } from "inngest";
import { findJob, fire, NEIGHBOR_WAITS_S, say, stepDone, updateJob } from "@/lib/house";
import { change, readHouse } from "../../worker/store";
import { inngest } from "./client";
import { holderNeeded, ladderHeld, ladderInspectionRequested } from "./events";

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

// The safety inspector is flaky, so he gets his own function and retry policy.
export const inspectLadder = inngest.createFunction(
  { id: "inspect-ladder", retries: 3, triggers: [ladderInspectionRequested] },
  async ({ event, step, attempt }) => {
    const { jobId, building } = event.data;

    // Finished once, so the retry below skips it. The counter on the job proves it.
    await step.run("sign-in-at-the-lobby", () =>
      change(building, (house) => {
        const job = findJob(house, jobId);
        updateJob(house, jobId, { lobbySignIns: (job?.lobbySignIns ?? 0) + 1 });
      }),
    );

    return step.run("inspect-every-rung", async () => {
      await change(building, (house) => {
        const job = findJob(house, jobId);
        updateJob(house, jobId, { inspections: (job?.inspections ?? 0) + 1 });
      });
      if (attempt === 0) {
        await change(building, (house) => say(house, "Ladder inspector", "On a coffee break. Back in one second.", jobId));
        // Retry soon, not with the default backoff
        throw new RetryAfterError("Inspector is on a coffee break", 1000);
      }
      await change(building, (house) => {
        const job = findJob(house, jobId);
        const inspections = job?.inspections ?? 0;
        const signIns = job?.lobbySignIns ?? 0;
        stepDone(house, jobId, "Ladder inspector");
        say(house, "Ladder inspector", "Seven rungs, zero wobbles. Certified.", jobId);
        fire(
          house,
          "Durable steps",
          `Inspected ${times(inspections)}, signed in at the lobby ${times(signIns)}. The retry skipped the finished step.`,
        );
      });
      return { certified: true, rungs: 7 };
    });
  },
);

// If nobody holds the ladder in time, a neighbor comes out to help.
export const neighborHoldsLadder = inngest.createFunction(
  { id: "neighbor-holds-ladder", triggers: [holderNeeded] },
  async ({ event, step }) => {
    const { jobId, building } = event.data;

    // The page counts these seconds down on the button
    await step.sleep("finish-tea", `${NEIGHBOR_WAITS_S}s`);

    // You may have clicked before the electrician started listening; then the neighbor passes it on
    const holder = await step.run("check-the-hallway", async () => {
      const job = findJob(await readHouse(building), jobId);
      if (job?.status !== "waiting-for-holder") return null;
      return job.heldBy === "you" ? "you" : "neighbor";
    });
    if (!holder) return { held: false };

    if (holder === "neighbor") {
      await step.run("put-the-mug-down", () =>
        change(building, (house) => {
          updateJob(house, jobId, { heldBy: "neighbor" });
          stepDone(house, jobId, "Neighbor");
          say(house, "Neighbor", "Nobody came? I've got it. Go.", jobId);
        }),
      );
    }

    await step.sendEvent("hold-the-ladder", ladderHeld.create({ jobId, building, by: holder }));

    return { held: true, by: holder };
  },
);
