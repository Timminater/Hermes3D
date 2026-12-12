export const KNOWLEDGE_LIMITS = {
  title: 120,
  content: 12_000,
  query: 200,
  sources: 8,
  sourceLabel: 120,
  sourceReference: 256,
  sourceUrl: 2_048,
} as const;

export const KNOWLEDGE_SOURCE_KINDS = ["manual", "chat", "standup", "url"] as const;
export type KnowledgeSourceKind = typeof KNOWLEDGE_SOURCE_KINDS[number];

export const isKnowledgeId = (value: unknown): value is string => typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(value);

export type KnowledgeSource = {
  kind: KnowledgeSourceKind;
  label: string;
  reference?: string;
};

export type KnowledgeSection = {
  content: string;
  sources: KnowledgeSource[];
  createdAt: string;
};

export type KnowledgeEntry = {
  id: string;
  title: string;
  sections: KnowledgeSection[];
  createdAt: string;
  updatedAt: string;
};

export type KnowledgeMatch = {
  id: string;
  title: string;
  fragment: string;
  duplicate: boolean;
};

export type KnowledgeProposal = {
  id: string;
  expiresAt: string;
  title: string;
  content: string;
  sources: KnowledgeSource[];
  matches: KnowledgeMatch[];
};

export type KnowledgeSearchResult = {
  id: string;
  title: string;
  fragment: string;
  sources: KnowledgeSource[];
  updatedAt: string;
};
