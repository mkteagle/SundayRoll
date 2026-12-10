import { redirect } from "next/navigation";
import { eventCategoryURL } from "@/components/kx/album-card";

export default async function EventsRedirect({ searchParams }: {
  searchParams: Promise<{ category?: string | string[] }>;
}) {
  const { category } = await searchParams;
  redirect(typeof category === "string" ? eventCategoryURL(category) : "/albums/events");
}
