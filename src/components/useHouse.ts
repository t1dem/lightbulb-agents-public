"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Action } from "@/lib/actions";
import { type House, openJobs } from "@/lib/house";

const POLL_MS = 400;
// Tenants and bills keep trickling in for a while after the light goes on
const SETTLE_MS = 10_000;
// An open ticket that hasn't changed for this long is not coming back
const STALLED_MS = 45_000;
const KEY = "lightbulb-building";

export type Outcome =
  | { kind: "accepted" }
  /** The demo budget is spent until then. */
  | { kind: "busy"; retryAt: number }
  /** Too many open tickets in this building. */
  | { kind: "full" }
  | { kind: "failed" };

/** This tab's building. A new tab moves into a new one, with its own queue and its own garland. */
function building(): string {
  let id = sessionStorage.getItem(KEY);
  if (!id || !/^[a-z0-9]{8,32}$/.test(id)) {
    id = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    sessionStorage.setItem(KEY, id);
  }
  return id;
}

/**
 * The building's state, polled only while something is happening in it,
 * and a way to act on it. Acting wakes the polling up again.
 */
export function useBuilding() {
  const [house, setHouse] = useState<House | null>(null);
  const [stalled, setStalled] = useState(false);
  const wake = useRef<() => void>(() => {});
  const forget = useRef<() => void>(() => {});

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let last = "";
    let quietSince = Date.now();
    let changedAt = Date.now();
    let waiting = false;

    const tick = async () => {
      timer = undefined;
      if (stopped || document.hidden) return;
      running = true;
      const asked = building();
      try {
        const response = await fetch(`/api/house?building=${asked}`, { cache: "no-store" });
        if (response.ok && !stopped) {
          const text = await response.text();
          // You may have moved out while the answer was on its way
          if (asked === building()) {
            const next: House = JSON.parse(text);
            waiting = openJobs(next).length > 0;
            if (text !== last) changedAt = Date.now();
            if (text !== last || waiting) quietSince = Date.now();
            last = text;
            setHouse(next);
          }
        }
      } catch {
        // The worker is restarting; the next tick tries again
        if (waiting) quietSince = Date.now();
      }
      running = false;
      if (!stopped) setStalled(waiting && Date.now() - changedAt > STALLED_MS);
      if (!stopped && Date.now() - quietSince < SETTLE_MS) timer = setTimeout(tick, POLL_MS);
    };

    wake.current = () => {
      quietSince = Date.now();
      if (!timer && !running) tick();
    };
    forget.current = () => {
      last = "";
      waiting = false;
      changedAt = Date.now();
      setHouse(null);
      setStalled(false);
      wake.current();
    };
    const onVisible = () => {
      if (document.hidden) return;
      // Nobody was looking, so the ticket gets its full time again
      changedAt = Date.now();
      wake.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    tick();

    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const act = useCallback(async (action: Action): Promise<Outcome> => {
    // The building changes before the answer comes back, so start looking now
    wake.current();
    try {
      const response = await fetch("/api/act", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ building: building(), action }),
      });
      if (response.ok) return { kind: "accepted" };
      if (response.status !== 429) return { kind: "failed" };
      const { retryInMs }: { retryInMs?: number } = await response.json();
      return retryInMs === undefined ? { kind: "full" } : { kind: "busy", retryAt: Date.now() + retryInMs };
    } catch {
      return { kind: "failed" };
    } finally {
      wake.current();
    }
  }, []);

  /** Leaves a stuck building behind for a fresh one. */
  const moveOut = useCallback(() => {
    sessionStorage.removeItem(KEY);
    forget.current();
  }, []);

  return { house, stalled, act, moveOut };
}
