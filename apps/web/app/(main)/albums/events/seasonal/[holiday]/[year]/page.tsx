import { notFound } from "next/navigation";
import { ChronologicalLibrary } from "@/components/kx/chronological-library";
import { isHoliday, seasonalYear } from "@/lib/seasonal";

export default async function SeasonalCollection({ params }: { params: Promise<{ holiday: string; year: string }> }) {
  const { holiday, year: requestedYear } = await params;
  const year = seasonalYear(requestedYear);
  if (!isHoliday(holiday) || year === null) notFound();
  return <ChronologicalLibrary seasonal={{ holiday, year }} />;
}
