"use client";

import { useCallback, useEffect, useState } from "react";
import { type Bill, emptyHouse, type Firing, type House, type Job, type LogLine, type Primitive } from "@/lib/house";

// What changed between two answers of /api/house, times in milliseconds from the start
type Frame = Partial<Pick<House, "lightOn" | "switchFlips" | "switchDecisions" | "everyone" | "tenants">> & {
  t: number;
  jobs?: (Partial<Job> & { id: string })[];
  fired?: Partial<Record<Primitive, Firing>>;
  bills?: Bill[];
  line?: LogLine;
};
type Recording = { recordedOn: string; frames: Frame[] };

const TICK_MS = 200;
const TIMES = ["requestedAt", "startedAt", "finishedAt", "waitingSince", "warmingSince"] as const;

/** The building as it was after the first `count` frames, with its clock moved to `start`. */
function houseAfter(frames: Frame[], count: number, start: number): House {
  const house = emptyHouse();
  const now = <T extends { at: number }>(entry: T): T => ({ ...entry, at: entry.at + start });
  for (const { t: _, jobs, fired, tenants, bills, line, ...rest } of frames.slice(0, count)) {
    Object.assign(house, rest);
    for (const change of jobs ?? []) {
      const patch = { ...change };
      for (const key of TIMES) if (patch[key] !== undefined) patch[key] += start;
      const job = house.jobs.find((entry) => entry.id === change.id);
      if (job) Object.assign(job, patch);
      else house.jobs.push(patch as Job);
    }
    for (const [primitive, firing] of Object.entries(fired ?? {})) house.fired[primitive as Primitive] = now(firing);
    house.tenants.push(...(tenants ?? []).map(now));
    house.bills.push(...(bills ?? []).map(now));
    if (line) house.log = [now(line)];
  }
  return house;
}

/** A real run of the full tour, recorded on the live site, for when the live site can't run one. */
export function useTour() {
  const [recording, setRecording] = useState<Recording | null>(null);
  const [start, setStart] = useState(0);
  const [played, setPlayed] = useState<{ house: House; seconds: number } | null>(null);

  const length = recording?.frames.at(-1)?.t ?? 0;

  const play = useCallback(async () => {
    const response = await fetch("/recorded-tour.json");
    if (!response.ok) throw new Error("The recording is missing");
    setRecording(await response.json());
    setStart(Date.now());
  }, []);
  const stop = useCallback(() => {
    setRecording(null);
    setPlayed(null);
  }, []);
  const skip = useCallback(() => setStart(Date.now() - length), [length]);

  useEffect(() => {
    if (!recording) return;
    const { frames } = recording;
    let shown = -1;
    let house = emptyHouse();
    const tick = () => {
      const elapsed = Math.min(Date.now() - start, length);
      const next = frames.findIndex((frame) => frame.t > elapsed);
      const count = next < 0 ? frames.length : next;
      if (count !== shown) house = houseAfter(frames, count, start);
      shown = count;
      setPlayed({ house, seconds: Math.floor(elapsed / 1000) });
      if (count === frames.length) clearInterval(timer);
    };
    const timer = setInterval(tick, TICK_MS);
    tick();
    return () => clearInterval(timer);
  }, [recording, start, length]);

  return {
    house: played?.house ?? null,
    seconds: played?.seconds ?? 0,
    length: Math.floor(length / 1000),
    recordedOn: recording?.recordedOn,
    play,
    stop,
    skip,
  };
}
