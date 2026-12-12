/** Model references use a known provider prefix; slashes and colons inside IDs are opaque. */
const string = (value) => typeof value === "string" ? value.trim() : "";
const providerRows = (result) => Array.isArray(result?.providers) ? result.providers : [];
const providerSlug = (row) => string(row?.slug || row?.id || row?.provider);

function providerKey(result, reportedProvider) {
  const provider = string(reportedProvider);
  const rows = providerRows(result);
  if (rows.some((row) => providerSlug(row) === provider)) return provider;
  const owners = new Set(rows.filter((row) => Array.isArray(row?.aliases) && row.aliases.includes(provider))
    .map(providerSlug).filter(Boolean));
  return owners.size === 1 ? owners.values().next().value : provider;
}

function normalizeModelCatalog(result) {
  const choices = new Map();
  const add = (raw, fallbackProvider) => {
    const id = typeof raw === "string" ? string(raw) : string(raw?.id || raw?.slug || raw?.model);
    const provider = providerKey(result, raw?.provider || raw?.modelProvider) || fallbackProvider;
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
  const currentProvider = providerKey(result, result?.provider);
  for (const row of providerRows(result)) {
    for (const model of Array.isArray(row?.models) ? row.models : []) add(model, providerSlug(row));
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

const isEffectiveModel = (inventory, expected, actual) =>
  providerKey(inventory, actual.provider) === expected.provider &&
  (actual.model === expected.id || actual.model === `${actual.provider}/${expected.id}`);

module.exports = { normalizeModelCatalog, selectCatalogModel, isEffectiveModel };
