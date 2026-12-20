import { Inngest } from "inngest";
import { scoreMiddleware } from "inngest/experimental";

export const inngest = new Inngest({
  id: "lightbulb-agents",
  // Needed for step.score() and experiment scores
  middleware: [scoreMiddleware()],
});
