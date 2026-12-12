import { headers } from "next/headers";
import { requestLanguage } from "../../server/language";
import type { Locale } from "./index";

export async function pageLanguage(): Promise<Locale> {
  const request = await headers();
  return requestLanguage(request.get("cookie") ?? "", request.get("accept-language") ?? "") === "nl" ? "nl" : "en";
}
