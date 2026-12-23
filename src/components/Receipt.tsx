import type { Job } from "@/lib/house";

// Made up, and the receipt says so
const RATES = { agent: 85, step: 4, rotation: 2400 };

const dollars = (amount: number) => `$${amount.toLocaleString("en-US")}`;
const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

function Row({ what, sum }: { what: string; sum: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt>{what}</dt>
      <dd className="shrink-0">{sum}</dd>
    </div>
  );
}

/** What the lightbulb came to. The counts and the time are the run's own; only the prices are a joke. */
export function Receipt({ jobs }: { jobs: Job[] }) {
  const agents = jobs.reduce((sum, job) => sum + job.agents.length, 0);
  const steps = jobs.reduce((sum, job) => sum + job.steps, 0);
  const rotations = jobs.filter((job) => job.technique === "rotate-the-house" && job.turns === 4).length;
  const lit = jobs.filter((job) => job.status === "lit").length;
  const from = Math.min(...jobs.map((job) => job.requestedAt));
  const to = Math.max(...jobs.map((job) => job.finishedAt ?? job.requestedAt));
  const total = agents * RATES.agent + steps * RATES.step + rotations * RATES.rotation;

  return (
    <aside aria-label="Receipt" className="receipt">
      <p className="receipt-title">Building Utility Co.</p>
      <p className="receipt-sub">
        {jobs.length === 1 ? `1 lightbulb, ${jobs[0].room}` : `${count(jobs.length, "ticket")}, ${count(lit, "bulb")} lit`}
      </p>
      <dl>
        <Row what={jobs.length === 1 ? count(agents, "agent") : count(agents, "agent call-out")} sum={dollars(agents * RATES.agent)} />
        <Row what={count(steps, "step")} sum={dollars(steps * RATES.step)} />
        {rotations > 0 && <Row what={count(rotations, "house rotation")} sum={dollars(rotations * RATES.rotation)} />}
        <Row what={`${Math.round((to - from) / 1000)} s ${jobs.length === 1 ? "in the dark" : "of your time"}`} sum="no charge" />
        <div className="receipt-total">
          <Row what="Total" sum={dollars(total)} />
        </div>
      </dl>
      <p className="receipt-note">Real counts, made-up prices.</p>
    </aside>
  );
}
