import { env } from "cloudflare:workers";
import { z } from "zod";
import { type Persona, TECHNIQUES, type Technique } from "@/lib/house";

// A small fast model on Workers AI, in the same worker: no extra key, no extra service
export const MODEL = "@cf/meta/llama-3.1-8b-instruct-fast";
const PATIENCE_MS = 4000;

// Three prompts for the same job. The experiment finds out which one gets the bulb in.
const PROMPTS: Record<Persona, string> = {
  "by-the-book": "You are an electrician who follows the bulb manual to the letter and quotes page numbers from it.",
  contrarian: "You are an overconfident intern. You are sure the manual has everything backwards, so you do the opposite.",
  physicist:
    "You are a physicist. Motion is relative, so you never turn a bulb. You hold it perfectly still and rotate the entire house around it.",
};

// What each one says when the model doesn't answer in time
const SCRIPT: Record<Persona, { technique: Technique; lines: string[] }> = {
  "by-the-book": {
    technique: "clockwise",
    lines: ["Righty-tighty, page four.", "Quarter turn. Still righty.", "Getting snug.", "Snug. As written."],
  },
  contrarian: {
    technique: "counterclockwise",
    lines: ["Lefty... tighty?", "It feels looser.", "It's definitely looser.", "It came out. Noted."],
  },
  physicist: {
    technique: "rotate-the-house",
    lines: [
      "Holding the bulb still. Rotating the house 90°.",
      "180°. Ground floor, mind your coffee.",
      "270°. The cat has opinions.",
      "360°. House is back. Bulb is in.",
    ],
  },
};

const Plan = z.object({
  technique: z.enum(TECHNIQUES),
  // Four lines, one per quarter turn; a longer one gets cut so it fits the subtitle
  lines: z
    .array(z.string().trim().min(1))
    .min(4)
    .transform((lines) => lines.slice(0, 4).map((line) => (line.length > 90 ? `${line.slice(0, 88)}…` : line))),
});

/** The JSON in the model's answer, from either of the shapes Workers AI answers in. */
function reply(answer: unknown): string {
  const shaped = answer as { response?: unknown; choices?: { message?: { content?: unknown } }[] };
  const content = shaped?.response ?? shaped?.choices?.[0]?.message?.content;
  if (content && typeof content === "object") return JSON.stringify(content);
  const text = String(content ?? "");
  return text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
}

export type TurningPlan = z.infer<typeof Plan> & { by: "model" | "script" };

/** Asks the turning agent, in character, how it will get the bulb into the socket. */
export async function askTurningAgent(persona: Persona): Promise<TurningPlan> {
  try {
    const answer = await Promise.race([
      env.AI.run(MODEL, {
        messages: [
          { role: "system", content: `${PROMPTS[persona]} You are funny and kind, never mean. Stay in character.` },
          {
            role: "user",
            content:
              "You are up a ladder, putting a new E27 bulb into a ceiling socket while someone holds the ladder. " +
              "Pick how you do it: clockwise, counterclockwise or rotate-the-house. " +
              "Then write the four things you say out loud, one per quarter turn: full sentences of four to ten words, in your own voice. " +
              'Reply with JSON only: {"technique": "...", "lines": ["...", "...", "...", "..."]}',
          },
        ],
        // JSON mode, so the answer always parses
        response_format: {
          type: "json_schema",
          json_schema: {
            type: "object",
            properties: {
              technique: { type: "string", enum: [...TECHNIQUES] },
              lines: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 4 },
            },
            required: ["technique", "lines"],
          },
        },
        max_tokens: 220,
        temperature: 0.9,
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The model took too long")), PATIENCE_MS)),
    ]);
    const json = JSON.parse(reply(answer));
    return { ...Plan.parse(json), by: "model" };
  } catch (error) {
    console.warn(`The ${persona} fell back to its script:`, error instanceof Error ? error.message : error);
    return { ...SCRIPT[persona], by: "script" };
  }
}
