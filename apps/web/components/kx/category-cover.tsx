"use client";

import { useQuery } from "@tanstack/react-query";
import { OptimizedPhoto } from "@/components/optimized-photo";
import type { CategorySectionId } from "@/lib/category-navigation";
import { BACKEND } from "@/lib/constants";
import { albumsQuery, eventSection } from "./album-card";
import { LIBRARY_ICON_PATHS, NavIcon } from "./icons";
import type { LibraryPhoto } from "./photos";
import { useSidebarPeople } from "./use-people";

type Cover = { photoId: string; video?: boolean; thumbnailUrl?: string };
type LibrarySection = Exclude<CategorySectionId, "events" | "people-and-pets">;

const coverIcons: Record<CategorySectionId, string> = {
  events: "M3 6h18v15H3z M3 10h18 M8 3v5m8-5v5",
  "people-and-pets": LIBRARY_ICON_PATHS.people,
  places: LIBRARY_ICON_PATHS.locations,
  "photos-and-videos": LIBRARY_ICON_PATHS.allPhotos,
  things: LIBRARY_ICON_PATHS.vehicles,
};

const scenery = new Set(["Mountains", "Sunrise and sunset", "Forest", "Desert", "Beach", "Waterfall", "Grassland", "Snow", "Sky"]);
// Avoid promoting automatically tagged receipts, documents, and screenshots onto the landing page.
const objects = new Set(["Cars", "Bicycles", "Food", "Airplanes", "Trains", "Motorcycles", "Buses"]);

async function libraryCover(section: LibrarySection, signal: AbortSignal): Promise<Cover | undefined> {
  const media = section === "photos-and-videos";
  const path = media
    ? "/library/photos?sort=newest&media=photo&limit=1&signed_thumbnails=true"
    : `/ugreen/categories?group=${section === "places" ? "scenes" : "objects"}`;
  const response = await fetch(`${BACKEND}${path}`, { signal });
  if (!response.ok) throw new Error("Cover could not be loaded.");
  if (media) {
    const { photos }: { photos: LibraryPhoto[] } = await response.json();
    const photo = photos[0];
    return photo ? { photoId: photo.photo_id, thumbnailUrl: photo.thumbnail_url } : undefined;
  }

  const { categories }: { categories: { name: string; cover_photo_id: string | null }[] } = await response.json();
  const allowed = section === "places" ? scenery : objects;
  const photoId = categories.find(category => category.cover_photo_id && allowed.has(category.name))?.cover_photo_id;
  return photoId ? { photoId } : undefined;
}

function CoverImage({ section, cover }: { section: CategorySectionId; cover?: Cover }) {
  return (
    <span className="kx-category-cover" aria-hidden="true">
      <span className="kx-category-cover-icon"><NavIcon d={coverIcons[section]} size={32} /></span>
      {cover && <OptimizedPhoto key={cover.photoId} {...cover} />}
    </span>
  );
}

function EventsCover() {
  const { data: album } = useQuery({
    ...albumsQuery,
    staleTime: 60_000,
    retry: false,
    select: data => data.albums.find(row => row.cover_photo_id && eventSection(row)),
  });
  const cover = album?.cover_photo_id
    ? { photoId: album.cover_photo_id, video: album.cover_media_kind === "video" }
    : undefined;
  return <CoverImage section="events" cover={cover} />;
}

function PeopleCover() {
  const { data } = useSidebarPeople(true);
  const person = data?.albums.find(row => row.cover_photo_id);
  const cover = person?.cover_photo_id
    ? { photoId: person.cover_photo_id, video: person.cover_media_kind === "video" }
    : undefined;
  return <CoverImage section="people-and-pets" cover={cover} />;
}

function LibraryCover({ section }: { section: LibrarySection }) {
  const { data } = useQuery({
    queryKey: ["category-cover", section],
    queryFn: async ({ signal }) => await libraryCover(section, signal) ?? null,
    staleTime: 60_000,
    retry: false,
  });
  return <CoverImage section={section} cover={data ?? undefined} />;
}

export function CategoryCover({ section }: { section: CategorySectionId }) {
  if (section === "events") return <EventsCover />;
  if (section === "people-and-pets") return <PeopleCover />;
  return <LibraryCover section={section} />;
}
