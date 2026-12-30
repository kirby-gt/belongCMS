// Dates in an imported spreadsheet are whatever the church typed, or whatever
// Excel turned them into. Postgres would read 04/12/1985 as April 12 and reject
// 25/12/1985, so work out the day here instead of handing it the raw text.

// How to read all-number dates such as 04/12/1985. The importer picks this,
// because nothing in the date itself says which part is the day.
export type DateOrder = "dmy" | "mdy";

const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

const TIME = "(?:[T ]\\d.*)?"; // Excel sometimes adds " 0:00"
const YEAR_FIRST = new RegExp(`^(\\d{4})[-/.]?(\\d{1,2})[-/.]?(\\d{1,2})${TIME}$`);
const ALL_NUMBERS = new RegExp(`^(\\d{1,2})[-/. ](\\d{1,2})[-/. ](\\d{4}|\\d{2})${TIME}$`);
const DAY_MONTH_NAME = /^(\d{1,2})(?:st|nd|rd|th)?[-/ ]*([a-z]{3,9})\.?,?[-/ ]*(\d{4}|\d{2})$/i;
const MONTH_NAME_DAY = /^([a-z]{3,9})\.?[-/ ]*(\d{1,2})(?:st|nd|rd|th)?(?:, *|[-/ ]+)(\d{4}|\d{2})$/i;

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  // Date rolls 31 April over to 1 May; a real date comes back unchanged.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function monthNumber(name: string) {
  return MONTHS.findIndex((m) => m.startsWith(name.toLowerCase())) + 1;
}

// Returns YYYY-MM-DD, null for a blank cell, or throws a message for the importer.
export function parseImportDate(raw: string | null | undefined, label: string, order: DateOrder): string | null {
  const text = raw?.trim();
  if (!text) return null;

  let parts: [year: string, month: number, day: number] | undefined;
  let match: RegExpMatchArray | null;
  if ((match = text.match(YEAR_FIRST))) parts = [match[1], +match[2], +match[3]];
  else if ((match = text.match(ALL_NUMBERS))) {
    parts = order === "dmy" ? [match[3], +match[2], +match[1]] : [match[3], +match[1], +match[2]];
  } else if ((match = text.match(DAY_MONTH_NAME))) parts = [match[3], monthNumber(match[2]), +match[1]];
  else if ((match = text.match(MONTH_NAME_DAY))) parts = [match[3], monthNumber(match[1]), +match[2]];

  let date: string | null = null;
  if (parts) {
    const [year, month, day] = parts;
    if (year.length === 4) date = isoDate(+year, month, day);
    else {
      // Births, joinings and baptisms are in the past, so 65 is 1965, not 2065.
      date = isoDate(2000 + +year, month, day);
      if (!date || date > new Date().toISOString().slice(0, 10)) date = isoDate(1900 + +year, month, day);
    }
  }
  if (date) return date;
  const expected = text.match(ALL_NUMBERS) ? (order === "dmy" ? "day/month/year" : "month/day/year") : "";
  throw new Error(`${label} "${text}" is not a valid ${expected ? expected + " " : ""}date`);
}
