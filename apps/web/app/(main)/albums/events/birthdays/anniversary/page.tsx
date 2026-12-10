"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { CollectionPhotos, displayDate } from "@/components/kx/collection-photos";
import { KxEmpty } from "@/components/kx/states";
import { dateParam } from "@/lib/filter-url";
import { useUser } from "@/lib/use-user";
import {
  birthdayEventPath, birthdayEventsApi, birthdayEventsUrl, personIdPattern, useBirthdayProfile,
} from "../../birthday-events";

function AnniversaryPhotos() {
  const params = useSearchParams();
  const person = params.get("person") ?? "";
  const personId = personIdPattern.test(person) ? person : "";
  const date = dateParam(params.get("date"));
  const profile = useBirthdayProfile(personId);
  const { isAdmin } = useUser();
  const back = birthdayEventsUrl + (personId ? "&person=" + personId : "");
  const name = profile.data?.display_name;
  const year = Number(date.slice(0, 4));
  const monthEnd = date ? new Date(date + "T00:00:00Z") : null;
  if (monthEnd) monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  const monthUrl = monthEnd ? "/gallery?" + new URLSearchParams({
    date_from: date.slice(0, 7) + "-01",
    date_to: monthEnd.toISOString().slice(0, 10),
  }) : null;

  return <main className="kx-page">
    <header className="kx-people-album-header">
      <Link className="kx-people-album-back" href={back}>← Birthday anniversaries</Link>
      <h1 className="kx-title">{date ? (name ? name + "’s birthday" : "Birthday") + " · " + year : "Birthday anniversary"}</h1>
      {date && <time className="kx-cardmeta" dateTime={date}>{displayDate(date)}</time>}
    </header>
    {personId && date ? <>
      <div className="kx-collection-tools">
        {monthUrl && <Link className="kx-chip" href={monthUrl}>Browse the birthday month</Link>}
        {isAdmin && <Link className="kx-button" href={birthdayEventPath + "/new?" + new URLSearchParams({ person: personId, date })}>
          Tag a birthday event
        </Link>}
      </div>
      <CollectionPhotos key={date} endpoint={birthdayEventsApi}
        queryKey={["birthday-anniversary-photos", date]} range={{ start_date: date, end_date: date }}
        finding isAdmin={false} collection="event" />
    </> : <KxEmpty title="Choose a birthday anniversary" body="Open a year from the Birthdays page to see the photos." />}
  </main>;
}

export default function BirthdayAnniversaryPage() {
  return <Suspense fallback={<main className="kx-page"><p role="status">Opening birthday photos…</p></main>}>
    <AnniversaryPhotos />
  </Suspense>;
}
