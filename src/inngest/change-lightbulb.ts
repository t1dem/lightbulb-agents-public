import { experiment, NonRetriableError } from "inngest";
import {
  fire,
  findJob,
  openJobs,
  PERSONA_NAMES,
  type Persona,
  say,
  stepDone,
  type Technique,
  updateJob,
  WARM_UP_S,
} from "@/lib/house";
import { TENANTS } from "@/lib/tenants";
import { change, recordEval } from "../../worker/store";
import { inngest } from "./client";
import { inspectLadder } from "./crew";
import { bulbRequested, holderNeeded, ladderHeld, tenantNotified, warmUpCancelled } from "./events";
import { askTurningAgent } from "./turning-agent";

const SOCKET = "E27";

// When the turning agent gives up on its own way, it does it the boring way
const CLOCKWISE = ["Fine. Righty-tighty.", "Quarter turn.", "Getting snug.", "Snug."];

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const changeLightbulb = inngest.createFunction(
  {
    id: "change-lightbulb",
    triggers: [bulbRequested],
    // One electrician per building: one step at a time, waiting doesn't count
    concurrency: { key: "event.data.building", limit: 1 },
    // A dark bathroom at night jumps the queue
    priority: { run: "event.data.room == 'bathroom' ? 120 : 0" },
    // Pulling the chain off during warm-up cancels the job
    cancelOn: [{ event: warmUpCancelled, if: "event.data.jobId == async.data.jobId && event.data.building == async.data.building" }],
  },
  async ({ event, step, group, runId }) => {
    const { jobId, building, room, base, firstInBuilding } = event.data;
    // Counts the step tools that aren't step.run, for the final tally
    let otherSteps = 0;

    await step.run("open-a-ticket", () =>
      change(building, (house) => {
        updateJob(house, jobId, { status: "checking", startedAt: Date.now() });
        stepDone(house, jobId, "Dispatcher");
        say(house, "Dispatcher", `Ticket for the ${room}. One bulb, ${base}.`, jobId);

        // Only the bathroom has priority. Tickets asked for before it and still waiting: it went ahead of them.
        const passed = house.jobs.slice(0, house.jobs.findIndex((job) => job.id === jobId)).filter((job) => job.status === "queued");
        if (room === "bathroom" && passed.length > 0) {
          const tickets = `${passed.length} earlier ticket${passed.length === 1 ? "" : "s"}`;
          fire(house, "Priority", `The dark bathroom went ahead of ${tickets}.`);
        }
      }),
    );

    await step.run("check-the-base", async () => {
      const fits = base === SOCKET;
      await change(building, (house) => {
        if (fits) {
          updateJob(house, jobId, { status: "inspecting" });
          stepDone(house, jobId, "Base checker");
          say(house, "Base checker", `${base} into ${SOCKET}. Threads match.`, jobId);
          return;
        }
        updateJob(house, jobId, { status: "failed", finishedAt: Date.now(), note: `${base} bulb, ${SOCKET} socket.` });
        say(house, "Base checker", `${base} in an ${SOCKET} socket. Retrying won't change the thread.`, jobId);
        fire(house, "Fail fast", `${base} bulb in an ${SOCKET} socket. Stopped on the first try, no retries.`);
      });
      // No amount of retrying makes a small bulb fit a big socket
      if (!fits) throw new NonRetriableError(`An ${base} bulb does not fit an ${SOCKET} socket`);
    });

    // Wait for the inspector's own function, with its own retries
    await step.invoke("inspect-the-ladder", { function: inspectLadder, data: { jobId, building } });
    otherSteps += 1;

    await step.run("ask-for-a-holder", () =>
      change(building, (house) => {
        updateJob(house, jobId, { status: "waiting-for-holder", waitingSince: Date.now() });
        fire(house, "Invoke", "The ladder inspector ran as his own function and reported back.");
        say(house, "Electrician", "Can someone hold the ladder?", jobId);
      }),
    );
    await step.sendEvent("knock-on-the-neighbor", holderNeeded.create({ jobId, building }));
    otherSteps += 1;

    // Pause until a human (or the neighbor) holds the ladder
    const held = await step.waitForEvent("wait-for-someone-to-hold-the-ladder", {
      event: ladderHeld,
      match: "data.jobId",
      timeout: "60s",
    });
    otherSteps += 1;

    if (held === null) {
      await step.run("give-up-safely", () =>
        change(building, (house) => {
          updateJob(house, jobId, { status: "failed", finishedAt: Date.now(), note: "Nobody held the ladder." });
          say(house, "Electrician", "Nobody held the ladder. Not climbing alone.", jobId);
        }),
      );
      return { lit: false };
    }

    await step.run("climb-the-ladder", () =>
      change(building, (house) => {
        const by = held.data.by;
        updateJob(house, jobId, { status: "turning", heldBy: by });
        stepDone(house, jobId, "Electrician");
        fire(house, "Wait for event", `Paused until ${by === "you" ? "you" : "the neighbor"} held the ladder.`);
        say(house, "Electrician", by === "you" ? "Thanks for holding it." : "Thanks, neighbor.", jobId);
      }),
    );

    const turnBulb = async (technique: Technique, lines: string[], prefix: string) => {
      for (const [i, line] of lines.entries()) {
        await step.run(`${prefix}-${i + 1}`, async () => {
          await pause(300);
          await change(building, (house) => {
            // Negative turns mean the bulb is coming loose
            const turns = technique === "counterclockwise" ? -(i + 1) : i + 1;
            updateJob(house, jobId, { turns, technique });
            stepDone(house, jobId, "Turning agent");
            say(house, "Turning agent", line, jobId);

            const others = openJobs(house).filter((other) => other.id !== jobId).length;
            if (others > 0) {
              fire(house, "Concurrency keys", `${others + 1} tickets open, one electrician, one step at a time.`);
            }
          });
        });
      }
      return technique !== "counterclockwise";
    };

    // Three prompts for the turning agent. Measure which one gets the bulb in instead of arguing.
    const personaRun = (persona: Persona) => async () => {
      const plan = await step.run(`ask-the-${persona}`, async () => {
        const answer = await askTurningAgent(persona);
        await change(building, (house) => updateJob(house, jobId, { persona, plannedBy: answer.by }));
        return answer;
      });
      return { persona, litFirstTry: await turnBulb(plan.technique, plan.lines, `turn-${persona}`) };
    };
    const { result, experimentRef } = await group.experiment("turning-agent-prompt", {
      variants: {
        "by-the-book": personaRun("by-the-book"),
        contrarian: personaRun("contrarian"),
        physicist: personaRun("physicist"),
      },
      // A new building sees the physicist first; after that the prompts take turns at random
      select: firstInBuilding
        ? experiment.fixed("physicist")
        : experiment.weighted({ "by-the-book": 34, contrarian: 33, physicist: 33 }),
    });
    const { persona, litFirstTry } = result;
    otherSteps += 1;

    if (!litFirstTry) await turnBulb("clockwise", CLOCKWISE, "admit-defeat-and-turn-clockwise");

    await step.run("start-the-warm-up", () =>
      change(building, (house) => {
        updateJob(house, jobId, { status: "warming", warmingSince: Date.now(), turns: 4 });
        // Power goes on with the warm-up, so a pull now means "off"
        house.lightOn = true;
        say(house, "Warm-up timer", "Filament warming up. Ten seconds. Pull the chain to cancel.", jobId);
      }),
    );
    // The run sleeps here; a warm-up cancel event ends it
    await step.sleep("let-the-filament-warm-up", `${WARM_UP_S}s`);
    otherSteps += 1;

    await step.run("let-there-be-light", () =>
      change(building, (house) => {
        updateJob(house, jobId, { status: "lit" });
        house.lightOn = true;
        stepDone(house, jobId, "Warm-up timer");
        say(house, "Electrician", `The ${room} is lit.`, jobId);
      }),
    );

    // Fan out: one event per flat, each its own run
    await step.sendEvent(
      "tell-every-tenant",
      TENANTS.map((tenant) => tenantNotified.create({ jobId, building, tenant: tenant.name, room })),
    );
    otherSteps += 1;

    await step.run("count-the-damage", () =>
      change(building, (house) => {
        const job = findJob(house, jobId);
        updateJob(house, jobId, { finishedAt: Date.now(), steps: (job?.steps ?? 0) + otherSteps });
        fire(house, "Fan-out", "One step, nine events, nine runs.");
      }),
    );

    // Report the score to Inngest before lighting the public Evals indicator.
    await step.run("submit-the-score", () =>
      inngest.score.experiment({ runId, name: "lit-on-first-try", value: litFirstTry, experiment: experimentRef }),
    );

    // Every visitor's runs add up to one score per prompt
    await step.run("score-the-prompt", async () => {
      const everyone = await recordEval(persona, litFirstTry);
      const { runs, litFirstTry: lit } = everyone[persona];
      await change(building, (house) => {
        house.everyone = everyone;
        fire(house, "Agent Evals", `The ${PERSONA_NAMES[persona]} prompt: lit first try in ${lit} of ${runs} runs.`);
      });
    });

    return { lit: true, persona, litFirstTry };
  },
);
