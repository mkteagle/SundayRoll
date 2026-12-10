import { redirect } from "next/navigation";

export default async function EventsRedirect({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = new URLSearchParams();
  const filters = await searchParams;
  for (const key of ["category", "q", "date_from", "date_to"]) {
    const value = filters[key];
    if (typeof value === "string" && value) params.set(key, value);
  }
  const query = params.toString();
  redirect(query ? `/albums/events?${query}` : "/albums/events");
}
