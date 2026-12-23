import { serve } from "inngest/cloudflare";
import { inngest } from "../src/inngest/client";
import { bulbRequested, ladderHeld, switchFlipped } from "../src/inngest/events";
import { functions } from "../src/inngest/functions";
import { ActRequest, Building } from "../src/lib/actions";
import { addJob, type Base, findJob, openJobs, type Room, say, updateJob } from "../src/lib/house";
import { admit, change, readHouse } from "./store";

export { EveryoneObject } from "./everyone-object";
export { HouseObject } from "./house-object";

// Enough for rush hour on top of a normal ticket, not enough to bill a stranger's Inngest account all night
const MAX_OPEN_JOBS = 8;

// Workers call it as (request, env); the published type mixes that up with the Pages signature
const handleInngest = serve({ client: inngest, functions }) as unknown as (request: Request, env: Env) => Promise<Response>;

class DemoAtCapacity extends Error {}

type Ticket = { room: Room; base: Base };

/** Opens tickets and sends them to the electrician together, so a priority ticket can jump the ones before it. */
async function requestBulbs(building: string, tickets: Ticket[]) {
  const events = await change(building, (house) => {
    if (openJobs(house).length + tickets.length > MAX_OPEN_JOBS) throw new DemoAtCapacity();
    return tickets.map(({ room, base }) => {
      const jobId = crypto.randomUUID().slice(0, 8);
      const firstInBuilding = base === "E27" && !house.jobs.some((job) => job.base === "E27");
      addJob(house, { id: jobId, room, base });
      return bulbRequested.create({ jobId, building, room, base, firstInBuilding });
    });
  });
  try {
    await inngest.send(events);
  } catch (error) {
    await change(building, (house) => {
      for (const { data: { jobId } } of events) {
        if (findJob(house, jobId)?.status === "queued") {
          updateJob(house, jobId, { status: "failed", finishedAt: Date.now(), note: "The dispatcher could not send this ticket." });
        }
      }
    });
    throw error;
  }
  return events.map((event) => event.data.jobId);
}

async function flip(building: string, on: boolean) {
  await change(building, (house) => {
    house.switchFlips += 1;
  });
  await inngest.send(switchFlipped.create({ building, on }));
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function act(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a JSON action." }, { status: 400 });
  }
  const parsed = ActRequest.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.message }, { status: 400 });
  const { building, action } = parsed.data;

  // A bulb fans out to nine tenant jobs, so charge it more than a switch pull.
  const cost = action.type === "rush" ? 66 : action.type === "change" ? 20 : 1;
  const retryAt = await admit(cost);
  // For a moment after a deploy the old object can still answer, and its "yes" is `true`, not null
  if (typeof retryAt === "number") {
    // Sent as a wait, not a time, so a visitor's wrong clock can't stretch the countdown
    return Response.json({ error: "The demo budget is spent.", retryInMs: retryAt - Date.now() }, { status: 429 });
  }

  switch (action.type) {
    case "change":
      return Response.json({ jobId: (await requestBulbs(building, [action]))[0] });

    case "hold":
      // Marked right away, in case the click lands before the electrician starts waiting
      await change(building, (house) => {
        const job = findJob(house, action.jobId);
        if (job && !job.heldBy) job.heldBy = "you";
      });
      await inngest.send(ladderHeld.create({ jobId: action.jobId, building, by: "you" }));
      return Response.json({ ok: true });

    case "flip":
      await flip(building, action.on);
      return Response.json({ ok: true });

    case "rush": {
      // Rush hour: two tickets at once, a wrong bulb, a dark bathroom and someone yanking the chain
      await change(building, (house) => say(house, "Dispatcher", "Rush hour. Four tickets in one second."));
      await requestBulbs(building, [
        { room: "hallway", base: "E27" },
        { room: "kitchen", base: "E27" },
        { room: "hallway", base: "E14" },
        { room: "bathroom", base: "E27" },
      ]);
      for (let i = 0; i < 8; i++) {
        await flip(building, i % 2 === 1);
        await pause(120);
      }
      return Response.json({ ok: true });
    }
  }
}

async function house(url: URL) {
  const building = Building.safeParse(url.searchParams.get("building"));
  if (!building.success) return Response.json({ error: "Which building?" }, { status: 400 });
  return Response.json(await readHouse(building.data), { headers: { "cache-control": "no-store" } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    switch (url.pathname) {
      case "/api/inngest":
        return handleInngest(request, env);
      case "/api/house":
        return house(url);
      case "/api/act":
        if (request.method !== "POST") return new Response(null, { status: 405 });
        try {
          return await act(request);
        } catch (error) {
          if (error instanceof DemoAtCapacity) {
            return Response.json({ error: "The electrician is booked up." }, { status: 429 });
          }
          return Response.json({ error: "The dispatcher could not complete this action." }, { status: 503 });
        }
      default:
        return env.ASSETS.fetch(request);
    }
  },
} satisfies ExportedHandler<Env>;
