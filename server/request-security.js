const { isIP } = require("node:net");

const READ_ONLY_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const forwardedValue = (req, header) => {
  if (process.env.TRUSTED_PROXY !== "1") return "";
  const value = req.headers?.[header];
  return typeof value === "string" ? value.split(",").at(-1).trim() : "";
};

const isHttpsRequest = (req) =>
  Boolean(req.socket?.encrypted) || forwardedValue(req, "x-forwarded-proto") === "https";

const resolveClientIp = (req) => {
  const address = forwardedValue(req, "x-forwarded-for");
  return isIP(address) ? address : req.socket?.remoteAddress || "unknown";
};

const hasSameOrigin = (req) => {
  const origin = req.headers?.origin;
  if (origin === undefined) return true;
  const host = req.headers?.host;
  if (typeof host !== "string" || !host || /[\s/?#@\\]/.test(host)) return false;
  try {
    const scheme = isHttpsRequest(req) ? "https:" : "http:";
    return typeof origin === "string" && origin === new URL(scheme + "//" + host).origin;
  } catch {
    return false;
  }
};

const allowHttpOrigin = (req, res) => {
  if (READ_ONLY_METHODS.has(req.method) || hasSameOrigin(req)) return true;
  res.statusCode = 403;
  res.setHeader("Cache-Control", "no-store");
  res.end();
  return false;
};

const applySecurityHeaders = (req, res, { dev }) => {
  const secure = isHttpsRequest(req);
  res.setHeader("Content-Security-Policy", [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "img-src 'self' data: blob: http: https:",
    "font-src 'self' data: https:",
    "style-src 'self' 'unsafe-inline' https:",
    // Webpack needs eval for development. Three.js decoders need WASM in production.
    dev ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:"
      : "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:",
    "connect-src 'self' ws: wss: http: https:",
    "media-src 'self' blob: data: http: https:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    ...(secure ? ["upgrade-insecure-requests"] : []),
  ].join("; "));
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(self), geolocation=(), browsing-topics=()");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (secure && !dev) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
};

module.exports = { allowHttpOrigin, applySecurityHeaders, hasSameOrigin, isHttpsRequest, resolveClientIp };
