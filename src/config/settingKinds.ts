import { parseHotkeyList } from "../utils/hotkeys";
import { normalizeToneStyles } from "./toneStyle";

/**
 * How one setting travels between localStorage, where everything is a string, and an
 * export file. Both directions answer undefined for a value the setting can't hold, so
 * nothing the app couldn't have saved itself gets out of storage or into it.
 */
export interface SettingKind {
  toFile: (stored: string) => unknown;
  toStorage: (value: unknown) => string | undefined;
}

const MAX_LINE = 500;
const MAX_TEXT = 100_000;
const MAX_LIST = 1000;
// .env holds one variable per line, and these are the characters dotenv breaks lines at.
const LINE_BREAKING = /[\u0000-\u001f\u007f\u2028\u2029]/;

export const isLine = (value: unknown, max = MAX_LINE): value is string =>
  typeof value === "string" && value.length <= max && !LINE_BREAKING.test(value);

/** The nearest text isLine accepts. */
export const asLine = (value: string): string =>
  value.replace(new RegExp(LINE_BREAKING, "g"), " ").slice(0, MAX_LINE);

const textKind = (accepts: (value: string) => boolean): SettingKind => {
  const check = (value: unknown): string | undefined =>
    typeof value === "string" && accepts(value) ? value : undefined;
  return { toFile: check, toStorage: check };
};

const jsonKind = (read: (value: unknown) => unknown): SettingKind => ({
  toFile: (stored) => {
    try {
      return read(JSON.parse(stored));
    } catch {
      return undefined;
    }
  },
  toStorage: (value) => {
    const valid = read(value);
    return valid === undefined ? undefined : JSON.stringify(valid);
  },
});

export const flag: SettingKind = {
  toFile: (stored) => (stored === "true" ? true : stored === "false" ? false : undefined),
  toStorage: (value) => (typeof value === "boolean" ? String(value) : undefined),
};

export const numberBetween = (min: number, max: number): SettingKind => {
  const check = (value: unknown): number | undefined =>
    typeof value === "number" && value >= min && value <= max ? value : undefined;
  return {
    toFile: (stored) => (stored.trim() ? check(Number(stored)) : undefined),
    toStorage: (value) => check(value)?.toString(),
  };
};

export const oneOf = (choices: readonly (string | number)[]): SettingKind =>
  textKind((value) => choices.map(String).includes(value));

/** A name, a model or an id: one line. */
export const line = textKind((value) => isLine(value));

/** A name in the AWS credentials file. It is also a line in .env, where a quote would go on. */
export const profileName = textKind((value) => isLine(value) && !/['"`#]/.test(value));

/** A prompt. */
export const text = textKind((value) => value.length <= MAX_TEXT && !value.includes("\0"));

/** Goes into the host or path of a request, so it can't hold a separator of either. */
export const urlPart = textKind((value) => isLine(value) && /^[\w.-]*$/.test(value));

const isLanguage = (value: unknown): value is string =>
  typeof value === "string" && /^([A-Za-z]{2,3}(-[A-Za-z]{2,4})?|auto)?$/.test(value);

export const language = textKind(isLanguage);

export const languageList = jsonKind((value) =>
  Array.isArray(value) && value.length <= MAX_LIST && value.every(isLanguage) ? value : undefined
);

/** Comma-separated hotkeys. Whether this computer can use them is decided apart. */
export const hotkeys = textKind(
  (value) => isLine(value) && (!value || !!parseHotkeyList(value)[0])
);

export const appList = jsonKind((value) => {
  if (!Array.isArray(value) || value.length > MAX_LIST) return undefined;
  const apps = value.map((app) => ({ id: app?.id, name: app?.name }));
  return apps.every(({ id, name }) => isLine(id) && isLine(name)) ? apps : undefined;
});

export const toneStyles = jsonKind((value) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? normalizeToneStyles(JSON.stringify(value))
    : undefined
);

// A key typed into the address itself is a secret like any other, so only the one
// parameter that addresses really carry (Azure's) stays.
const KEPT_PARAMETER = /^api[-_]version$/i;

const hasScheme = (value: string): boolean => /^[a-z][a-z\d+.-]*:\/\//i.test(value);

const parseAddress = (value: string): URL | null => {
  if (!isLine(value, 2048) || /[\s\\'"`<>]/.test(value)) return null;
  try {
    const url = new URL(hasScheme(value) ? value : `http://${value}`);
    return /^(https?|wss?):$/.test(url.protocol) && url.hostname ? url : null;
  } catch {
    return null;
  }
};
/** A server address without any credentials in it, or undefined when it isn't an address. */
export function cleanAddress(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const typed = value.trim();
  if (!typed) return "";
  const url = parseAddress(typed);
  if (!url) return undefined;
  const dropped = [...url.searchParams.keys()].filter((name) => !KEPT_PARAMETER.test(name));
  if (!url.username && !url.password && !url.hash && dropped.length === 0) return typed;
  url.username = "";
  url.password = "";
  url.hash = "";
  for (const name of dropped) url.searchParams.delete(name);
  const cleaned = url.toString().replace(/\/$/, "");
  return hasScheme(typed) ? cleaned : cleaned.replace(/^http:\/\//, "");
}

/** The address a request really goes to: its true host, whatever it is dressed up as. */
export const readableAddress = (value: string): string =>
  parseAddress(value.trim())?.href.replace(/\/$/, "") ?? value;

export const address: SettingKind = { toFile: cleanAddress, toStorage: cleanAddress };
