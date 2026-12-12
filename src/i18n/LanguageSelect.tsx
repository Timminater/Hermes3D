"use client";

import { useState } from "react";
import { Languages } from "lucide-react";
import { languageCookie } from "../../server/language";
import { getLocale, t } from "@/i18n";

export function LanguageSelect() {
  const [unavailable, setUnavailable] = useState(false);
  return (
    <div className="min-w-0">
      <label className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5">
          <Languages size={15} aria-hidden="true" />
          {t("Language")}
        </span>
        <select
          className="max-w-full rounded-md border border-cyan-500/25 bg-slate-950 px-2 py-1.5 text-xs text-cyan-50 focus-visible:outline-2 focus-visible:outline-cyan-400"
          value={getLocale()}
          onChange={(event) => {
            const next = event.target.value;
            if (next === getLocale()) return;
            try {
              const cookie = languageCookie(next, location.protocol === "https:");
              document.cookie = cookie;
              if (document.cookie.split(";").some((part) => part.trim() === cookie.split(";")[0])) {
                location.reload();
                return;
              }
            } catch {
              // Browser policy can deny first-party cookies.
            }
            setUnavailable(true);
          }}
        >
          <option value="en" lang="en">English</option>
          <option value="nl" lang="nl">Nederlands</option>
        </select>
      </label>
      {unavailable && <p role="alert" className="text-xs text-amber-300">{t("Allow cookies to save your language.")}</p>}
    </div>
  );
}
