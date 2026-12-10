import { notFound } from "next/navigation";
import { ChronologicalLibrary } from "@/components/kx/chronological-library";

export default async function ChristmasCollection({ params }: { params: Promise<{ year: string }> }) {
  const { year } = await params;
  const value = Number(year);
  if (!/^\d{4}$/.test(year) || value < 1900 || value > 9998) notFound();
  return <ChronologicalLibrary christmasYear={value} />;
}
