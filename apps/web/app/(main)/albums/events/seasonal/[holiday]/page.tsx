import { notFound } from "next/navigation";
import { ChronologicalLibrary } from "@/components/kx/chronological-library";
import { seasonalYear } from "@/lib/seasonal";

export default async function LegacyChristmasCollection({ params }: { params: Promise<{ holiday: string }> }) {
  const { holiday } = await params;
  const year = seasonalYear(holiday);
  if (year === null) notFound();
  return <ChronologicalLibrary seasonal={{ holiday: "christmas", year }} />;
}
