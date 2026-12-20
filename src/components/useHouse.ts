"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Action } from "@/lib/actions";
import { type House, openJobs } from "@/lib/house";

const POLL_MS = 400;
// Tenants and bills keep trickling in for a while after the light goes on
const SETTLE_MS = 10_000;
const KEY = "lightbulb-building";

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
  const wake = useRef<() => void>(() => {});

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let last = "";
    let quietSince = Date.now();

    const tick = async () => {
      timer = undefined;
      if (stopped || document.hidden) return;
      running = true;
      try {
        const response = await fetch(`/api/house?building=${building()}`, { cache: "no-store" });
        if (response.ok && !stopped) {
          const text = await response.text();
          const next: House = JSON.parse(text);
          if (text !== last || openJobs(next).length > 0) quietSince = Date.now();
          last = text;
          setHouse(next);
        }
      } catch {
        // The worker is restarting; the next tick tries again
      }
      running = false;
      if (!stopped && Date.now() - quietSince < SETTLE_MS) timer = setTimeout(tick, POLL_MS);
    };

    wake.current = () => {
      quietSince = Date.now();
      if (!timer && !running) tick();
    };
    const onVisible = () => {
      if (!document.hidden) wake.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    tick();

    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const act = useCallback(async (action: Action) => {
    try {
      const response = await fetch("/api/act", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ building: building(), action }),
      });
      return response.ok ? "accepted" : response.status === 429 ? "busy" : "failed";
    } catch {
      return "failed";
    } finally {
      wake.current();
    }
  }, []);

  return { house, act };
}
