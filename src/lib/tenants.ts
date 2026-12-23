// Nine flats, nine small reactions. Kept kind on purpose. {agents} is how many worked on the job.
export const TENANTS = [
  { name: "Ms. Okafor, 1A", reply: "I had candles out. I'll keep them for the holidays." },
  { name: "The twins, 1B", reply: "Can we flip it? We won't flip it. We flipped it." },
  { name: "Mr. Lindqvist, 2A", reply: "Thank you. My cat was walking into walls." },
  { name: "Priya, 2B", reply: "Saw the ticket. {agents} agents? Respect." },
  { name: "Dr. Moreau, 3A", reply: "Finally I can find my keys." },
  { name: "Grandpa Tomás, 3B", reply: "In my day it took one man and a chair." },
  { name: "Kai, 4A", reply: "Is it LED? Please say it's LED." },
  { name: "The new couple, 4B", reply: "We thought the hallway was just moody." },
  { name: "The landlord", reply: "Who approved this budget?" },
] as const;

export type Tenant = (typeof TENANTS)[number];
