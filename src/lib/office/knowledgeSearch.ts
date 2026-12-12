import type {
  KnowledgeEntry,
  KnowledgeMatch,
  KnowledgeSearchResult,
  KnowledgeSection,
} from "./knowledge";

const MAX_RESULTS = 30;
const MAX_MATCHES = 5;
const FRAGMENT_LENGTH = 200;
const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });

const normalize = (text: string) => text.normalize("NFKD").toLowerCase()
  .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
  .trim();

const words = (text: string) => Array.from(wordSegmenter.segment(text))
  .filter((segment) => segment.isWordLike)
  .map((segment) => segment.segment);

const searchQuery = (text: string) => {
  const phrase = normalize(text);
  return { phrase, terms: [...new Set(words(phrase))].slice(0, 40) };
};

type SearchQuery = ReturnType<typeof searchQuery>;

const matchedTerms = (normalized: string, query: SearchQuery) => {
  const searchable = ` ${normalized} `;
  return query.terms.filter((term) => searchable.includes(` ${term} `) ||
    (term.length >= 3 && searchable.includes(` ${term}`)) ||
    (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u.test(term) && normalized.includes(term)));
};

const phraseMatched = (text: string, query: SearchQuery) => query.terms.length > 1 && text.includes(query.phrase);

function bestFragment(content: string, query: SearchQuery) {
  const text = content.replace(/\s+/gu, " ").trim();
  const characters = Array.from(text);
  if (characters.length <= FRAGMENT_LENGTH) return text;
  if (!query.terms.length) return `${characters.slice(0, FRAGMENT_LENGTH).join("").trimEnd()}…`;

  let bestOffset = 0;
  let bestText = characters.slice(0, FRAGMENT_LENGTH).join("");
  let bestScore = -1;
  for (let offset = 0; offset < characters.length; offset += Math.floor(FRAGMENT_LENGTH / 2)) {
    const fragment = characters.slice(offset, offset + FRAGMENT_LENGTH).join("");
    const searchable = normalize(fragment);
    const score = matchedTerms(searchable, query).length + (phraseMatched(searchable, query) ? 4 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestText = fragment;
      bestOffset = offset;
    }
  }
  const prefix = bestOffset > 0 ? "…" : "";
  const suffix = bestOffset + FRAGMENT_LENGTH < characters.length ? "…" : "";
  return `${prefix}${bestText.trim()}${suffix}`;
}

function rankSection(section: KnowledgeSection, query: SearchQuery) {
  const text = normalize(section.content);
  const bodyTerms = matchedTerms(text, query);
  const sourceTerms = matchedTerms(normalize(section.sources.map((source) =>
    `${source.label} ${source.reference ?? ""}`,
  ).join(" ")), query);
  return {
    section,
    terms: [...bodyTerms, ...sourceTerms],
    score: bodyTerms.length * 3 + sourceTerms.length + (phraseMatched(text, query) ? 6 : 0),
  };
}

function rankEntry(entry: KnowledgeEntry, query: SearchQuery) {
  if (!query.terms.length) return { section: entry.sections[entry.sections.length - 1], score: 0 };
  const title = normalize(entry.title);
  const titleTerms = matchedTerms(title, query);
  const body = entry.sections.map((section) => rankSection(section, query))
    .reduce((best, current) => current.score >= best.score ? current : best);
  const coverage = new Set([...titleTerms, ...body.terms]).size;
  return {
    section: body.section,
    score: coverage * 4 + titleTerms.length * 6 + body.score + (phraseMatched(title, query) ? 12 : 0),
  };
}

export function searchKnowledge(entries: Iterable<KnowledgeEntry>, input: string): KnowledgeSearchResult[] {
  const query = searchQuery(input);
  if (input && !query.terms.length) return [];
  return [...entries]
    .map((entry) => ({ entry, ...rankEntry(entry, query) }))
    .filter(({ score }) => !query.terms.length || score > 0)
    .sort((a, b) => b.score - a.score || b.entry.updatedAt.localeCompare(a.entry.updatedAt))
    .slice(0, MAX_RESULTS)
    .map(({ entry, section }) => ({
      id: entry.id,
      title: entry.title,
      fragment: bestFragment(section.content, query),
      sources: section.sources,
      updatedAt: entry.updatedAt,
    }));
}

function nearDuplicate(normalized: string, draft: string, draftWords: Set<string>) {
  if (!draft || !normalized) return false;
  if (normalized === draft) return true;
  if (draft.length >= 45 && ` ${normalized} `.includes(` ${draft} `)) return true;
  if (draftWords.size < 7 || normalized.length * 2 < draft.length || draft.length * 2 < normalized.length) return false;
  const existingWords = new Set(words(normalized));
  const shared = [...draftWords].filter((word) => existingWords.has(word)).length;
  return shared >= 6 && shared / (draftWords.size + existingWords.size - shared) >= 0.8;
}

export function matchKnowledge(entries: Iterable<KnowledgeEntry>, title: string, content: string) {
  const query = searchQuery(`${title} ${content.slice(0, 500)}`);
  const draftTitle = normalize(title);
  const draft = normalize(content);
  const draftWords = new Set(words(draft));
  const duplicates = new Set<string>();
  const ranked = [...entries].map((entry) => {
    const duplicateSection = entry.sections.find((section) => nearDuplicate(normalize(section.content), draft, draftWords));
    if (duplicateSection) duplicates.add(entry.id);
    const { section, score } = rankEntry(entry, query);
    const titleMatch = draftTitle && normalize(entry.title) === draftTitle;
    return { entry, section: duplicateSection ?? section, score: score + (titleMatch ? 14 : 0), duplicate: Boolean(duplicateSection) };
  });
  const matches: KnowledgeMatch[] = ranked
    .filter(({ duplicate, score }) => duplicate || score >= 14)
    .sort((a, b) => Number(b.duplicate) - Number(a.duplicate) || b.score - a.score ||
      b.entry.updatedAt.localeCompare(a.entry.updatedAt))
    .slice(0, MAX_MATCHES)
    .map(({ entry, section, duplicate }) => ({
      id: entry.id,
      title: entry.title,
      fragment: bestFragment(section.content, query),
      duplicate,
    }));
  return { matches, duplicates };
}
