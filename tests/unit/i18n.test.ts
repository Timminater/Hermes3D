import { afterEach, describe, expect, it } from "vitest";
import { formatLocale, getLocale, plural, t, tError, translate } from "@/i18n";
import { languageCookie, requestLanguage } from "../../server/language";

const original = document.documentElement.lang;
afterEach(() => {
  document.documentElement.lang = original;
});

describe("Studio language", () => {
  it.each([
    ["", "", "en"],
    ["", "nl-BE,nl;q=0.9,en;q=0.6", "nl"],
    ["", "fr-FR, NL-nl;q=0.9, en;q=0.8", "nl"],
    ["", "nl;q=0.1,en-GB;q=0.9", "en"],
    ["", "nl;q=0,en;q=0", "en"],
    ["", "nld,fr", "en"],
    ["", "nl;q=invalid", "en"],
    ["other=1; hermes3d-language=en", "nl", "en"],
    ["hermes3d-language=nl; other=1", "en", "nl"],
    ["hermes3d-language=nl<script>", "en", "en"],
    ["other-hermes3d-language=nl", "en", "en"],
  ])("selects %s / %s without using untrusted language names", (cookie, header, expected) => {
    expect(requestLanguage(cookie, header)).toBe(expected);
  });

  it("uses a separate year-long browser preference, restricted to supported languages", () => {
    expect(languageCookie("nl", true)).toEqual("hermes3d-language=nl; Path=/; Max-Age=31536000; SameSite=Lax; Secure");
    expect(languageCookie("en", false)).not.toContain("Secure");
    expect(() => languageCookie("nl; other=1", false)).toThrow();
  });

  it("keeps English and unknown strings readable and interpolates values only once", () => {
    document.documentElement.lang = "nl";
    expect(getLocale()).toBe("nl");
    expect(formatLocale()).toBe("nl-NL");
    expect(t("Language")).toBe("Taal");
    expect(translate("en", "Language")).toBe("Language");
    expect(t("Unknown {item}", { item: "$1 {item} <b>" })).toBe("Unknown $1 {item} <b>");
    expect(t("constructor")).toBe("constructor");
    expect(t("toString")).toBe("toString");
    expect(plural(1, "Task", "{count} tasks")).toBe("Taak");
    expect(plural(1234, "Task", "{count} tasks")).toBe("1.234 taken");
    document.documentElement.lang = "en";
    expect(plural(1234, "Task", "{count} tasks")).toBe("1234 tasks");
    expect(t("Language")).toBe("Language");
  });

  it("preserves remote diagnostics, codes and protocol addresses", () => {
    document.documentElement.lang = "nl";
    expect(tError("Gateway error (studio.upstream_error): Gateway token is invalid."))
      .toBe("Gatewayfout (studio.upstream_error): Ongeldig gatewaytoken.");
    expect(tError("Gateway error (denied): Customer service /x denied"))
      .toBe("Gatewayfout (denied): Customer service /x denied");
    expect(tError("Request failed with status 429.")).toBe("Het verzoek is mislukt met statuscode 429.");
    expect(tError("Gateway error (INVALID): Invalid role.")).toBe("Gatewayfout (INVALID): Ongeldige waarde voor rol.");
    expect(tError("Gateway closed (1000): Language")).toBe("Gatewayverbinding gesloten (1000): Language");
    expect(tError("Settings")).toBe("Settings");
    expect(tError("Upstream gateway closed (1001): Settings"))
      .toBe("De gateway heeft de verbinding gesloten (1001): Settings");
    expect(tError("Remote response from My Team 👋")).toBe("Remote response from My Team 👋");
  });
});
