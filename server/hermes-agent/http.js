const http = require("node:http");
const https = require("node:https");

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_JSON_BYTES = 8 * 1024 * 1024;

class HermesHttpError extends Error {
  constructor(status, detail) {
    super(`Hermes API returned HTTP ${status}${detail ? `: ${detail}` : ""}.`);
    this.status = status;
    this.detail = detail;
  }
}

/** Native REST stays on the authenticated gateway's origin. No redirects. */
const requestHermesJson = ({ wsUrl, token, method = "GET", path, body, signal,
  timeoutMs = DEFAULT_TIMEOUT_MS, includeErrorDetail = true }) => new Promise((resolve, reject) => {
  const url = new URL(wsUrl);
  const secure = url.protocol === "wss:" || url.protocol === "https:";
  if (!secure && url.protocol !== "ws:" && url.protocol !== "http:") {
    throw new Error("Unsupported Hermes gateway URL scheme.");
  }
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const request = (secure ? https : http).request({
    hostname: url.hostname.replace(/^\[|\]$/g, ""),
    port: url.port || undefined,
    method,
    path,
    signal: signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal,
    headers: {
      Accept: "application/json",
      ...(token ? { "X-Hermes-Session-Token": token } : {}),
      ...(payload !== undefined ? {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(payload),
      } : {}),
    },
  }, (response) => {
    const chunks = [];
    let byteCount = 0;
    response.on("data", (chunk) => {
      byteCount += chunk.length;
      if (byteCount > MAX_JSON_BYTES) {
        request.destroy(new Error("Hermes API response exceeds the size limit."));
        return;
      }
      chunks.push(chunk);
    });
    response.on("error", reject);
    response.on("end", () => {
      const status = response.statusCode ?? 0;
      let json;
      try {
        json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        reject(status < 200 || status >= 300 ? new HermesHttpError(status) :
          new Error("Hermes API returned invalid JSON."));
        return;
      }
      if (status < 200 || status >= 300) {
        let detail = includeErrorDetail && typeof json?.detail === "string" ? json.detail : "";
        if (token) detail = detail.replaceAll(token, "[redacted]");
        reject(new HermesHttpError(status, detail.slice(0, 300)));
        return;
      }
      resolve(json);
    });
  });
  request.on("error", (error) => {
    reject(timeoutSignal.aborted ? new Error("Hermes API request timed out.") : error);
  });
  request.end(payload);
});

module.exports = { HermesHttpError, requestHermesJson };
