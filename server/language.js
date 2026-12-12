"use strict";

// Shared by the standalone login form and Studio. A preference is only a
// language code. It carries no authority and is independent of authentication.
const LANGUAGE_COOKIE = "hermes3d-language";

function requestLanguage(cookie = "", acceptLanguage = "") {
  const preferred = /(?:^|;\s*)hermes3d-language=(nl|en)(?:;|$)/.exec(cookie);
  if (preferred) return preferred[1];

  let selected = "en";
  let best = 0;
  for (const entry of acceptLanguage.split(",")) {
    const match = /^\s*(nl|en)(?:-[\w-]+)?(?:\s*;\s*q\s*=\s*(0(?:\.\d+)?|1(?:\.0+)?))?\s*$/i.exec(entry);
    if (!match) continue;
    const quality = Number(match[2] ?? 1);
    if (quality > best) {
      selected = match[1].toLowerCase();
      best = quality;
    }
  }
  return selected;
}

function languageCookie(language, secure) {
  if (language !== "nl" && language !== "en") throw new Error("Unsupported Studio language");
  return LANGUAGE_COOKIE + "=" + language + "; Path=/; Max-Age=31536000; SameSite=Lax" + (secure ? "; Secure" : "");
}

module.exports = { requestLanguage, languageCookie };
