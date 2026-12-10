"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { displayDate, requestCollection } from "@/components/kx/collection-photos";
import { KxErrorBanner, KxSkeletonCards } from "@/components/kx/states";
import { replaceFilterParams } from "@/lib/filter-url";
import { BACKEND, fmt } from "@/lib/constants";
import { useUser } from "@/lib/use-user";

export const birthdayEventsUrl = "/albums/events?category=birthdays";
export const birthdayEventPath = "/albums/events/birthdays";
export const birthdayEventsApi = BACKEND + "/birthday-events";
export const personIdPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

type EventCover = {
  event_date: string;
  photo_count: number;
  cover_photo_id: string | null;
  cover_media_kind: "photo" | "video" | null;
};

export type BirthdayEvent = EventCover & {
  id: string;
  person_id: string;
  display_name: string | null;
  title: string | null;
};

export type BirthdayProfile = {
  display_name: string | null;
  birthday: { month: number; day: number; year: number | null } | null;
};

type EventPage = { events: BirthdayEvent[]; next_offset: number | null };
type AnniversaryPage = { anniversaries: EventCover[]; next_before: string | null };
type BirthdayPerson = { id: string; display_name: string };
type SuggestionPage = { suggestions: EventCover[]; next_before: string | null };

export function birthdayEventTitle(event: BirthdayEvent) {
  return event.title || (event.display_name ? event.display_name + "’s birthday" : "Birthday event");
}

export function useBirthdayProfile(personId: string) {
  return useQuery({
    queryKey: ["ugreen-person-profile", personId],
    enabled: Boolean(personId),
    queryFn: ({ signal }) => requestCollection<BirthdayProfile>(
      BACKEND + "/ugreen/people/" + personId, { signal }, "The person could not be loaded."),
  });
}

function BirthdayCard({ event, title, href }: { event: EventCover; title: string; href: string }) {
  return <Link href={href} className="kx-album-card" prefetch={false}>
    <span className="kx-album-cover" aria-hidden="true">
      {event.cover_photo_id && <OptimizedPhoto photoId={event.cover_photo_id} video={event.cover_media_kind === "video"} />}
    </span>
    <strong>{title}</strong>
    <time className="kx-cardmeta" dateTime={event.event_date}>{displayDate(event.event_date)}</time>
    <small>{fmt.format(event.photo_count)} {event.photo_count === 1 ? "item" : "items"}</small>
  </Link>;
}

function BirthdayAnniversaries({ personId }: { personId: string }) {
  const profile = useBirthdayProfile(personId);
  const hasBirthday = Boolean(profile.data?.birthday);
  const query = useInfiniteQuery({
    queryKey: ["birthday-anniversaries", personId, profile.data?.birthday],
    enabled: hasBirthday,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ person_id: personId });
      if (pageParam) params.set("before", pageParam);
      return requestCollection<AnniversaryPage>(birthdayEventsApi + "/anniversaries?" + params, { signal },
        "Birthday anniversaries could not be loaded.");
    },
    getNextPageParam: page => page.next_before ?? undefined,
  });
  const anniversaries = query.data?.pages.flatMap(page => page.anniversaries) ?? [];
  return <section className="kx-birthday-section" aria-label="Birthday anniversaries">
    <h2>Birthday anniversaries</h2>
    {profile.isError && <KxErrorBanner detail={profile.error.message} onRetry={() => void profile.refetch()} />}
    {profile.isSuccess && !hasBirthday && <p className="kx-cardmeta">
      Add a birthday to show photos from that date each year. <Link href={"/people?person=" + personId}>Open profile</Link>
    </p>}
    {(profile.isPending || (hasBirthday && query.isPending)) && <KxSkeletonCards count={4} minWidth={210} height={180} />}
    {query.isError && <KxErrorBanner detail={query.error.message}
      onRetry={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())} />}
    {query.isSuccess && !anniversaries.length && <p className="kx-cardmeta">No anniversaries in the library’s date range yet.</p>}
    <div className="kx-album-cards">
      {anniversaries.map(event => {
        const params = new URLSearchParams({ person: personId, date: event.event_date });
        return <BirthdayCard key={event.event_date} event={event} title={"Birthday " + Number(event.event_date.slice(0, 4))}
          href={birthdayEventPath + "/anniversary?" + params} />;
      })}
    </div>
    {query.hasNextPage && !query.isFetchNextPageError && <button type="button" className="kx-button kx-collection-more"
      disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
        {query.isFetchingNextPage ? "Loading…" : "Older birthdays"}
    </button>}
  </section>;
}

function SavedBirthdays({ personId }: { personId: string }) {
  const query = useInfiniteQuery({
    queryKey: ["birthday-events", personId],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ offset: String(pageParam) });
      if (personId) params.set("person_id", personId);
      return requestCollection<EventPage>(birthdayEventsApi + "?" + params, { signal }, "Birthday events could not be loaded.");
    },
    getNextPageParam: page => page.next_offset ?? undefined,
  });
  const years = new Map<string, BirthdayEvent[]>();
  for (const page of query.data?.pages ?? []) {
    for (const event of page.events) {
      const year = event.event_date.slice(0, 4);
      const group = years.get(year);
      if (group) group.push(event);
      else years.set(year, [event]);
    }
  }

  return <>
    {query.isPending && <KxSkeletonCards count={4} minWidth={210} height={180} />}
    {query.isError && <KxErrorBanner detail={query.error.message}
      onRetry={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())} />}
    {query.isSuccess && !years.size && <p className="kx-lede">No birthday events saved yet.</p>}
    {[...years].map(([year, events]) => <section key={year} className="kx-birthday-section" aria-label={year}>
      <h2>{Number(year)}</h2>
      <div className="kx-album-cards">
        {events.map(event => <BirthdayCard key={event.id} event={event} title={birthdayEventTitle(event)}
          href={birthdayEventPath + "/" + event.id} />)}
      </div>
    </section>)}
    {query.hasNextPage && !query.isFetchNextPageError && <button type="button" className="kx-button kx-collection-more"
      disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
      {query.isFetchingNextPage ? "Loading…" : "More birthday events"}
    </button>}
  </>;
}

function BirthdaySuggestions({ personId }: { personId: string }) {
  const query = useInfiniteQuery({
    queryKey: ["birthday-suggestions", personId],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: "12" });
      if (personId) params.set("person_id", personId);
      if (pageParam) params.set("before", pageParam);
      return requestCollection<SuggestionPage>(birthdayEventsApi + "/suggestions?" + params,
        { signal }, "Birthday suggestions could not be loaded.");
    },
    getNextPageParam: page => page.next_before ?? undefined,
  });
  const suggestions = query.data?.pages.flatMap(page => page.suggestions) ?? [];
  return <section className="kx-birthday-section" aria-label="Possible celebrations">
    <h2>Possible celebrations</h2>
    {query.isPending && <KxSkeletonCards count={4} minWidth={210} height={180} />}
    {query.isError && <KxErrorBanner detail={query.error.message}
      onRetry={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())} />}
    {query.isSuccess && !suggestions.length && <p className="kx-cardmeta">No more celebrations with birthday or party clues to review.</p>}
    <div className="kx-album-cards">
      {suggestions.map(event => {
        const params = new URLSearchParams({ date: event.event_date, review: "day" });
        if (personId) params.set("person", personId);
        return <BirthdayCard key={event.event_date} event={event} title="Review celebration"
          href={birthdayEventPath + "/new?" + params} />;
      })}
    </div>
    {query.hasNextPage && !query.isFetchNextPageError && <button type="button" className="kx-button kx-collection-more"
      disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
      {query.isFetchingNextPage ? "Loading…" : "More suggestions"}
    </button>}
  </section>;
}

export function BirthdayEvents() {
  const params = useSearchParams();
  const { isAdmin } = useUser();
  const person = params.get("person") ?? "";
  const personId = personIdPattern.test(person) ? person : "";
  const profile = useBirthdayProfile(personId);
  const people = useQuery({
    queryKey: ["people-with-birthdays"],
    enabled: !personId,
    queryFn: ({ signal }) => requestCollection<{ people: BirthdayPerson[] }>(birthdayEventsApi + "/people", { signal },
      "The birthday list could not be loaded."),
  });
  const singlePerson = people.data?.people.length === 1 ? people.data.people[0] : undefined;
  const anniversaryPersonId = personId || singlePerson?.id || "";
  return <>
    <div className="kx-collection-tools">
      {personId && <>
        <Link href={"/people?person=" + personId} className="kx-chip">
          {profile.data?.display_name ?? "Back to person"}
        </Link>
        <Link href={birthdayEventsUrl} className="kx-chip">All birthdays</Link>
      </>}
      {!personId && !!people.data?.people.length && <label>
        <span className="kx-cardmeta">Whose birthdays? </span>
        <select className="kx-input" value={anniversaryPersonId} onChange={event => replaceFilterParams({ person: event.target.value })}>
          <option value="">Select a person</option>
          {people.data.people.map(person => <option key={person.id} value={person.id}>{person.display_name}</option>)}
        </select>
      </label>}
      {isAdmin && <Link className="kx-button" href={birthdayEventPath + "/new" + (anniversaryPersonId ? "?person=" + anniversaryPersonId : "")}>
        New birthday event
      </Link>}
    </div>
    {!personId && people.isError && <KxErrorBanner detail={people.error.message} onRetry={() => void people.refetch()} />}
    {anniversaryPersonId && <BirthdayAnniversaries personId={anniversaryPersonId} />}
    {isAdmin && <BirthdaySuggestions personId={anniversaryPersonId} />}
    <section className="kx-birthday-section" aria-label="Saved birthday events">
      <h2>Saved birthday events</h2>
      <SavedBirthdays personId={personId} />
    </section>
  </>;
}
