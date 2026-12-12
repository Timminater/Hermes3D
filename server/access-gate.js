const crypto = require("node:crypto");
const { hasSameOrigin, isHttpsRequest, resolveClientIp } = require("./request-security");

const LOGIN_PATH = "/studio-login";
const SESSION_SECONDS = 12 * 60 * 60;
const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 10;
const MAX_FORM_BYTES = 4096;

const parseCookie = (header, name) => {
  if (typeof header !== "string") return "";
  const prefix = name + "=";
  const cookie = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return cookie?.slice(prefix.length) ?? "";
};

const safeCompare = (actual, expected) => {
  if (typeof actual !== "string") return false;
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

const safeDestination = (value) => {
  if (typeof value !== "string" || !/^\/(?![\\/])/.test(value) || /[\\\u0000-\u0020\u007f]/.test(value)) {
    return "/";
  }
  const { pathname } = new URL(value, "http://studio.invalid");
  return pathname === LOGIN_PATH || pathname.startsWith("//") ? "/" : pathname;
};

const escapeHtml = (value) => value.replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

const renderLogin = (next, message = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in · Hermes3D</title>
<style>
:root{color-scheme:dark;font:16px system-ui;background:#11131a;color:#f4f4f5}
body{margin:0;min-height:100vh;display:grid;place-items:center}
form{box-sizing:border-box;width:min(24rem,calc(100% - 2rem));display:grid;gap:12px;padding:24px;border:1px solid #474b58;border-radius:12px;background:#1c1e28}
h1,p{margin:0}h1{font-size:1.35rem;margin-bottom:8px}p{color:#ffabb2}
input,button{box-sizing:border-box;min-width:0;padding:12px;font:inherit;border:1px solid #707789;border-radius:6px}
input{background:#11131a;color:inherit}button{background:#a9bbff;color:#151c3d;cursor:pointer}
</style></head><body>
<form method="post" action="${LOGIN_PATH}">
<h1>Sign in to Hermes3D</h1>
${message ? `<p role="alert">${escapeHtml(message)}</p>` : ""}
<label for="token">Studio access token</label>
<input id="token" name="token" type="password" autocomplete="current-password" required>
<input type="hidden" name="next" value="${escapeHtml(next)}">
<button type="submit">Sign in</button>
</form></body></html>`;

const readForm = async (req) => {
  const contentType = req.headers?.["content-type"]?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/x-www-form-urlencoded") return null;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes <= MAX_FORM_BYTES) chunks.push(buffer);
  }
  return bytes <= MAX_FORM_BYTES ? new URLSearchParams(Buffer.concat(chunks).toString("utf8")) : null;
};

/** @param {{ token?: string, cookieName?: string }} options */
function createAccessGate({ token: configuredToken, cookieName = "studio_access" } = {}) {
  const token = String(configuredToken ?? "").trim();
  const enabled = Boolean(token);
  const key = crypto.randomBytes(32);
  const attempts = new Map();
  const cleanup = setInterval(() => {
    for (const [ip, entry] of attempts) {
      if (Date.now() >= entry.until) attempts.delete(ip);
    }
  }, WINDOW_MS);
  cleanup.unref();

  const sign = (payload) => crypto.createHmac("sha256", key).update(payload).digest("base64url");
  const sessionIsValid = (cookie) => {
    if (!/^[\w-]{32}\.\d{10}\.[\w-]{43}$/.test(cookie)) return false;
    const [nonce, expiration, signature] = cookie.split(".");
    return Number(expiration) > Date.now() / 1000 && safeCompare(signature, sign(nonce + "." + expiration));
  };
  const remaining = (ip) => {
    const attempt = attempts.get(ip);
    return attempt && attempt.count >= MAX_ATTEMPTS ? Math.max(0, attempt.until - Date.now()) : 0;
  };
  const recordFailure = (ip) => {
    const now = Date.now();
    const attempt = attempts.get(ip);
    if (attempt && attempt.until > now) attempt.count += 1;
    else attempts.set(ip, { count: 1, until: now + WINDOW_MS });
    return remaining(ip);
  };
  const authStatus = (req) => {
    const cookie = parseCookie(req.headers?.cookie, cookieName);
    if (!cookie) return 401;
    if (sessionIsValid(cookie)) return 200;
    const ip = resolveClientIp(req);
    return remaining(ip) || recordFailure(ip) ? 429 : 401;
  };

  const sendLogin = (res, status, next, message) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(renderLogin(next, message));
  };

  const postLogin = async (req, res) => {
    let form;
    try {
      form = await readForm(req);
    } catch {
      res.statusCode = 400;
      res.end();
      return;
    }
    const next = safeDestination(form?.get("next"));
    const supplied = form?.get("token");
    if (!supplied) {
      sendLogin(res, 400, next, "Enter your Studio access token.");
      return;
    }
    const ip = resolveClientIp(req);
    const valid = safeCompare(supplied, token);
    const retryMs = remaining(ip) || (!valid ? recordFailure(ip) : 0);
    if (retryMs) {
      res.setHeader("Retry-After", String(Math.ceil(retryMs / 1000)));
      sendLogin(res, 429, next, "Too many failed Studio access attempts. Try again shortly.");
      return;
    }
    if (!valid) {
      sendLogin(res, 401, next, "Invalid Studio access token.");
      return;
    }
    attempts.delete(ip);
    const expiration = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    const payload = crypto.randomBytes(24).toString("base64url") + "." + expiration;
    const attributes = [
      cookieName + "=" + payload + "." + sign(payload),
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      "Max-Age=" + SESSION_SECONDS,
      ...(isHttpsRequest(req) ? ["Secure"] : []),
    ];
    res.statusCode = 303;
    res.setHeader("Set-Cookie", attributes.join("; "));
    res.setHeader("Location", next);
    res.end();
  };

  const handleHttp = (req, res) => {
    if (!enabled) return false;
    if (req.url?.split("?")[0] === LOGIN_PATH) {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "same-origin");
      if (req.method === "GET") {
        const next = new URL(req.url, "http://studio.invalid").searchParams.get("next");
        sendLogin(res, 200, safeDestination(next));
      } else if (req.method === "POST" && hasSameOrigin(req)) {
        void postLogin(req, res);
      } else {
        res.statusCode = req.method === "POST" ? 403 : 405;
        res.setHeader("Allow", "GET, POST");
        res.end();
      }
      return true;
    }

    const status = authStatus(req);
    if (status === 200) return false;
    const pathname = safeDestination(req.url);
    res.setHeader("Cache-Control", "no-store");
    if (status === 429) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil(remaining(resolveClientIp(req)) / 1000))));
    }
    if (pathname.startsWith("/api/")) {
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: status === 429
        ? "Too many failed Studio access attempts. Try again shortly."
        : "Studio sign-in required."
      }));
    } else if ((req.method === "GET" || req.method === "HEAD") && status === 401) {
      res.statusCode = 303;
      res.setHeader("Location", LOGIN_PATH + "?next=" + encodeURIComponent(pathname));
      res.end();
    } else {
      sendLogin(res, status, pathname, status === 429 ? "Too many failed Studio access attempts." : "Studio sign-in required.");
    }
    return true;
  };

  return { enabled, handleHttp, allowUpgrade: (req) => !enabled || authStatus(req) === 200 };
}

module.exports = { createAccessGate, safeCompare };
