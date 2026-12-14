// Public (client-safe) cast details. Persona prompts stay server-side.

export type CastMember = { id: string; name: string; role: string; tagline: string; rate: number; pitch: number; initials: string };

export const FRIEND_CAST: CastMember[] = [
  { id: "farooq", name: "Uncle Farooq", role: "The know-it-all uncle", tagline: "Has an opinion on everything. Admits nothing.", rate: 0.92, pitch: 0.8, initials: "UF" },
  { id: "zaid", name: "Cousin Zaid", role: "The overconfident cousin", tagline: "100% sure. About everything. Always.", rate: 1.12, pitch: 1.0, initials: "CZ" },
  { id: "priya", name: "Priya", role: "The nervous friend", tagline: "Actually brilliant. Doesn't believe it.", rate: 1.18, pitch: 1.15, initials: "PR" },
  { id: "imran", name: "Coach Imran", role: "The sports nerd", tagline: "Knows the strike rate of your grandfather's team.", rate: 1.0, pitch: 0.9, initials: "CI" },
  { id: "mariam", name: "Auntie Mariam", role: "The auntie who knows everything", tagline: "Knows the answer, and who you married, and why.", rate: 0.98, pitch: 1.05, initials: "AM" },
  { id: "leo", name: "Leo", role: "The chill friend", tagline: "Unbothered. Possibly asleep. Weirdly reliable.", rate: 0.9, pitch: 0.95, initials: "LE" },
];

export const EXPERT_CAST: CastMember = { id: "expert", name: "Dr. Noor Haddad", role: "Quiz champion and research librarian", tagline: "Shows her working.", rate: 1.0, pitch: 1.05, initials: "NH" };

export const HOST_CAST: CastMember = { id: "host", name: "Dahab", role: "Your host", tagline: "", rate: 0.98, pitch: 0.72, initials: "D" };
