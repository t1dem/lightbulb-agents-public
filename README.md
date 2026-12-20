<div align="center">

# Lightbulb Agents

**How many AI agents does it take to change a lightbulb?<br>Six, plus you holding the ladder. Fifteen steps, if nobody turns it the wrong way.**

[Live demo](https://lightbulb-agents.t1demdev.workers.dev/) · [Try all twelve](#try-it) · [The twelve primitives](#the-twelve-primitives) · [Run it locally](#run-it-locally) · [Status](#status)

<img src="docs/lit.jpg" width="880" alt="The room after a finished job: the ceiling bulb is on, all twelve small bulbs on the string are lit, and the page reads One human, 6 agents, 15 steps">

</div>

| Someone has to hold the ladder | The physicist turns the house | Cancelled during warm-up |
|---|---|---|
| <img src="docs/ladder.jpg" width="250" alt="A new bulb hangs just below the open ceiling socket"> | <img src="docs/house-turning.jpg" width="250" alt="The ceiling, the string of bulbs and the pull chain swing around a bulb that stays still"> | <img src="docs/cancelled.jpg" width="250" alt="The string of small bulbs is lit, the ceiling bulb stays dark"> |
| The electrician won't climb alone. You have eight seconds before the neighbor does it. | The bulb doesn't move. The ceiling, the string and the chain go around it. | The job stops in its sleep. That lights the last of the twelve small bulbs. |

You click one button in a dark 3D room. A dispatcher opens a ticket, an inspector certifies the ladder, an electrician refuses to climb until someone holds it, and a physicist keeps the bulb perfectly still while the whole house rotates around it. Then nine neighbors hear about it, and the utility company sends the bills.

Each of those is an [Inngest](https://www.inngest.com) step, event or function run. A string of twelve small bulbs hangs across the ceiling, one per Inngest primitive, and each lights up when a run uses it.

Built for [12 Days of Weird Workflows](https://www.inngest.com/12-days-of-workflows) by Inngest × CodeTV.

## Changing one lightbulb

1. **The dispatcher** opens a ticket. **The base checker** confirms that an E27 bulb fits an E27 socket.
2. **The ladder inspector** signs in at the lobby, then goes on a coffee break. His step fails and runs again a second later. He doesn't sign in twice.
3. **The electrician** asks someone to hold the ladder, and the run pauses. Click **Hold the ladder**, or wait eight seconds for the neighbor to finish their tea and do it.
4. **The turning agent** gets one of three prompts and says a line with every quarter turn:
   - *By-the-book* follows the manual and quotes page numbers.
   - *Contrarian* is sure the manual has it backwards. If the bulb comes out, the agent gives up and turns it clockwise.
   - *Physicist* never turns a bulb. The house goes around instead. The first bulb in your building always gets this prompt.
5. **The warm-up timer** gives the filament five seconds. Cancel now, by button or by chain, and the job is off.
6. **The light comes on.** Nine tenants hear the news, three every three seconds, and switch on their own lights. Their meter readings are billed in batches of up to five.

When it's over, the page answers its own question: "One human, 6 agents, 15 steps." If the neighbor held the ladder, it's "No humans, 7 agents, 16 steps."

Only the turning agent talks to a language model. The rest of the crew is ordinary code with a job title.

## Try it

One ordinary bulb can't show everything, so the full tour has three parts. Stay in one tab: a new tab moves you into a new building.

1. **Change the bulb.** Click **Change the bulb**, then **Hold the ladder**. Wait for the tenants and their bills. Seven of the twelve bulbs light up.
2. **Start rush hour.** Four tickets arrive at once, one for a dark bathroom and one for an E14 bulb that will never fit. Someone also yanks the chain eight times. Let the queue finish. This lights fail fast, concurrency keys, priority and debounce: eleven of twelve.
3. **Cancel a job.** Click **Change another bulb**, hold the ladder, and during the five-second warm-up click **Cancel warm-up** or drag the chain down. The run is cancelled in its sleep, the room stays dark, and the twelfth bulb, "Sleep and cancel", lights once Inngest confirms the cancellation.

Hover or tap any bulb on the string to read what your run did.

## The twelve primitives

Names link to the Inngest docs, the last column to the code.

| # | Primitive | Its job here | Code |
|---|---|---|---|
| 1 | [Durable steps](https://www.inngest.com/docs/durable-execution/primitives/step-run) | The inspection fails once with `RetryAfterError`. The retry skips the finished lobby sign-in: two inspections, one signature. | [sign-in](src/inngest/crew.ts#L16), [retry](src/inngest/crew.ts#L31) |
| 2 | [Fail fast](https://www.inngest.com/docs/durable-execution/guides-and-advanced/error-handling/inngest-errors) | An E14 bulb in an E27 socket throws `NonRetriableError`. Trying again won't change the thread. | [base check](src/inngest/change-lightbulb.ts#L72) |
| 3 | [Invoke](https://www.inngest.com/docs/durable-execution/primitives/step-invoke) | The inspector is a separate function with its own retries. The main run calls him and waits for the result. | [`step.invoke`](src/inngest/change-lightbulb.ts#L76) |
| 4 | [Wait for event](https://www.inngest.com/docs/durable-execution/primitives/step-waitforevent) | The electrician waits up to 60 seconds for `ladder/held`, sent by your click or by the neighbor. | [wait](src/inngest/change-lightbulb.ts#L90), [your click](worker/index.ts#L82), [neighbor](src/inngest/crew.ts#L77) |
| 5 | [Sleep and cancel](https://www.inngest.com/docs/durable-execution/guides-and-advanced/cancellation/events) | The run sleeps for the warm-up. Cancelling the warm-up sends the event in `cancelOn`. A second function listens for Inngest's own `inngest/function.cancelled` before the page reports the job as cancelled and lights this bulb. | [sleep](src/inngest/change-lightbulb.ts#L172), [`cancelOn`](src/inngest/change-lightbulb.ts#L36), [confirmation](src/inngest/building.ts#L100) |
| 6 | [Concurrency keys](https://www.inngest.com/docs/durable-execution/flow-control/concurrency) | One electrician per building: the limit is 1, keyed by building. Several tickets can be open, but only one step runs at a time. | [`concurrency`](src/inngest/change-lightbulb.ts#L32) |
| 7 | [Throttling](https://www.inngest.com/docs/durable-execution/flow-control/throttling) | The intercom reaches three flats every three seconds. | [`throttle`](src/inngest/building.ts#L13) |
| 8 | [Debounce](https://www.inngest.com/docs/durable-execution/flow-control/debounce) | Eight yanks on the chain, one decision after a quiet second. | [`debounce`](src/inngest/building.ts#L67) |
| 9 | [Fan-out](https://www.inngest.com/docs/durable-execution/guides-and-advanced/patterns/fan-out) | One step sends nine `tenant/notified` events, and each starts its own run. | [`step.sendEvent`](src/inngest/change-lightbulb.ts#L185) |
| 10 | [Priority](https://www.inngest.com/docs/durable-execution/flow-control/priority) | The dark bathroom is the last ticket in during rush hour and gets a 120-second head start. | [`priority`](src/inngest/change-lightbulb.ts#L34) |
| 11 | [Batching](https://www.inngest.com/docs/durable-execution/flow-control/batching) | A bill covers up to five meter readings, or whatever arrived in five seconds. | [`batchEvents`](src/inngest/building.ts#L43) |
| 12 | [Agent Evals](https://www.inngest.com/docs/agent-evals/experiments) | The three prompts are variants of one experiment. Each finished run is scored on whether the bulb went in on the first try. | [experiment](src/inngest/change-lightbulb.ts#L147), [score](src/inngest/change-lightbulb.ts#L200) |

## How it's built

A static Next.js page polls a Cloudflare Worker. The Worker sends events to Inngest and serves the seven functions at `/api/inngest`. Workflow steps write what happened to a Durable Object, and the room draws it.

- **A building per tab.** Each tab gets a random building id with its own Durable Object. Concurrency, throttling, debounce and batching are all keyed by it, so your rush hour doesn't hold up another visitor's bulb.
- **A model with a deadline.** The turning agent runs Llama 3.1 8B on Workers AI and has four seconds to answer. After that, or on an unusable answer, [a script](src/inngest/turning-agent.ts#L18) with the same personality takes over. The job records which one spoke in `plannedBy`.
- **A plain score.** Each run is scored on the technique it used. Clockwise and rotating the house count as a first-try success. Counterclockwise doesn't. Scripted answers are scored too, so a score doesn't mean the model spoke.
- **A shared demo budget.** All visitors draw on [one per-minute and daily limit](worker/everyone-object.ts#L7), and a building can have [eight open tickets](worker/index.ts#L13). Past either, the page says the electrician is busy.

| Where | What |
|---|---|
| [`src/inngest/change-lightbulb.ts`](src/inngest/change-lightbulb.ts) | The main workflow |
| [`src/inngest/crew.ts`](src/inngest/crew.ts) | The ladder inspector and the neighbor |
| [`src/inngest/building.ts`](src/inngest/building.ts) | Tenants, electricity bills, the pull chain and the cancellation check |
| [`src/inngest/turning-agent.ts`](src/inngest/turning-agent.ts) | The three prompts and their fallback scripts |
| [`worker/`](worker) | The API, the Inngest endpoint and the Durable Objects |
| [`src/components/`](src/components) | The room, the chain and the string of bulbs |

## Run it locally

You need Node 22.12 or newer, pnpm and a Cloudflare account. Workers AI calls go to that account even in local development and count toward its usage.

```sh
git clone https://github.com/t1dem/lightbulb-agents-public.git
cd lightbulb-agents-public
pnpm install
pnpm exec wrangler login
pnpm dev
```

`pnpm dev` starts three things:

| What | Where |
|---|---|
| The room | http://localhost:3210 |
| The Worker | http://localhost:8787 |
| Inngest Dev Server, with every run and retry | http://localhost:8288 |

Local runs don't need Inngest keys. With all three running, this script plays the full tour and checks each part:

```sh
python3 scripts/smoke.py http://localhost:8787
```

Add `--require-model` to make it fail if the first bulb got a scripted answer instead of one from Workers AI.

To check the build and types (build first, because it generates types the check needs):

```sh
pnpm build
pnpm typecheck
```

## Deploy your own

```sh
pnpm run deploy
pnpm exec wrangler secret put INNGEST_EVENT_KEY
pnpm exec wrangler secret put INNGEST_SIGNING_KEY
```

Both keys come from your Inngest Cloud environment, and Wrangler prompts for the values. Then sync the app in Inngest Cloud with `https://<your-worker>/api/inngest`.

## Status

The three-part tour has passed locally against the Inngest Dev Server, including the confirmed cancellation. The full twelve-primitive check on the Cloudflare deployment is still pending.

## Credits

- Models, wall texture and lighting from [Poly Haven](https://polyhaven.com) (CC0): [Lightbulb 01](https://polyhaven.com/a/lightbulb_01), [Pull Chain Light Socket](https://polyhaven.com/a/pull_chain_light_socket), [Beige Wall 001](https://polyhaven.com/a/beige_wall_001) and [Brown Photostudio 02](https://polyhaven.com/a/brown_photostudio_02).
- The chain click is cut from "chain pull light switch various" by kyles on [Freesound](https://freesound.org) (CC0).
- Typeface: Schibsted Grotesk, SIL Open Font License.

## License

[MIT](LICENSE)
