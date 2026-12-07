"use client";

import { OptimizedPhoto } from "@/components/optimized-photo";

import { Suspense, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { BACKEND, fmt } from "@/lib/constants";
import { useLightbox, type LightboxPhoto } from "@/components/photo-lightbox";
import { KxPeoplePicker } from "@/components/kx/people-picker";
import { useNamedPeople, useUgreenNamedPeople } from "@/components/kx/use-people";
import { UgreenPhotoGallery } from "@/components/ugreen-categories";
import { KxEmpty, KxEmptyResults, KxErrorBanner, KxSkeletonGrid } from "@/components/kx/states";
import { tileSpan } from "@/components/kx/photos";
import { photoThumb } from "@/lib/photo-url";

interface TogetherPhoto {
  photo_id: string;
  photo_url: string;
  thumb_url: string;
  flickr_url: string;
  photo_title: string;
}

interface TogetherResponse {
  photos: TogetherPhoto[];
  count: number;
  people_count: number;
}

export default function TogetherPage() {
  return (
    <main className="kx-page">
      <Suspense fallback={<KxSkeletonGrid count={9} />}>
        <TogetherScreen />
      </Suspense>
    </main>
  );
}

/**
 * The intersection: photos where everyone picked appears at once. One person
 * is a valid question too — it is the same pile, just larger.
 */
function TogetherScreen() {
  // Existing links from Kindred groups carry detection-cluster IDs.
  const legacySelection = useSearchParams().get("people");
  return <TogetherSelection key={legacySelection} legacySelection={legacySelection} />;
}

function TogetherSelection({ legacySelection }: { legacySelection: string | null }) {
  const { openLightbox } = useLightbox();
  const legacy = Boolean(legacySelection);
  const kindredPeople = useNamedPeople("people", legacy);
  const ugreenPeople = useUgreenNamedPeople(!legacy);
  const peopleQuery = legacy ? kindredPeople : ugreenPeople;
  const people = peopleQuery.data ?? [];
  const [selected, setSelected] = useState(() => new Set(legacySelection?.split(",").filter(Boolean)));

  const ids = useMemo(() => [...selected].sort(), [selected]);
  const chosen = people.filter((person) => selected.has(person.id));
  const togetherParams = new URLSearchParams(ids.map(id => ["album_id", id]));

  const { data, error, isPending, refetch } = useQuery<TogetherResponse>({
    queryKey: ["kx-together", ids.join(",")],
    queryFn: async ({ signal }) => {
      const response = await fetch(
        `${BACKEND}/photos/together?people=${encodeURIComponent(ids.join(","))}&limit=200`,
        { signal },
      );
      if (!response.ok) throw new Error("Those photos could not be loaded.");
      return response.json();
    },
    enabled: legacy && ids.length > 0,
    staleTime: 60 * 1000,
  });

  const photos = data?.photos ?? [];

  const lightboxPhotos = useMemo<LightboxPhoto[]>(
    () =>
      photos.map((photo) => ({
        photo_id: photo.photo_id,
        thumb_url: photoThumb(photo),
        photo_url: photo.photo_url,
        flickr_url: photo.flickr_url,
        photo_title: photo.photo_title,
      })),
    [photos],
  );

  const remove = (id: string) => {
    const next = new Set(selected);
    next.delete(id);
    setSelected(next);
  };

  return (
    <>
      <h1 className="kx-title">Together</h1>
      <p className="kx-lede">Pick anyone and see only the photos where they all appear.</p>

      <div className="kx-togetherbar">
        <span className="kx-field-label" style={{ width: "auto" }}>
          Showing
        </span>

        {chosen.map((person) => (
          <button
            key={person.id}
            className="kx-personpill-sel"
            aria-label={`Remove ${person.label}`}
            onClick={() => remove(person.id)}
          >
            {person.avatar && <img src={person.avatar} alt="" />}
            {person.label}
            <span className="kx-mono" aria-hidden="true">
              ×
            </span>
          </button>
        ))}

        {peopleQuery.data && <KxPeoplePicker people={people} selected={selected} onChange={setSelected} label="Add someone" />}

        {/* TODO: "first in 2019" needs the earliest date in the intersection.
            /photos/together returns no dates on its rows, so only the count is
            stated. A `first_seen` field on the response would complete it. */}
        {legacy && ids.length > 0 && data && (
          <span className="kx-cardmeta tail">
            {fmt.format(data.count)} {data.count === 1 ? "photo" : "photos"} together
          </span>
        )}
      </div>

      {peopleQuery.isError && <KxErrorBanner detail="People could not be loaded." onRetry={() => void peopleQuery.refetch()} />}
      {ids.length === 0 && peopleQuery.isPending && <KxSkeletonGrid count={9} />}
      {ids.length === 0 && peopleQuery.data && (
        <KxEmpty
          title="Nobody picked yet."
          body="Choose one person to see everything they are in, or two to see only where they overlap."
        />
      )}

      {!legacy && ids.length > 0 && <UgreenPhotoGallery endpoint={`/together?${togetherParams}`} />}

      {legacy && ids.length > 0 && error && (
        <KxErrorBanner detail={(error as Error).message} onRetry={() => void refetch()} />
      )}
      {legacy && ids.length > 0 && !error && isPending && <KxSkeletonGrid count={9} />}
      {legacy && ids.length > 0 && !error && !isPending && photos.length === 0 && (
        <KxEmptyResults onClear={() => setSelected(new Set())} />
      )}

      {legacy && photos.length > 0 && (
        <div className="kx-daygrid">
          {photos.map((photo, index) => (
            <button
              key={photo.photo_id}
              className={`kx-tile ${tileSpan(index)}`.trim()}
              aria-label={photo.photo_title || "Open photo"}
              onClick={() => openLightbox(photo.photo_id, lightboxPhotos)}
            >
              <OptimizedPhoto photoId={photo.photo_id} />
            </button>
          ))}
        </div>
      )}
    </>
  );
}
