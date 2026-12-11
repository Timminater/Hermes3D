/** Model references use a known provider prefix; slashes and colons inside IDs are opaque. */
const string = (value) => typeof value === "string" ? value.trim() : "";

function normalizeModelCatalog(result) {
  const choices = new Map();
  const add = (raw, fallbackProvider) => {
    const id = typeof raw === "string" ? string(raw) : string(raw?.id || raw?.slug || raw?.model);
    const provider = string(raw?.provider || raw?.modelProvider) || fallbackProvider;
    if (!id || !provider) return;
    const key = `${provider}/${id}`;
    if (!choices.has(key)) {
      choices.set(key, {
        id, provider, name: string(raw?.name || raw?.label) || id,
        ...(typeof raw?.contextWindow === "number" ? { contextWindow: raw.contextWindow } : {}),
        ...(typeof raw?.reasoning === "boolean" ? { reasoning: raw.reasoning } : {}),
      });
    }
  };
  const currentProvider = string(result?.provider);
  for (const row of Array.isArray(result?.providers) ? result.providers : []) {
    const provider = string(row?.slug || row?.id || row?.provider);
    for (const model of Array.isArray(row?.models) ? row.models : []) add(model, provider);
  }
  for (const model of Array.isArray(result?.options) ? result.options : []) add(model, currentProvider);
  add(result?.model, currentProvider);
  return [...choices.values()];
}

function selectCatalogModel(choices, reference) {
  const qualified = choices.find(({ provider, id }) => `${provider}/${id}` === reference);
  if (qualified) return qualified;
  const matching = choices.filter(({ id }) => id === reference);
  return matching.length === 1 ? matching[0] : null;
}

module.exports = { normalizeModelCatalog, selectCatalogModel };
