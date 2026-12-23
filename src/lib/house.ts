// What one building knows. Workflow steps change it through worker/store.ts, the page polls it.
// Everything here is plain data and plain functions, so the page can import the types too.

export const PRIMITIVES = [
  "Durable steps",
  "Fail fast",
  "Invoke",
  "Wait for event",
  "Sleep and cancel",
  "Concurrency keys",
  "Throttling",
  "Debounce",
  "Fan-out",
  "Priority",
  "Batching",
  "Agent Evals",
] as const;

export type Primitive = (typeof PRIMITIVES)[number];

export const ROOMS = ["hallway", "kitchen", "bathroom"] as const;
export type Room = (typeof ROOMS)[number];

export const BASES = ["E27", "E14"] as const;
export type Base = (typeof BASES)[number];

export const TECHNIQUES = ["clockwise", "counterclockwise", "rotate-the-house"] as const;
export type Technique = (typeof TECHNIQUES)[number];

/** The turning agent's three prompts, the variants of the experiment. */
export const PERSONAS = ["by-the-book", "contrarian", "physicist"] as const;
export type Persona = (typeof PERSONAS)[number];

export const PERSONA_NAMES: Record<Persona, string> = {
  "by-the-book": "by-the-book",
  contrarian: "contrarian",
  physicist: "physicist",
};

export type Tally = Record<Persona, { runs: number; litFirstTry: number }>;

export function emptyTally(): Tally {
  return {
    "by-the-book": { runs: 0, litFirstTry: 0 },
    contrarian: { runs: 0, litFirstTry: 0 },
    physicist: { runs: 0, litFirstTry: 0 },
  };
}

/** How long the neighbor finishes their tea before coming out to hold the ladder. */
export const NEIGHBOR_WAITS_S = 8;

/** How long the filament warms up. The run sleeps through it, and only then can it be cancelled. */
export const WARM_UP_S = 10;

export type JobStatus =
  | "queued"
  | "checking"
  | "inspecting"
  | "waiting-for-holder"
  | "turning"
  | "warming"
  | "lit"
  | "failed"
  | "cancelled";

export type Job = {
  id: string;
  room: Room;
  base: Base;
  requestedAt: number;
  startedAt?: number;
  finishedAt?: number;
  status: JobStatus;
  technique?: Technique;
  /** The prompt the experiment picked, and whether the model answered or the script stood in. */
  persona?: Persona;
  plannedBy?: "model" | "script";
  /** Quarter turns into the socket, 0 to 4. Negative while turning the wrong way. */
  turns: number;
  heldBy?: "you" | "neighbor";
  waitingSince?: number;
  warmingSince?: number;
  lobbySignIns?: number;
  inspections?: number;
  agents: string[];
  steps: number;
  note?: string;
};

export type LogLine = { at: number; jobId?: string; who: string; text: string };

export type Firing = { count: number; proof: string; at: number };

export type Bill = { at: number; readings: number; watts: number };

export type House = {
  jobs: Job[];
  log: LogLine[];
  fired: Partial<Record<Primitive, Firing>>;
  lightOn: boolean;
  switchFlips: number;
  switchDecisions: number;
  tenants: { at: number; jobId: string; name: string; text: string }[];
  bills: Bill[];
  /** Every visitor's runs, per prompt, as of this building's last scored run. */
  everyone: Tally | null;
};

export function emptyHouse(): House {
  return {
    jobs: [],
    log: [],
    fired: {},
    lightOn: false,
    switchFlips: 0,
    switchDecisions: 0,
    tenants: [],
    bills: [],
    everyone: null,
  };
}

export function findJob(house: House, jobId: string): Job | undefined {
  return house.jobs.find((job) => job.id === jobId);
}

export function addJob(house: House, job: Pick<Job, "id" | "room" | "base">) {
  house.jobs.push({ ...job, requestedAt: Date.now(), status: "queued", turns: 0, agents: [], steps: 0 });
}

export function updateJob(house: House, jobId: string, patch: Partial<Omit<Job, "id">>) {
  const job = findJob(house, jobId);
  if (job) Object.assign(job, patch);
}

/** Records one durable step for a job and, optionally, the agent who did it. */
export function stepDone(house: House, jobId: string, agent?: string) {
  const job = findJob(house, jobId);
  if (!job) return;
  job.steps += 1;
  if (agent && !job.agents.includes(agent)) job.agents.push(agent);
}

export function say(house: House, who: string, text: string, jobId?: string) {
  const { log } = house;
  log.push({ at: Date.now(), jobId, who, text });
  if (log.length > 200) log.splice(0, log.length - 200);
}

export function fire(house: House, primitive: Primitive, proof: string) {
  const prev = house.fired[primitive];
  house.fired[primitive] = { count: (prev?.count ?? 0) + 1, proof, at: Date.now() };
}

const DONE: JobStatus[] = ["lit", "failed", "cancelled"];

/** Jobs that are requested but not finished yet. */
export function openJobs(house: House): Job[] {
  return house.jobs.filter((job) => !DONE.includes(job.status));
}

/** The job warming up right now, if any. */
export function warmingJob(house: House): Job | undefined {
  return house.jobs.find((job) => job.status === "warming");
}
