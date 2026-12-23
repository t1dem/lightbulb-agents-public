"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Action } from "@/lib/actions";
import { type House, type Job, type LogLine, NEIGHBOR_WAITS_S, PRIMITIVES, type Primitive, type Technique, WARM_UP_S } from "@/lib/house";
import { TENANTS } from "@/lib/tenants";
import { Receipt } from "./Receipt";
import { unlockSound } from "./sound";
import { houseTurn } from "./turn";
import { type Outcome, useBuilding } from "./useHouse";
import { useTour } from "./useTour";

// WebGL only exists in the browser
const Scene = dynamic(() => import("./Scene").then((m) => m.Scene), { ssr: false });

const PROGRESS: Job["status"][] = ["queued", "checking", "inspecting", "waiting-for-holder", "turning", "warming"];
const DONE: Job["status"][] = ["lit", "failed", "cancelled"];

// How long the page trusts your pull over the server: the switch is debounced for a second
const PULL_TRUST_MS = 3000;
// How long an agent's line stays on screen
const SUBTITLE_MS = 6000;
// A cancel takes about this long to reach the sleeping run (debounce, one run, one event), measured on
// production. The button counts down to the last click that still works, not to the end of the sleep.
const CANCEL_TAKES_S = 3;
// A plain bulb change never reaches these; rush hour does
const RUSH_LIGHTS: Primitive[] = ["Fail fast", "Concurrency keys", "Priority", "Debounce"];
const CHANGE: Action = { type: "change", room: "hallway", base: "E27" };
const CALLED = { status: "queued", turns: 0 } as const;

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
      if (job.turns < 0) return TURNING.counterclockwise;
      return job.technique ? TURNING[job.technique] : "Deciding which way to turn it.";
    case "warming":
      return "The run is asleep until it’s warm.";
    case "lit": {
      const lit = job.finishedAt ? `Lit in ${Math.round((job.finishedAt - job.requestedAt) / 1000)} seconds.` : "Lit.";
      if (told === 0) return lit;
      return told < TENANTS.length ? `${lit} Telling the flats: ${told} of ${TENANTS.length}.` : `${lit} All nine flats know.`;
    }
    case "failed":
      return job.base !== "E27" ? "An E14 won't fit an E27 socket. Nobody retried." : (job.note ?? "The job failed.");
    case "cancelled":
      return "Cancelled in its sleep. The bulb stays dark.";
  }
}

/** The answer to the question, counted as agents join the job. */
function Tally({ job }: { job: Job }) {
  if (job.agents.length === 0 && !DONE.includes(job.status)) return <p className="text-tungsten">Calling the dispatcher…</p>;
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
  if (DONE.includes(job.status)) return <p className="text-paper/90">{agents}, and no light.</p>;
  if (job.status === "turning" && job.technique === "rotate-the-house") return <HouseAngle turns={job.turns} />;
  return <p className="text-paper/90">{agents} so far.</p>;
}

/** The physicist's own measurement, read off the turning scene. */
function HouseAngle({ turns }: { turns: number }) {
  const house = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = 0;
    const read = () => {
      const angle = Math.round(Math.min(Math.max(turns * 90 - houseTurn.left, 0), 360));
      if (house.current) house.current.textContent = `${angle}°`;
      frame = requestAnimationFrame(read);
    };
    read();
    return () => cancelAnimationFrame(frame);
  }, [turns]);
  return (
    <p className="text-tungsten">
      House <span ref={house} />, bulb 0°.
    </p>
  );
}

/** The latest thing an agent said, like a subtitle under the fixture. */
function Subtitle({ line }: { line: LogLine | undefined }) {
  if (!line || Date.now() - line.at > SUBTITLE_MS) return null;
  return (
    <p
      key={`${line.at}-${line.who}`}
      className="pointer-events-none absolute inset-x-0 top-[44%] mx-auto max-w-[30rem] -translate-y-[calc(100%+1rem)] xl:max-w-[20rem] animate-[subtitle_0.35s_ease-out] px-6 text-center text-[17px] leading-snug text-paper [text-shadow:var(--shade)] xl:top-auto xl:bottom-12 xl:translate-y-0 xl:text-[19px]"
    >
      <span className="text-paper/75">{line.who}.</span> {line.text}
    </p>
  );
}

/** How far along the garland is, and the way to the bulbs a plain change can't reach. */
function Progress({ fired, rushLeft }: { fired: House["fired"] | undefined; rushLeft: number }) {
  const lit = PRIMITIVES.filter((primitive) => fired?.[primitive]).length;
  return (
    <p className={`mt-6 text-pretty ${SMALL}`}>
      <span className={`font-semibold tabular-nums ${lit > 0 ? "text-tungsten" : "text-paper"}`}>
        {lit} / {PRIMITIVES.length}
      </span>{" "}
      Inngest features lit.{rushLeft > 0 && ` Rush hour lights ${["one", "two", "three", "four"][rushLeft - 1]} more.`}
    </p>
  );
}

/** Seconds until the neighbor comes out to hold the ladder instead of you. */
function neighborIn(job: Job): number {
  if (!job.waitingSince) return 0;
  return Math.max(0, Math.ceil((job.waitingSince + NEIGHBOR_WAITS_S * 1000 - Date.now()) / 1000));
}

/** Seconds left to click cancel and still beat the filament. */
function cancelIn(job: Job): number {
  if (!job.warmingSince) return 0;
  return Math.max(0, Math.ceil((job.warmingSince + (WARM_UP_S - CANCEL_TAKES_S) * 1000 - Date.now()) / 1000));
}

type Trouble = Exclude<Outcome, { kind: "accepted" }> | { kind: "stalled" };

/** "0:42", "5 h 12 min" or "2 d 4 h" */
function wait(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  if (seconds < 3600) return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const hours = Math.floor(seconds / 3600);
  return hours < 24 ? `${hours}\u00a0h ${Math.floor((seconds % 3600) / 60)}\u00a0min` : `${Math.floor(hours / 24)}\u00a0d ${hours % 24}\u00a0h`;
}

/** Why nothing is happening: a headline, and the plain reason under it. */
function explain(trouble: Trouble): [string, string] {
  switch (trouble.kind) {
    case "busy": {
      const left = trouble.retryAt - Date.now();
      const headline =
        left <= 60_000 ? "Union break." : left <= 86_400_000 ? "The electrician went home." : "We’re out of electrician.";
      return [`${headline} Back in ${wait(left)}.`, "All visitors share one Inngest budget. It’s spent."];
    }
    case "full":
      return ["The electrician has two hands.", "Eight tickets are open already. Let a few finish."];
    case "failed":
      return ["Nobody’s picking up.", "The live demo didn’t answer."];
    case "stalled":
      return ["The electrician wandered off.", "This ticket hasn’t moved for 45 seconds."];
  }
}

// The page has two text sizes under the question: this one, and the answer's
const SMALL = "text-[clamp(17px,0.98vw,20px)] leading-snug text-paper/80";

const PILL =
  "h-12 shrink-0 whitespace-nowrap rounded-full px-6 text-[17px] font-semibold text-night transition-[background-color,transform] duration-300 [text-shadow:none] active:translate-y-px disabled:opacity-50";
const MAIN = `${PILL} bg-paper shadow-[0_10px_32px_-10px_rgb(0_0_0/0.7)] hover:bg-tungsten`;
// For a click that has a deadline
const URGENT = `${PILL} bg-tungsten shadow-[0_10px_32px_-8px_rgb(255_176_103/0.65)] hover:bg-paper`;
const LINK =
  "h-12 shrink-0 whitespace-nowrap text-[17px] font-medium text-paper/85 underline decoration-paper/30 underline-offset-4 transition-colors duration-300 hover:text-tungsten hover:decoration-tungsten disabled:opacity-50";

export function Lightbulb() {
  const live = useBuilding();
  const { act, moveOut } = live;
  const tour = useTour();
  const replaying = tour.house !== null;
  const house = tour.house ?? live.house;
  const [busy, setBusy] = useState(false);
  // How many jobs there were when you asked for more; the page answers before the server does
  const [calling, setCalling] = useState<number | null>(null);
  const [refused, setRefused] = useState<Trouble | null>(null);
  // The job you asked to cancel
  const [cancelling, setCancelling] = useState<string | null>(null);
  // Your last pull, shown right away while the debounced workflow catches up
  const [pull, setPull] = useState<{ on: boolean; at: number } | null>(null);

  const isCalling = !replaying && calling !== null && (house?.jobs.length ?? 0) <= calling;
  const job = isCalling ? undefined : focusJob(house);
  const lightOn = isCalling ? false : pull && Date.now() - pull.at < PULL_TRUST_MS ? pull.on : (house?.lightOn ?? false);

  const open = job && !DONE.includes(job.status);
  const waitingForYou = job?.status === "waiting-for-holder" && !job.heldBy;
  const told = job ? (house?.tenants.filter((tenant) => tenant.jobId === job.id).length ?? 0) : 0;
  // After the first run, rush hour is the way to the bulbs a plain change can't reach
  const unlit = RUSH_LIGHTS.filter((primitive) => !house?.fired[primitive]);
  const rushNext = !!job && unlit.length > 0 && PRIMITIVES.every((p) => p === "Sleep and cancel" || house?.fired[p] || unlit.includes(p));
  const offerRush = !!job && unlit.length > 0;
  const allLit = PRIMITIVES.every((primitive) => house?.fired[primitive]);
  const cancelNext = !allLit && PRIMITIVES.every((p) => p === "Sleep and cancel" || house?.fired[p]);

  const trouble: Trouble | null = replaying ? null : live.stalled ? { kind: "stalled" } : refused;
  const [headline, reason] = trouble ? explain(trouble) : [];

  // Count down to the budget's return, then forget the refusal
  const [, setSecond] = useState(0);
  useEffect(() => {
    if (refused?.kind !== "busy") return;
    const { retryAt } = refused;
    const timer = setInterval(() => (Date.now() >= retryAt ? setRefused(null) : setSecond((second) => second + 1)), 1000);
    return () => clearInterval(timer);
  }, [refused]);

  useEffect(() => {
    window.addEventListener("pointerdown", unlockSound, { capture: true });
    return () => window.removeEventListener("pointerdown", unlockSound, { capture: true });
  }, []);

  const jobs = live.house?.jobs.length ?? 0;
  const run = useCallback(
    async (action: Action) => {
      setBusy(true);
      setRefused(null);
      if (action.type !== "hold") {
        setCalling(jobs);
        setPull(null);
      }
      try {
        const outcome = await act(action);
        if (outcome.kind !== "accepted") {
          setRefused(outcome);
          setCalling(null);
        }
      } finally {
        setBusy(false);
      }
    },
    [act, jobs],
  );

  const warmingId = job?.status === "warming" ? job.id : null;
  const flipSwitch = useCallback((on: boolean) => {
    setPull({ on, at: Date.now() });
    setRefused(null);
    if (!on && warmingId) setCancelling(warmingId);
    void act({ type: "flip", on }).then((outcome) => {
      if (outcome.kind !== "accepted") {
        setPull(null);
        setCancelling(null);
        setRefused(outcome);
      }
    });
  }, [act, warmingId]);

  const pullChain = useCallback(() => {
    // The recording plays the same whatever you pull
    if (replaying || isCalling) return;
    // The bulb is dead before anyone has changed it, so the first pull calls the electrician
    if (!job) {
      run(CHANGE);
      return;
    }
    flipSwitch(!lightOn);
  }, [replaying, isCalling, flipSwitch, run, job, lightOn]);

  const watchTour = useCallback(() => {
    setRefused(null);
    tour.play().catch(() => setRefused({ kind: "failed" }));
  }, [tour.play]);

  const seconds = !job ? 0 : waitingForYou ? neighborIn(job) : job.status === "warming" ? cancelIn(job) : 0;
  const isCancelling = job?.status === "warming" && cancelling === job.id;
  const tooLate = !replaying && job?.status === "lit" && cancelling === job.id && !allLit;
  const status = trouble
    ? reason
    : isCalling || !job
      ? null
      : tooLate
        ? "Too late, it caught."
        : isCancelling
          ? "Asking Inngest to cancel it."
          : statusLine(job, told);
  // One slip per finished job, and one for the whole evening once all twelve are lit
  const billed = !house || !job || open ? [] : allLit ? house.jobs : job.status === "lit" && job.finishedAt ? [job] : [];

  return (
    <main className="relative h-dvh w-full overflow-hidden">
      {/* Dragging the chain must not scroll or zoom the page */}
      <div className="scene absolute inset-x-0 top-0 h-[44%] touch-none xl:h-full">
        <Scene
          // The old bulb comes out as soon as you ask
          job={isCalling ? CALLED : job}
          lightOn={lightOn}
          onPull={pullChain}
          fired={house?.fired}
          everyone={house?.everyone}
          onRun={replaying ? undefined : run}
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-b from-transparent to-night xl:hidden" />
      </div>

      {/* Darkens the corner behind the text instead of haloing every letter */}
      <div className="pointer-events-none absolute inset-0 hidden bg-[radial-gradient(ellipse_62%_58%_at_0%_100%,rgb(11_10_9/0.8),rgb(11_10_9/0.35)_55%,transparent_80%)] xl:block" />

      {/* Phones scroll the text under the fixture; wide screens put it in the bottom corner */}
      <div className="absolute inset-x-0 top-[44%] bottom-0 overflow-y-auto overscroll-contain xl:pointer-events-none xl:inset-0 xl:overflow-visible">
        <div className="mx-auto flex max-w-xl flex-col gap-8 px-5 pt-4 pb-12 sm:px-8 xl:h-full xl:max-w-none xl:flex-row xl:items-end xl:justify-between xl:p-12">
          <section className="xl:pointer-events-auto xl:w-[clamp(28rem,27vw,34rem)] xl:[text-shadow:0_1px_2px_rgb(11_10_9/0.5)]">
            {replaying && (
              <p className="mb-4 text-[17px] font-semibold leading-snug text-tungsten">Recorded live run (Cloudflare prod, 12/12)</p>
            )}
            <h1 className="text-balance text-[clamp(2.25rem,3.3vw,3.4rem)] max-[359px]:text-[1.9rem] font-semibold leading-[1.02] tracking-[-0.035em]">
              How many AI agents does it take to change a lightbulb?
            </h1>
            {/* A fixed height on wide screens: the block sits on the bottom edge, so a growing line would push the question up */}
            <div
              className="mt-5 text-pretty text-[clamp(1.35rem,1.75vw,1.9rem)] max-[359px]:mt-3 max-[359px]:text-[1.15rem] font-medium leading-tight tracking-[-0.02em] min-h-[2.5em]"
              aria-live="polite"
            >
              {trouble && !(open && trouble.kind !== "stalled") ? (
                <p className="text-tungsten">{headline}</p>
              ) : isCalling ? (
                <p className="text-tungsten">Calling the dispatcher…</p>
              ) : job ? (
                <Tally job={job} />
              ) : (
                <p className="text-paper/90">Last time: 7 agents, 16 steps, one house rotation and 47 seconds.</p>
              )}
              {status && <p className={`mt-1 tracking-normal font-normal ${SMALL}`}>{status}</p>}
            </div>
            <div className="mt-6 flex flex-col items-start gap-x-5 gap-y-1 min-[360px]:min-h-12 min-[360px]:flex-row min-[360px]:items-center">
              {replaying ? (
                <>
                  <button type="button" onClick={tour.stop} className={MAIN}>
                    Back to the live demo
                  </button>
                  {tour.seconds < tour.length && (
                    <button type="button" onClick={tour.skip} className={LINK}>
                      Skip to 12 / 12
                    </button>
                  )}
                </>
              ) : trouble?.kind === "stalled" ? (
                <>
                  <button type="button" onClick={moveOut} className={MAIN}>
                    Move to a new building
                  </button>
                  <button type="button" onClick={watchTour} className={LINK}>
                    Watch a recording
                  </button>
                </>
              ) : trouble?.kind === "busy" && !open ? (
                <button type="button" onClick={watchTour} className={MAIN}>
                  Watch the recorded tour
                </button>
              ) : trouble?.kind === "failed" && !open ? (
                <>
                  <button type="button" onClick={() => run(offerRush ? { type: "rush" } : CHANGE)} className={MAIN}>
                    Try again
                  </button>
                  <button type="button" onClick={watchTour} className={LINK}>
                    Watch a recording
                  </button>
                </>
              ) : job?.status === "warming" ? (
                <button type="button" disabled={isCancelling} onClick={() => flipSwitch(false)} className={URGENT}>
                  {isCancelling ? "Cancelling…" : "Cancel warm-up"}
                  {!isCancelling && seconds > 0 && <span className="ml-2 font-medium text-night/70 tabular-nums">{seconds}</span>}
                </button>
              ) : waitingForYou ? (
                <button type="button" disabled={busy} onClick={() => run({ type: "hold", jobId: job.id })} className={URGENT}>
                  Hold the ladder
                  {/* The neighbor's tea is nearly done */}
                  {seconds > 0 && <span className="ml-2 font-medium text-night/70 tabular-nums">{seconds}</span>}
                </button>
              ) : (
                !open && (
                  <>
                    <button
                      type="button"
                      disabled={busy || isCalling}
                      onClick={() => run(offerRush ? { type: "rush" } : CHANGE)}
                      className={MAIN}
                    >
                      {offerRush
                        ? "Start rush hour"
                        : cancelNext
                          ? "Change one more, then cancel it"
                          : job
                            ? "Change another bulb"
                            : "Change the bulb"}
                    </button>
                    {offerRush && (
                      <button type="button" disabled={busy} onClick={() => run(CHANGE)} className={LINK}>
                        Change another bulb
                      </button>
                    )}
                  </>
                )
              )}
            </div>
            <Progress fired={house?.fired} rushLeft={rushNext && !open ? unlit.length : 0} />
          </section>
          {billed.length > 0 && !trouble && <Receipt key={billed.length} jobs={billed} />}
        </div>
      </div>

      <Subtitle line={isCalling ? undefined : house?.log.at(-1)} />
    </main>
  );
}
