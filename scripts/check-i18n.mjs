import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = join(root, "src/i18n/nl");
const files = readdirSync(directory).filter((entry) => entry.endsWith(".json"));
const problems = [];
const runtime = readFileSync(join(directory, "../index.ts"), "utf8");
const definitions = new Map();
const placeholders = (message) => [...message.matchAll(/\{([a-zA-Z_]\w*)\}/g)].map((match) => match[1]).sort().join();
for (const name of files) {
  if (!runtime.includes(`"./nl/${name}"`)) problems.push(`${name} is missing from the i18n runtime`);
  const json = readFileSync(join(directory, name), "utf8");
  const parsed = ts.parseJsonText(name, json);
  const object = parsed.statements[0]?.expression;
  if (!object || !ts.isObjectLiteralExpression(object)) throw new Error(`Invalid dictionary: ${name}`);
  const translations = JSON.parse(json);
  for (const entry of object.properties) {
    const key = entry.name?.text;
    const value = translations[key];
    if (!key?.trim() || typeof value !== "string" || !value.trim()) {
      problems.push(`${name} has an empty translation for ${key}`);
      continue;
    }
    const duplicate = definitions.get(key);
    if (duplicate) problems.push(`${name} duplicates ${duplicate} entry: ${key}`);
    definitions.set(key, name);
    if (placeholders(key) !== placeholders(value)) problems.push(`${name} changed placeholders: ${key}`);
  }
}

// The type of t accepts dynamic labels (e.g. data-driven menu options).
// Statically check literal calls without mistaking API data for UI copy.
let literals = 0;
function inspect(path) {
  const text = readFileSync(path, "utf8");
  if (!path.endsWith(".tsx") && !text.includes("@/i18n") && path !== join(directory, "../index.ts")) return;
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  function visit(node) {
    // Check ordinary multiword JSX copy, including accessible labels. Leave
    // technical examples such as shell commands and quoted trigger phrases intact.
    const attribute = ts.isJsxAttribute(node) && /^(aria-label|aria-description|aria-valuetext|alt|placeholder|title|hint|description|label|tooltip)$/.test(node.name.getText(file))
      && node.initializer && ts.isStringLiteral(node.initializer) ? node.initializer.text : "";
    const copy = (ts.isJsxText(node) ? node.text : attribute).trim().replace(/\s+/g, " ");
    if (/[A-Za-z]{2,} [A-Za-z]{2,}/.test(copy) && !/^(?:npm run |`)/.test(copy)) {
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
      problems.push(`${relative(root, path)}:${line} localize JSX: ${copy}`);
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const args = node.arguments;
      const keys = { t: [0], plural: [1, 2], translate: [1] };
      const method = node.expression.text;
      if (Object.hasOwn(keys, method)) {
        for (const index of keys[method]) {
          const key = args[index];
          if (!key || !ts.isStringLiteralLike(key)) continue;
          literals++;
          const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
          const location = `${relative(root, path)}:${line}`;
          if (!definitions.has(key.text)) problems.push(`${location} untranslated: ${key.text}`);
          const values = args[method === "plural" ? 3 : index + 1];
          if (values && (!ts.isObjectLiteralExpression(values) || values.properties.some(ts.isSpreadAssignment))) continue;
          const names = new Set(values?.properties.map((property) => property.name?.getText(file)) ?? []);
          if (method === "plural") names.add("count");
          for (const name of placeholders(key.text).split(",").filter(Boolean)) {
            if (!names.has(name)) problems.push(`${location} missing value for {${name}}: ${key.text}`);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
}

function scan(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) scan(path);
    else if (/\.tsx?$/.test(entry.name)) inspect(path);
  }
}
scan(join(root, "src"));
console.log(`${definitions.size} Dutch messages, ${literals} static translation calls checked.`);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}
