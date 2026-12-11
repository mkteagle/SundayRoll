export const HOLIDAYS = {
  christmas: "Christmas",
  "christmas-cards": "Christmas Cards",
  halloween: "Halloween",
  "new-years": "New Year’s",
  "valentines-day": "Valentine’s Day",
  easter: "Easter",
} as const;

export type Holiday = keyof typeof HOLIDAYS;

export function isHoliday(value: string | null): value is Holiday {
  return value !== null && Object.hasOwn(HOLIDAYS, value);
}

export function seasonalYear(value: string) {
  const year = Number(value);
  return /^\d{4}$/.test(value) && year >= 1900 && year <= 9998 ? year : null;
}

export function seasonalCollectionTitle(holiday: Holiday, year: number) {
  return year === 0 ? "Undated Christmas Cards" : `${HOLIDAYS[holiday]} ${year}`;
}

export function seasonalEventsLabel(holiday: Holiday) {
  return holiday === "christmas-cards" ? HOLIDAYS[holiday] : "Seasonal";
}

export function seasonalEventsURL(holiday: Holiday) {
  if (holiday === "christmas-cards") return "/albums/events?category=christmas-cards";
  return "/albums/events?category=seasonal" + (holiday === "christmas" ? "" : `&holiday=${holiday}`);
}
