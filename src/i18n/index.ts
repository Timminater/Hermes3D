import knowledge from "./nl/knowledge.json";
import hrLeads from "./nl/hrLeads.json";
import departmentRooms from "./nl/departmentRooms.json";
import departmentPixel from "./nl/departmentPixel.json";
import builders from "./nl/builders.json";
import agents from "./nl/agents.json";
import setup from "./nl/setup.json";
import tasks from "./nl/tasks.json";
import panels from "./nl/panels.json";
import office from "./nl/office.json";
import hr from "./nl/hr.json";
import world from "./nl/world.json";
import shared from "./nl/shared.json";
import errors from "./nl/errors.json";

export type Locale = "en" | "nl";
type Parameters = Readonly<Record<string, unknown>>;

// English source messages are also the fallback. Only translate application
// copy at its presentation boundary, never stored values or gateway traffic.
const dutch: Readonly<Record<string, string>> = {
  ...departmentPixel,
  ...departmentRooms,
  ...hrLeads,
  ...knowledge,
  ...agents, ...builders, ...setup, ...tasks, ...panels, ...office, ...hr, ...world, ...errors, ...shared,
};

const requestLanguage = Symbol.for("hermes3d.requestLanguage");
export function getLocale(): Locale {
  if (typeof document !== "undefined") return document.documentElement.lang === "nl" ? "nl" : "en";
  const runtime = globalThis as typeof globalThis & { [requestLanguage]?: () => Locale | undefined };
  return runtime[requestLanguage]?.() ?? "en";
}

export const formatLocale = () => getLocale() === "nl" ? "nl-NL" : undefined;

export function translate(locale: Locale, source: string, values?: Parameters): string {
  const message = locale === "nl" && Object.hasOwn(dutch, source) ? dutch[source] : source;
  if (!values) return message;
  return message.replace(/\{([a-zA-Z_]\w*)\}/g, (token, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : token);
}

export const t = (source: string, values?: Parameters): string => translate(getLocale(), source, values);

export function plural(count: number, one: string, other: string, values?: Parameters): string {
  const locale = getLocale();
  const formatted = locale === "nl" ? count.toLocaleString("nl-NL") : String(count);
  return translate(locale, Math.abs(count) === 1 ? one : other, { ...values, count: formatted });
}

// Some gateways compose a protocol code, a server message and a Studio hint.
// Translate the known pieces only at display time. Retry decisions still see
// the original code and message, and unknown provider diagnostics pass through.
const hints = Object.keys(errors).filter((key) =>
  /^(?:Run `npx hermes doctor|This gateway |If this is a remote Hermes|Verify that the gateway)/.test(key));

function knownError(message: string): string {
  if (Object.hasOwn(errors, message)) return t(message);
  const closed = /^[Gg]ateway closed \((\d+)\): ([\s\S]*)$/.exec(message);
  if (closed) return t("Gateway closed ({code}): {reason}", {
    code: closed[1], reason: Object.hasOwn(errors, closed[2]) ? t(closed[2]) : closed[2],
  });
  const request = /^(Remote office presence request|Request) failed with status (\d+)\.$/.exec(message);
  if (request) return t(request[1] === "Request"
    ? "Request failed with status {status}."
    : "Remote office presence request failed with status {status}.", { status: request[2] });
  const timeout = /^Remote office presence request timed out after (\d+)ms\.$/.exec(message);
  if (timeout) return t("Remote office presence request timed out after {timeoutMs}ms.", { timeoutMs: timeout[1] });
  const board = /^Reconnect to the original Hermes backend and Kanban board \((.+)\) to retry\.$/.exec(message);
  if (board) return t("Reconnect to the original Hermes backend and Kanban board ({board}) to retry.", { board: board[1] });
  const file = /^(.+\.md) readback did not match the saved text\.$/.exec(message);
  if (file) return t("{name} readback did not match the saved text.", { name: file[1] });
  const speech = /^On-device speech failed \((.+)\)\.$/.exec(message);
  if (speech) return t("On-device speech failed ({error}).", { error: speech[1] });
  return message;
}

export function tError(message: string): string {
  if (getLocale() !== "nl" || !message) return message;
  if (Object.hasOwn(errors, message)) return knownError(message);
  const gateway = /^Gateway error \(([\w.-]+)\): ([\s\S]*)$/.exec(message);
  let detail = gateway?.[2] ?? message;
  const hint = hints.find((item) => detail.endsWith(" " + item));
  if (hint) detail = detail.slice(0, -hint.length - 1);
  const closed = /^Upstream gateway (closed|rejected connect) \((\d+)\): ([\s\S]*)$/.exec(detail);
  const tailnet = /^wss:\/\/ expects TLS, but Tailscale only terminates TLS on ports 443, 8443, 10000\. Port (\d+) on a tailnet host is almost certainly plain HTTP\.$/.exec(detail);
  if (closed) {
    detail = t(closed[1] === "closed"
      ? "Upstream gateway closed ({code}): {reason}"
      : "Upstream gateway rejected connect ({code}): {reason}", { code: closed[2], reason: knownError(closed[3]) });
  } else if (tailnet) {
    detail = t("wss:// expects TLS, but Tailscale only terminates TLS on ports 443, 8443, 10000. Port {port} on a tailnet host is almost certainly plain HTTP.", { port: tailnet[1] });
  } else if (hint && detail.endsWith(".") && Object.hasOwn(errors, detail.slice(0, -1))) {
    detail = knownError(detail.slice(0, -1)).replace(/\.?$/, ".");
  } else {
    detail = knownError(detail);
  }
  if (gateway) detail = t("Gateway error ({code}): {message}", { code: gateway[1], message: detail });
  return hint ? detail + " " + t(hint) : detail;
}
