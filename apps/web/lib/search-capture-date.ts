import type { DateRange } from "@/components/kx/date-facet";

const monthFormat = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const dayFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });
const months = Array.from({ length: 12 }, (_, index) =>
  monthFormat.format(new Date(Date.UTC(2000, index, 1))),
);

export function searchCaptureMonth(query: string): { range: DateRange; label: string } | null {
  const match = /^([a-z]+)\.?\s+(\d{4})$/i.exec(query.trim());
  if (!match) return null;
  const name = match[1].toLowerCase();
  const month = months.findIndex((label) => {
    const lower = label.toLowerCase();
    return lower === name || lower.slice(0, 3) === name || (lower === "september" && name === "sept");
  });
  const year = Number(match[2]);
  if (month < 0 || year < 1000) return null;

  const from = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
  return { range: { field: "taken", from, to }, label: `${months[month]} ${year}` };
}

export function captureMonthDays(lastDay: string): string[] {
  const month = lastDay.slice(0, 7);
  const count = Number(lastDay.slice(8));
  return Array.from({ length: count }, (_, index) => `${month}-${String(count - index).padStart(2, "0")}`);
}

export function captureDayStops(days: string[], activeDay: string | null) {
  if (!days.length) return [];
  const last = days.length - 1;
  const active = activeDay ? days.indexOf(activeDay) : -1;
  const visible = new Set([0, last]);
  if (active > 0) {
    const center = Math.min(last - 1, active);
    for (let index = Math.max(1, center - 1); index <= Math.min(last - 1, center + 1); index++) {
      visible.add(index);
    }
  }
  const indices = Array.from(visible).sort((a, b) => a - b);
  return indices.map((index, position) => ({
    day: days[index],
    gapBefore: position > 0 && index > indices[position - 1] + 1,
  }));
}

export function formatCaptureDay(day: string): string {
  return dayFormat.format(new Date(day));
}
