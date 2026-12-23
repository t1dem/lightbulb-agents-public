<div align="center">

# Lightbulb Agents

**7 agents, 16 steps and one full rotation of the house, in 47 seconds, to change a lightbulb.**

[Live demo](https://lightbulb-agents.t1demdev.workers.dev/) · [The twelve gags](#twelve-primitives-twelve-gags) · [Try all twelve](#try-it) · [Run it locally](#run-it-locally) · [Status](#status)

<img src="docs/tour.gif" width="640" alt="The house turns around a bulb that stays still, the bulb lights, then a run is cancelled and the twelfth small bulb comes on">

<sub>Sped-up cuts from a recorded production run.</sub>

</div>

| Someone has to hold the ladder | The physicist turns the house | Cancelled during warm-up |
|---|---|---|
| <img src="docs/ladder.jpg" width="250" alt="A new bulb hangs just below the open ceiling socket"> | <img src="docs/house-turning.jpg" width="250" alt="The ceiling, the string of bulbs and the pull chain swing around a bulb that stays still"> | <img src="docs/cancelled.jpg" width="250" alt="The string of small bulbs is lit, the ceiling bulb stays dark"> |
| The electrician won't climb alone. You have eight seconds before the neighbor does it. | The bulb doesn't move. The ceiling, the string and the chain go around it. | The job stops in its sleep. That lights the last of the twelve small bulbs. |

You click one button in a dark 3D room. A dispatcher opens a ticket, an inspector certifies the ladder, an electrician refuses to climb until someone holds it, and a physicist keeps the bulb perfectly still while the whole house rotates around it. Then nine neighbors hear about it, and you get a receipt.

Each of those is an [Inngest](https://www.inngest.com) step, event or function run. A string of twelve small bulbs hangs across the ceiling, one per Inngest primitive, and each lights up when a run uses it.

Built for [12 Days of Weird Workflows](https://www.inngest.com/12-days-of-workflows) by Inngest × CodeTV.

## Twelve primitives, twelve gags

Names link to the Inngest docs, the last column to the code.

| Primitive | The gag | Code |
|---|---|---|
| [Fail fast](https://www.inngest.com/docs/durable-execution/guides-and-advanced/error-handling/inngest-errors) | An E14 bulb, an E27 socket. `NonRetriableError`, because trying again won't change the thread. | [base check](src/inngest/change-lightbulb.ts#L73) |
| [Sleep and cancel](https://www.inngest.com/docs/durable-execution/guides-and-advanced/cancellation/events) | The run sleeps while the filament warms up. Pull the chain and it never wakes. The bulb lights only after Inngest's own `inngest/function.cancelled` arrives. | [sleep](src/inngest/change-lightbulb.ts#L173), [`cancelOn`](src/inngest/change-lightbulb.ts#L37), [confirmation](src/inngest/building.ts#L101) |
| [Durable steps](https://www.inngest.com/docs/durable-execution/primitives/step-run) | The inspector leaves for coffee mid-inspection and his step retries. Two inspections, one signature in the lobby book. | [sign-in](src/inngest/crew.ts#L16), [retry](src/inngest/crew.ts#L31) |
| [Wait for event](https://www.inngest.com/docs/durable-execution/primitives/step-waitforevent) | The electrician won't climb until someone holds the ladder. That's you, on a button with a countdown, or the neighbor once their tea is done. | [wait](src/inngest/change-lightbulb.ts#L91), [your click](worker/index.ts#L86), [neighbor](src/inngest/crew.ts#L77) |
| [Agent Evals](https://www.inngest.com/docs/agent-evals/experiments) | Three prompts argue about how to turn a bulb. One of them turns the house. Each run is scored on whether the bulb went in on the first try. | [experiment](src/inngest/change-lightbulb.ts#L148), [score](src/inngest/change-lightbulb.ts#L202) |
| [Invoke](https://www.inngest.com/docs/durable-execution/primitives/step-invoke) | The inspector is a function of his own, with his own retries. The electrician waits for his report. | [`step.invoke`](src/inngest/change-lightbulb.ts#L77) |
| [Fan-out](https://www.inngest.com/docs/durable-execution/guides-and-advanced/patterns/fan-out) | One step sends nine events, and nine runs tell nine flats that the light is on. | [`step.sendEvent`](src/inngest/change-lightbulb.ts#L186) |
| [Throttling](https://www.inngest.com/docs/durable-execution/flow-control/throttling) | The intercom reaches three flats every three seconds. | [`throttle`](src/inngest/building.ts#L13) |
| [Batching](https://www.inngest.com/docs/durable-execution/flow-control/batching) | The utility company writes one bill per five meter readings, or for whatever arrived in five seconds. | [`batchEvents`](src/inngest/building.ts#L44) |
| [Debounce](https://www.inngest.com/docs/durable-execution/flow-control/debounce) | Someone yanks the chain eight times. One decision, after a quiet second. | [`debounce`](src/inngest/building.ts#L68) |
| [Concurrency keys](https://www.inngest.com/docs/durable-execution/flow-control/concurrency) | One electrician per building. Several tickets can be open, but only one step runs at a time. | [`concurrency`](src/inngest/change-lightbulb.ts#L33) |
| [Priority](https://www.inngest.com/docs/durable-execution/flow-control/priority) | The dark bathroom calls last and goes first, on a 120-second head start. | [`priority`](src/inngest/change-lightbulb.ts#L35) |

## Changing one lightbulb

1. **The dispatcher** opens a ticket. **The base checker** confirms that an E27 bulb fits an E27 socket.
2. **The ladder inspector** signs in at the lobby, then goes on a coffee break. His step fails and runs again a second later. He doesn't sign in twice.
3. **The electrician** asks someone to hold the ladder, and the run pauses. Click **Hold the ladder**, or wait eight seconds for the neighbor to finish their tea and do it.
4. **The turning agent** gets one of three prompts and says a line with every quarter turn:
   - *By-the-book* follows the manual and quotes page numbers.
   - *Contrarian* is sure the manual has it backwards. If the bulb comes out, the agent gives up and turns it clockwise.
   - *Physicist* never turns a bulb. The house goes around instead. The first bulb in your building always gets this prompt.
5. **The warm-up timer** gives the filament ten seconds, and the run sleeps through them. Cancel now, by button or by chain, and the job is off.
6. **The light comes on.** Nine tenants hear the news, three every three seconds, and switch on their own lights. Their meter readings are billed in batches of up to five.

When it's over, the page answers its own question: "One human, 6 agents, 15 steps." If the neighbor held the ladder, it's "No humans, 7 agents, 16 steps." A receipt comes with it. The counts and the time are from the run. The prices are made up.

<img src="docs/lit.jpg" width="720" alt="The bulb and the whole string are lit. The page reads: No humans, 7 agents, 16 steps. A paper receipt totals $3,059">

The page counts the work you can see. The Inngest trace has more steps, because bookkeeping like saving the score isn't counted.

Only the turning agent talks to a language model. The rest of the crew is ordinary code with a job title.

## Try it

One ordinary bulb can't show everything, so the full tour has three parts. Stay in one tab: a new tab moves you into a new building.

1. **Change the bulb.** Click **Change the bulb**, then **Hold the ladder**. Wait for the tenants and their bills. Seven of the twelve bulbs light up.
2. **Start rush hour.** Four tickets arrive at once, one for a dark bathroom and one for an E14 bulb that will never fit. Someone also yanks the chain eight times. Let the queue finish. This lights fail fast, concurrency keys, priority and debounce: eleven of twelve.
3. **Cancel a job.** Click **Change one more, then cancel it**, hold the ladder, and during the warm-up click **Cancel warm-up** or drag the chain down. A cancel needs about three seconds to reach the sleeping run, so the button counts down from seven, not ten. The run is cancelled in its sleep, the room stays dark, and the twelfth bulb, "Sleep and cancel", lights once Inngest confirms the cancellation.

Hover or tap any bulb on the string to read what your run did.

## How it's built

A static Next.js page polls a Cloudflare Worker. The Worker sends events to Inngest and serves the seven functions at `/api/inngest`. Workflow steps write what happened to a Durable Object, and the room draws it.

- **A building per tab.** Each tab gets a random building id with its own Durable Object. Concurrency, throttling, debounce and batching are all keyed by it, so your rush hour doesn't hold up another visitor's bulb.
- **A model with a deadline.** The turning agent runs Llama 3.1 8B on Workers AI and has four seconds to answer. After that, or on an unusable answer, [a script](src/inngest/turning-agent.ts#L18) with the same personality takes over. The job records which one spoke in `plannedBy`.
- **A plain score.** Each run is scored on the technique it used. Clockwise and rotating the house count as a first-try success. Counterclockwise doesn't. Scripted answers are scored too, so a score doesn't mean the model spoke.
- **A shared demo budget.** All visitors draw on [one budget](worker/everyone-object.ts#L21): 250 units a minute, 2,400 a day and 12,000 a month. The full tour costs 109, so that's 22 tours a day and 110 a month. When it runs out, the page says when to come back. A building can have [eight open tickets](worker/index.ts#L13).
- **A recorded tour.** If the budget is spent or Inngest doesn't answer, the page offers a replay marked "Recorded live run (Cloudflare prod, 12/12)". It plays [the API's answers](public/recorded-tour.json) from the production check of 23 December 2026. Two captions that were wrong that day are corrected: the fan-out line and the number of agents Priya mentions. The warm-up in it is still five seconds.
- **A way out.** If a ticket hasn't moved for 45 seconds, the page offers a new building.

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

On 23 December 2026, `scripts/smoke.py --require-model` passed against the Cloudflare deployment in 104 seconds, with a live model answer: seven bulbs after the ordinary job, eleven after rush hour, twelve after the cancelled one. Inngest confirmed the cancellation less than four seconds after the click. One of the rush-hour jobs is the one in the headline: 7 agents, 16 steps, one house rotation, 47 seconds.

That run was against the previous deployment, with a five-second warm-up. The current code passed the same script against the local Inngest Dev Server. The production check gets repeated right after this version is deployed.

## Credits

- Models, wall texture and lighting from [Poly Haven](https://polyhaven.com) (CC0): [Lightbulb 01](https://polyhaven.com/a/lightbulb_01), [Pull Chain Light Socket](https://polyhaven.com/a/pull_chain_light_socket), [Beige Wall 001](https://polyhaven.com/a/beige_wall_001) and [Brown Photostudio 02](https://polyhaven.com/a/brown_photostudio_02).
- The chain click is cut from "chain pull light switch various" by kyles on [Freesound](https://freesound.org) (CC0).
- Typeface: Schibsted Grotesk, SIL Open Font License.

## License

[MIT](LICENSE)
