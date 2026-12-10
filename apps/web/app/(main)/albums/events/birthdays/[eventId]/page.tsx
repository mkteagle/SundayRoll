import { Suspense } from "react";
import { notFound } from "next/navigation";
import { BirthdayEventScreen } from "./birthday-event-screen";

export default async function BirthdayEventPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  if (eventId !== "new" && !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(eventId)) notFound();
  return <Suspense fallback={<main className="kx-page"><p role="status">Opening birthday event…</p></main>}>
    <BirthdayEventScreen eventId={eventId} />
  </Suspense>;
}
