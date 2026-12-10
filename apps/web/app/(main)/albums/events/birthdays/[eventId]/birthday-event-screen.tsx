"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CollectionPhotos, displayDate, requestCollection } from "@/components/kx/collection-photos";
import { KxEmpty, KxErrorBanner, KxSkeletonGrid } from "@/components/kx/states";
import { useUgreenNamedPeople } from "@/components/kx/use-people";
import { dateParam } from "@/lib/filter-url";
import { useUser } from "@/lib/use-user";
import {
  birthdayEventPath, birthdayEventsApi, birthdayEventsUrl, birthdayEventTitle, personIdPattern,
  useBirthdayProfile, type BirthdayEvent, type BirthdayProfile,
} from "../../birthday-events";

function latestBirthday(birthday: BirthdayProfile["birthday"] | undefined) {
  if (!birthday) return "";
  const today = new Date();
  let year = today.getFullYear();
  const dateIn = (year: number) => new Date(year, birthday.month - 1,
    Math.min(birthday.day, new Date(year, birthday.month, 0).getDate()));
  if (dateIn(year) > today) year -= 1;
  if (birthday.year && year < birthday.year) return "";
  const date = dateIn(year);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")].join("-");
}

function EventForm({ event, initialPerson, suggestedDate, review, onSaved, onCancel }: {
  event?: BirthdayEvent;
  initialPerson?: string;
  suggestedDate?: string;
  review?: "tags" | "day";
  onSaved: (id: string, personId: string) => void;
  onCancel?: () => void;
}) {
  const people = useUgreenNamedPeople(true);
  const [personId, setPersonId] = useState(event?.person_id ?? initialPerson ?? "");
  const profile = useBirthdayProfile(personId);
  const [date, setDate] = useState<string | undefined>(event?.event_date ?? (suggestedDate || undefined));
  const [title, setTitle] = useState(event?.title ?? "");
  const eventDate = date ?? latestBirthday(profile.data?.birthday);
  const save = useMutation({
    mutationFn: () => requestCollection<{ id: string }>(birthdayEventsApi + (event ? "/" + event.id : ""), {
      method: event ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ person_id: personId, event_date: eventDate, title: title.trim() || null }),
    }, "The birthday event could not be saved."),
    onSuccess: ({ id }) => onSaved(id, personId),
  });

  return <>
    <form onSubmit={submission => {
      submission.preventDefault();
      if (personId && eventDate) save.mutate();
    }}>
      <fieldset className="kx-birth-story-range" disabled={save.isPending}>
        <legend>{event ? "Event details" : "Tag the celebration"}</legend>
        <label>Whose birthday?
          <select className="kx-input" value={personId} required onChange={change => setPersonId(change.target.value)}>
            <option value="">{people.isPending ? "Loading people…" : "Choose a named person"}</option>
            {personId && !people.data?.some(person => person.id === personId) &&
              <option value={personId}>{profile.data?.display_name ?? event?.display_name ?? "Selected person"}</option>}
            {people.data?.map(person => <option key={person.id} value={person.id}>{person.label}</option>)}
          </select>
        </label>
        <label>Celebration date
          <input className="kx-input" type="date" required value={eventDate}
            onChange={change => setDate(change.target.value)} />
        </label>
        <label>Event title (optional)
          <input className="kx-input" type="text" maxLength={160} value={title}
            onChange={change => setTitle(change.target.value)} />
        </label>
        <button type="submit" className="kx-button" disabled={!personId || !eventDate || save.isPending}>
          {save.isPending ? "Saving…" : event ? "Save changes" : "Save birthday event"}
        </button>
        {onCancel && <button type="button" className="kx-chip" onClick={onCancel}>Cancel</button>}
      </fieldset>
    </form>
    {people.isError && <KxErrorBanner detail={people.error.message} onRetry={() => void people.refetch()} />}
    {save.isError && <p className="kx-cardmeta" role="alert">{save.error.message}</p>}
    {review && eventDate && <section className="kx-birthday-section" aria-label="Celebration photos">
      <h2>{review === "tags" ? "Birthday-tagged photos" : "Photos from this day"}</h2>
      <CollectionPhotos key={eventDate} endpoint={birthdayEventsApi}
        queryKey={["birthday-event-review", eventDate]} range={{ start_date: eventDate, end_date: eventDate }}
        finding birthdayTagged={review === "tags"} isAdmin={false} collection="event" />
    </section>}
  </>;
}

function ExistingEvent({ event, isAdmin }: { event: BirthdayEvent; isAdmin: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [finding, setFinding] = useState(params.get("find") === "1");
  const [taggedOnly, setTaggedOnly] = useState(params.get("tagged") === "1");
  const [from, setFrom] = useState<string>();
  const [to, setTo] = useState<string>();
  const start = from || event.event_date;
  const end = to || event.event_date;
  const eventUrl = birthdayEventsApi + "/" + event.id;
  const listUrl = birthdayEventsUrl + "&person=" + event.person_id;

  const updateLists = () => {
    void queryClient.invalidateQueries({ queryKey: ["birthday-events"] });
    void queryClient.invalidateQueries({ queryKey: ["birthday-suggestions"] });
  };
  const eventChanged = () => {
    updateLists();
    void queryClient.invalidateQueries({ queryKey: ["birthday-event", event.id] });
  };
  const remove = useMutation({
    mutationFn: () => requestCollection(eventUrl, { method: "DELETE" }, "The birthday event could not be removed."),
    onSuccess: () => {
      updateLists();
      router.push(listUrl);
    },
  });

  return <main className="kx-page">
    <header className="kx-people-album-header">
      <Link className="kx-people-album-back" href={birthdayEventsUrl}>← Birthdays</Link>
      <h1 className="kx-title">{birthdayEventTitle(event)}</h1>
      <div className="kx-collection-tools">
        <time className="kx-cardmeta" dateTime={event.event_date}>{displayDate(event.event_date)}</time>
        {event.display_name && <Link className="kx-chip" href={"/people?person=" + event.person_id}>{event.display_name}</Link>}
      </div>
    </header>
    {isAdmin && (editing ? <>
      <EventForm event={event} onCancel={() => setEditing(false)} onSaved={() => {
        eventChanged();
        setEditing(false);
        setFrom(undefined);
        setTo(undefined);
      }} />
      <button type="button" className="kx-button danger compact" disabled={remove.isPending} onClick={() => {
        if (window.confirm("Remove this birthday event? Its photos will stay in the library.")) remove.mutate();
      }}>{remove.isPending ? "Removing…" : "Remove event"}</button>
      {remove.isError && <p className="kx-cardmeta" role="alert">{remove.error.message}</p>}
    </> : <div className="kx-collection-tools" role="group" aria-label="Birthday event views">
      <button type="button" className={"kx-chip" + (!finding ? " is-active" : "")}
        aria-pressed={!finding} onClick={() => setFinding(false)}>Event photos</button>
      <button type="button" className={"kx-chip" + (finding ? " is-active" : "")}
        aria-pressed={finding} onClick={() => setFinding(true)}>Find photos</button>
      <button type="button" className="kx-chip" onClick={() => setEditing(true)}>Edit event</button>
    </div>)}
    {finding && isAdmin && <div className="kx-date-filter">
      <label>From <input className="kx-input" type="date" value={start} max={end}
        onChange={change => setFrom(change.target.value)} /></label>
      <label>To <input className="kx-input" type="date" value={end} min={start}
        onChange={change => setTo(change.target.value)} /></label>
      <label><input type="checkbox" checked={taggedOnly}
        onChange={change => setTaggedOnly(change.target.checked)} /> Birthday-tagged photos only</label>
    </div>}
    {(!finding || !isAdmin || start <= end) && <CollectionPhotos
      key={finding && isAdmin ? [start, end, taggedOnly].join(":") : "event"}
      endpoint={eventUrl + "/photos"} queryKey={["birthday-event-photos", event.id]}
      range={{ start_date: start, end_date: end }} finding={finding && isAdmin}
      birthdayTagged={finding && taggedOnly} collection="event" isAdmin={isAdmin} onChange={eventChanged} />}
  </main>;
}

export function BirthdayEventScreen({ eventId }: { eventId: string }) {
  const { isAdmin, isLoading: roleLoading } = useUser();
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const creating = eventId === "new";
  const query = useQuery({
    queryKey: ["birthday-event", eventId],
    enabled: !creating,
    queryFn: ({ signal }) => requestCollection<BirthdayEvent>(birthdayEventsApi + "/" + eventId, { signal },
      "The birthday event could not be loaded."),
  });
  if (query.data) return <ExistingEvent key={eventId} event={query.data} isAdmin={isAdmin} />;
  const person = params.get("person") ?? "";
  const personId = personIdPattern.test(person) ? person : "";
  const review = params.get("review") === "day" ? "day" : params.get("review") === "1" ? "tags" : undefined;

  return <main className="kx-page">
    <header className="kx-people-album-header">
      <Link className="kx-people-album-back" href={birthdayEventsUrl + (personId ? "&person=" + personId : "")}>← Birthdays</Link>
      <h1 className="kx-title">{creating ? "New birthday event" : "Birthday event"}</h1>
    </header>
    {creating && roleLoading && <p role="status">Opening event editor…</p>}
    {creating && !roleLoading && (isAdmin ? <EventForm initialPerson={personId} suggestedDate={dateParam(params.get("date"))}
      review={review} onSaved={id => {
        void queryClient.invalidateQueries({ queryKey: ["birthday-events"] });
        router.push(birthdayEventPath + "/" + id + "?find=1" + (review === "tags" ? "&tagged=1" : ""));
      }} /> : <KxEmpty title="A library admin can tag a birthday event" body="Saved events are available to the household." />)}
    {!creating && query.isPending && <KxSkeletonGrid count={8} tile={150} />}
    {!creating && query.isError && <KxErrorBanner detail={query.error.message} onRetry={() => void query.refetch()} />}
  </main>;
}
