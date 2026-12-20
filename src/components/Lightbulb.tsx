"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import type { Action } from "@/lib/actions";
import { type House, type Job, type LogLine, NEIGHBOR_WAITS_S, PRIMITIVES, type Primitive, type Technique } from "@/lib/house";
import { TENANTS } from "@/lib/tenants";
import { unlockSound } from "./sound";
import { useBuilding } from "./useHouse";

// WebGL only exists in the browser
const Scene = dynamic(() => import("./Scene").then((m) => m.Scene), { ssr: false });

const PROGRESS: Job["status"][] = ["queued", "checking", "inspecting", "waiting-for-holder", "turning", "warming"];
const DONE: Job["status"][] = ["lit", "failed", "cancelled"];

// How long the page trusts your pull over the server: the switch is debounced for a second
const PULL_TRUST_MS = 3000;
// How long an agent's line stays on screen
const SUBTITLE_MS = 6000;
// A plain bulb change never reaches these; rush hour does
const RUSH_LIGHTS: Primitive[] = ["Fail fast", "Concurrency keys", "Priority", "Debounce"];
const CHANGE: Action = { type: "change", room: "hallway", base: "E27" };

/** The job worth looking at: the furthest along of the open ones, else the latest. */
function focusJob(house: House | null): Job | undefined {
  if (!house) return undefined;
  const open = house.jobs.filter((job) => !DONE.includes(job.status));
  if (open.length === 0) return house.jobs.at(-1);
  return open.reduce((best, job) => (PROGRESS.indexOf(job.status) > PROGRESS.indexOf(best.status) ? job : best));
}

const TURNING: Record<Technique, string> = {
  clockwise: "Turning it clockwise.",
  counterclockwise: "Turning it the other way. Bold.",
  "rotate-the-house": "Holding the bulb still. Rotating the house.",
};

function statusLine(job: Job, told: number): string {
  if (job.status === "waiting-for-holder" && !job.heldBy) return "Someone has to hold the ladder. You, or the neighbor.";
  switch (job.status) {
    case "queued":
      return "Ticket open. Waiting for the electrician.";
    case "checking":
      return "Checking the bulb fits the socket.";
    case "inspecting":
      return "Safety first. The ladder is being inspected.";
    case "waiting-for-holder":
      return job.heldBy ? "Ladder held. Climbing." : "The electrician needs someone to hold the ladder.";
    case "turning":
      return job.turns < 0 ? TURNING.counterclockwise : TURNING[job.technique ?? "clockwise"];
    case "warming":
      return "Warming up. Pull the chain or use the button to cancel.";
    case "lit": {
      const lit = job.finishedAt ? `Lit in ${Math.round((job.finishedAt - job.requestedAt) / 1000)} seconds.` : "Lit.";
      if (told === 0) return lit;
      return told < TENANTS.length ? `${lit} Telling the flats: ${told} of ${TENANTS.length}.` : `${lit} All nine flats know.`;
    }
    case "failed":
      return job.base !== "E27" ? "An E14 won't fit an E27 socket. Nobody retried." : (job.note ?? "The job failed.");
    case "cancelled":
      return "You pulled the chain mid warm-up. Job cancelled.";
  }
}

/** The answer to the question, counted as agents join the job. */
function Tally({ job }: { job: Job }) {
  const agents = `${job.agents.length} agent${job.agents.length === 1 ? "" : "s"}`;
  if (job.status === "lit") {
    // The neighbor is one of the agents; only you count as the human
    const humans = job.heldBy === "you" ? "One human" : "No humans";
    return (
      <p className="text-tungsten">
        {humans}, {agents}, {job.steps} steps.
      </p>
    );
  }
  if (DONE.includes(job.status)) return <p className="text-paper/55">{agents}, and no light.</p>;
  return <p className="text-paper/85">{agents} so far.</p>;
}

/** The latest thing an agent said, like a subtitle under the fixture. */
function Subtitle({ line }: { line: LogLine | undefined }) {
  if (!line || Date.now() - line.at > SUBTITLE_MS) return null;
  return (
    <p
      key={`${line.at}-${line.who}`}
      className="pointer-events-none absolute inset-x-0 top-[44%] mx-auto max-w-[30rem] -translate-y-[calc(100%+1rem)] xl:max-w-[20rem] animate-[subtitle_0.35s_ease-out] px-6 text-center text-[17px] leading-snug text-paper [text-shadow:var(--shade)] xl:top-auto xl:bottom-12 xl:translate-y-0 xl:text-[19px]"
    >
      <span className="text-paper/60">{line.who}.</span> {line.text}
    </p>
  );
}

/** How far along the garland is, and what lights the rest. */
function progress(fired: House["fired"] | undefined, rushNext: boolean): string {
  const lit = PRIMITIVES.filter((primitive) => fired?.[primitive]).length;
  if (lit === 0) return "Up top: twelve Inngest features. A bulb lights when a run uses it.";
  if (lit === PRIMITIVES.length) return "All twelve Inngest features lit up top.";
  if (lit === PRIMITIVES.length - 1 && !fired?.["Sleep and cancel"]) {
    return "11 of 12 lit. Change another bulb, then cancel during warm-up.";
  }
  return `${lit} of ${PRIMITIVES.length} Inngest features lit up top.${rushNext ? " Try rush hour next." : ""}`;
}

/** Seconds until the neighbor comes out to hold the ladder instead of you. */
function neighborIn(job: Job): number {
  if (!job.waitingSince) return 0;
  return Math.max(0, Math.ceil((job.waitingSince + NEIGHBOR_WAITS_S * 1000 - Date.now()) / 1000));
}

export function Lightbulb() {
  const { house, act } = useBuilding();
  const job = focusJob(house);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // Your last pull, shown right away while the debounced workflow catches up
  const [pull, setPull] = useState<{ on: boolean; at: number } | null>(null);
  const lightOn = pull && Date.now() - pull.at < PULL_TRUST_MS ? pull.on : (house?.lightOn ?? false);

  const open = job && !DONE.includes(job.status);
  const waitingForYou = job?.status === "waiting-for-holder" && !job.heldBy;
  const told = job ? (house?.tenants.filter((tenant) => tenant.jobId === job.id).length ?? 0) : 0;
  // After the first run, rush hour is the way to the bulbs a plain change can't reach
  const unlit = RUSH_LIGHTS.filter((primitive) => !house?.fired[primitive]);
  const rushNext = !!job && unlit.length > 0 && PRIMITIVES.every((p) => p === "Sleep and cancel" || house?.fired[p] || unlit.includes(p));
  const offerRush = !!job && unlit.length > 0;

  useEffect(() => {
    window.addEventListener("pointerdown", unlockSound, { capture: true });
    return () => window.removeEventListener("pointerdown", unlockSound, { capture: true });
  }, []);

  const run = useCallback(
    async (action: Action) => {
      setBusy(true);
      setActionError(null);
      try {
        const outcome = await act(action);
        if (outcome === "busy") setActionError("The electrician is busy. Try again later.");
        else if (outcome === "failed") setActionError("The dispatcher didn’t answer. Try again.");
      } finally {
        setBusy(false);
      }
    },
    [act],
  );

  const flipSwitch = useCallback((on: boolean) => {
    setPull({ on, at: Date.now() });
    setActionError(null);
    void act({ type: "flip", on }).then((outcome) => {
      if (outcome !== "accepted") {
        setPull(null);
        setActionError(outcome === "busy" ? "The electrician is busy. Try again later." : "The switch didn’t answer. Try again.");
      }
    });
  }, [act]);

  const pullChain = useCallback(() => {
    // The bulb is dead before anyone has changed it, so the first pull calls the electrician
    if (!job) {
      run(CHANGE);
      return;
    }
    flipSwitch(!lightOn);
  }, [flipSwitch, run, job, lightOn]);

  const seconds = job && waitingForYou ? neighborIn(job) : 0;

  return (
    <main className="relative h-dvh w-full overflow-hidden">
      {/* Dragging the chain must not scroll or zoom the page */}
      <div className="absolute inset-x-0 top-0 h-[44%] touch-none xl:h-full">
        <Scene
          job={job}
          lightOn={lightOn}
          onPull={pullChain}
          fired={house?.fired}
          everyone={house?.everyone}
          onRun={run}
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-b from-transparent to-night xl:hidden" />
      </div>

      {/* Darkens the corner behind the text instead of haloing every letter */}
      <div className="pointer-events-none absolute inset-0 hidden bg-[radial-gradient(ellipse_62%_58%_at_0%_100%,rgb(11_10_9/0.8),rgb(11_10_9/0.35)_55%,transparent_80%)] xl:block" />

      {/* Phones scroll the text under the fixture; wide screens put it in the bottom corner */}
      <div className="absolute inset-x-0 top-[44%] bottom-0 overflow-y-auto overscroll-contain xl:pointer-events-none xl:inset-0 xl:overflow-visible">
        <div className="mx-auto flex max-w-xl flex-col px-5 pt-4 pb-12 sm:px-8 xl:h-full xl:max-w-none xl:flex-row xl:items-end xl:p-12">
          <section
            // On wide screens the room the report needs waits below, so the question stays put when the first run starts
            className={`${job ? "" : actionError ? "xl:pb-[calc(0.65rem+1.25*clamp(1.35rem,1.75vw,1.7rem))] " : "xl:pb-[calc(3.11rem+1.25*clamp(1.35rem,1.75vw,1.7rem))] "}xl:pointer-events-auto xl:w-[27rem] xl:[text-shadow:0_1px_2px_rgb(11_10_9/0.5)]`}
          >
            <h1 className="text-balance text-[clamp(2.25rem,3.3vw,3.4rem)] font-semibold leading-[1.02] tracking-[-0.035em]">
              How many AI agents does it take to change a lightbulb?
            </h1>
            {/* Fixed heights: the block sits on the bottom edge, so a growing line would push the question up.
                Before the first run there is nothing to report, and the button sits right under the question. */}
            {job && (
              <div className="mt-5 h-[1.25em] text-[clamp(1.35rem,1.75vw,1.7rem)] font-medium leading-tight tracking-[-0.02em]">
                <Tally job={job} />
              </div>
            )}
            <p
              className={`text-pretty text-[17px] leading-snug text-paper/70 ${job ? "mt-1.5 min-h-[1.4em]" : actionError ? "mt-4" : ""}`}
              aria-live="polite"
            >
              {actionError ?? (job && statusLine(job, told))}
            </p>
            <div className="mt-6 flex h-12 items-center gap-5">
              {job?.status === "warming" ? (
                <button
                  type="button"
                  onClick={() => flipSwitch(false)}
                  className="h-12 rounded-full bg-paper px-6 text-[16px] font-semibold text-night hover:bg-tungsten [text-shadow:none]"
                >
                  Cancel warm-up
                </button>
              ) : waitingForYou ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run({ type: "hold", jobId: job.id })}
                  className="h-12 rounded-full bg-tungsten px-6 text-[16px] font-semibold text-night shadow-[inset_0_1px_0_rgb(255_255_255/0.45),0_10px_32px_-8px_rgb(255_176_103/0.65)] transition-[background-color,transform] duration-300 [text-shadow:none] hover:bg-paper active:translate-y-px"
                >
                  Hold the ladder
                  {/* The neighbor's tea is nearly done */}
                  {seconds > 0 && <span className="ml-2 font-medium text-night/60 tabular-nums">{seconds}</span>}
                </button>
              ) : (
                !open && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => run(offerRush ? { type: "rush" } : CHANGE)}
                      className="h-12 rounded-full bg-paper px-6 text-[16px] font-semibold text-night shadow-[inset_0_1px_0_rgb(255_255_255/0.6),0_10px_32px_-10px_rgb(0_0_0/0.7)] transition-[background-color,transform] duration-300 [text-shadow:none] hover:bg-tungsten active:translate-y-px disabled:opacity-50"
                    >
                      {offerRush ? "Start rush hour" : job ? "Change another bulb" : "Change the bulb"}
                    </button>
                    {offerRush && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => run(CHANGE)}
                        className="h-12 text-[16px] font-medium text-paper/75 underline decoration-paper/30 underline-offset-4 transition-colors duration-300 hover:text-tungsten hover:decoration-tungsten disabled:opacity-50"
                      >
                        Change another bulb
                      </button>
                    )}
                  </>
                )
              )}
            </div>
            {/* Two lines tall either way, so the block above doesn't hop when the text gets shorter */}
            <p className="mt-6 min-h-[2.75em] max-w-[22rem] text-balance text-[14px] leading-snug text-paper/50">
              {progress(house?.fired, rushNext)}
            </p>
          </section>
        </div>
      </div>

      <Subtitle line={house?.log.at(-1)} />
    </main>
  );
}
