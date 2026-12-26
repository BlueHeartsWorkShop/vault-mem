import { en } from "./en.js";
import type { Messages } from "./en.js";
import { ko } from "./ko.js";

export type { Messages };
export type Locale = "en" | "ko";

export const DEFAULT_LOCALE: Locale = "en";

export function getMessages(locale: Locale = DEFAULT_LOCALE): Messages {
  return locale === "ko" ? ko : en;
}

export { en, ko };
