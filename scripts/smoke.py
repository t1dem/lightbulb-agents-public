#!/usr/bin/env python3
"""Exercise the demo against an explicitly selected Worker and its real Inngest backend."""

import argparse
import json
import time
import urllib.parse
import urllib.request
import uuid

EXPECTED = {
    "Durable steps", "Fail fast", "Invoke", "Wait for event", "Sleep and cancel",
    "Concurrency keys", "Throttling", "Debounce", "Fan-out", "Priority",
    "Batching", "Agent Evals",
}
FINAL = {"lit", "failed", "cancelled"}


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url", help="Worker origin, e.g. http://localhost:8787")
    parser.add_argument("--require-model", action="store_true", help="Require a live Workers AI response")
    args = parser.parse_args()
    base_url = args.base_url.rstrip("/")
    parts = urllib.parse.urlsplit(base_url)
    if parts.scheme not in {"https", "http"} or not parts.hostname or parts.path or parts.query or parts.fragment or parts.username:
        parser.error("Provide an HTTP(S) origin with no path, query or credentials.")
    building = "qa" + uuid.uuid4().hex[:15]

    def request(action=None):
        headers = {"User-Agent": "lightbulb-agents-smoke/1.0"}
        if action is None:
            req = urllib.request.Request(f"{base_url}/api/house?building={building}", headers=headers)
        else:
            req = urllib.request.Request(
                f"{base_url}/api/act",
                data=json.dumps({"building": building, "action": action}).encode(),
                headers={**headers, "Content-Type": "application/json"},
            )
        with urllib.request.urlopen(req, timeout=10) as response:
            return json.load(response)

    def await_house(check, label, timeout=90):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            house = request()
            if check(house):
                return house
            time.sleep(0.25)
        raise TimeoutError(f"Timed out waiting for {label}")

    def job(house, job_id):
        return next((entry for entry in house["jobs"] if entry["id"] == job_id), {})

    def start_with_human_holder():
        job_id = request({"type": "change", "room": "hallway", "base": "E27"})["jobId"]
        await_house(lambda h: job(h, job_id).get("status") == "waiting-for-holder", "the ladder")
        request({"type": "hold", "jobId": job_id})
        return job_id

    require(not request()["jobs"], "Test building was not fresh")
    first = start_with_human_holder()
    ordinary = await_house(
        lambda h: len(h["tenants"]) == 9
        and sum(bill["readings"] for bill in h["bills"]) == 9
        and "Agent Evals" in h["fired"],
        "nine tenant runs, their bills, and an accepted experiment score",
    )
    require("Sleep and cancel" not in ordinary["fired"], "Normal sleep incorrectly awarded cancellation")
    ordinary_job = job(ordinary, first)
    require(ordinary_job["status"] == "lit" and ordinary_job["heldBy"] == "you", "Human did not wake the job")
    require(ordinary_job["lobbySignIns"] == 1 and ordinary_job["inspections"] == 2, "Inspector's durable replay failed")
    require(len({tenant["name"] for tenant in ordinary["tenants"]}) == 9, "Fan-out did not reach nine distinct tenants")
    require(1 < len(ordinary["bills"]) < 9 and all(b["readings"] <= 5 for b in ordinary["bills"]), "Readings were not batched")
    timestamps = sorted(tenant["at"] for tenant in ordinary["tenants"])
    require(timestamps[-1] - timestamps[0] >= 5_000, "Nine tenant runs were not throttled")
    require(ordinary["everyone"][ordinary_job["persona"]]["runs"] > 0, "Missing experiment tally")
    if args.require_model:
        require(ordinary_job["plannedBy"] == "model", "Workers AI used the fallback instead of the model")
    print("Ordinary: human wake, 1 sign-in / 2 inspections, 9 throttled tenant runs, "
          f"batches {[b['readings'] for b in ordinary['bills']]}, accepted eval ({ordinary_job['plannedBy']}).", flush=True)

    request({"type": "rush"})
    rush = await_house(
        lambda h: len(h["jobs"]) == 5 and all(j["status"] in FINAL for j in h["jobs"]) and (EXPECTED - {"Sleep and cancel"}) <= h["fired"].keys(),
        "all rush-hour jobs and the eleven non-cancellation indicators",
    )
    rush_jobs = rush["jobs"][1:]
    wrong = next(j for j in rush_jobs if j["base"] == "E14")
    require(wrong["status"] == "failed" and wrong.get("inspections", 0) == 0, "Wrong base did not stop at validation")
    bathroom = next(j for j in rush_jobs if j["room"] == "bathroom")
    require(bathroom["startedAt"] == min(j["startedAt"] for j in rush_jobs), "Bathroom did not start first")
    require(all(j.get("heldBy") == "neighbor" for j in rush_jobs if j["status"] == "lit"), "Neighbor fallback did not run")
    require("8 pulls" in rush["fired"]["Debounce"]["proof"], "Rush-hour chain pulls were not coalesced")
    require("Sleep and cancel" not in rush["fired"], "Rush hour incorrectly awarded cancellation")
    print("Rush: bathroom priority, wrong base failed fast, neighbor backups, 8 pulls -> 1 decision; 11/12 indicators, no false cancellation.")

    cancelled = start_with_human_holder()
    await_house(lambda h: job(h, cancelled).get("status") == "warming", "a sleeping warm-up")
    request({"type": "flip", "on": False})
    await_house(lambda h: job(h, cancelled).get("status") == "cancelled", "Inngest's confirmed cancellation")
    # Past the end of the ten-second warm-up, when an uncancelled run would have lit the bulb
    time.sleep(11)
    house = request()
    require(job(house, cancelled)["status"] == "cancelled" and not house["lightOn"], "Cancelled job resumed or stayed on")
    require(not any(tenant["jobId"] == cancelled for tenant in house["tenants"]), "Cancelled job still notified tenants")
    require(EXPECTED <= house["fired"].keys(), "Not all twelve primitives were demonstrated")
    require(house["fired"]["Sleep and cancel"]["proof"].startswith("Inngest confirmed"), "Cancellation proof missing")
    print("Cancelled: reached sleep, Inngest confirmed cancellation, no tenant runs after the sleep deadline; 12/12 indicators.", flush=True)


if __name__ == "__main__":
    main()
