import { z } from "zod";

// Helpers shared by the request schemas. Not exported from the package.

/** Trims strings and turns blank ones into "absent". */
export const blankToUndefined = (value: unknown) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
};

/** Blank strings, null and NaN (an empty number input) become "absent". */
export const blankNumberToUndefined = (value: unknown) =>
  value === null || value === "" || (typeof value === "number" && Number.isNaN(value)) ? undefined : value;

export const isValidDate = (value: unknown) => z.iso.date().safeParse(value).success;

export const isoDate = (label: string) => z.iso.date({ error: `Enter the ${label} as a date (YYYY-MM-DD).` });

/** A required line of text, trimmed, 1 to max characters. */
export const text = (missing: string, max: number) =>
  z.string({ error: missing }).trim().min(1, { error: missing }).max(max, { error: `Use at most ${max} characters.` });

/** A two-letter US state code, upper-cased. */
export const stateCode = () =>
  z
    .string({ error: "Use the two-letter state code, e.g. TX." })
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, { error: "Use the two-letter state code, e.g. TX." });

/** A required email address, trimmed. */
export const requiredEmail = (missing = "Enter a valid email address.") =>
  z.preprocess(blankToUndefined, z.email({ error: missing }).max(200, { error: "Use at most 200 characters." }));

/** An optional email address: blank is absent. */
export const optionalEmail = () =>
  z.preprocess(blankToUndefined, z.email({ error: "Enter a valid email address." }).max(200, { error: "Use at most 200 characters." }).optional());
