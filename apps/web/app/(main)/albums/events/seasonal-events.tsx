"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { KxEmpty, KxErrorBanner, KxSkeletonCards } from "@/components/kx/states";
import { ScrollLoad } from "@/components/kx/scroll-load";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { BACKEND, fmt } from "@/lib/constants";
import { HOLIDAYS, isHoliday, seasonalCollectionTitle, seasonalEventsURL, type Holiday } from "@/lib/seasonal";

const PAGE_SIZE = 12;
const holidayChoices = Object.keys(HOLIDAYS).filter(isHoliday).filter(holiday => holiday !== "christmas-cards");

type HolidayCollection = {
  year: number;
  count: number;
  cover_photo_id: string;
  cover_media_kind: "photo" | "video";
  thumbnail_url?: string;
};

export function SeasonalEvents() {
  const requested = useSearchParams().get("holiday");
  const holiday = isHoliday(requested) && requested !== "christmas-cards" ? requested : "christmas";
  return (
    <>
      <nav className="kx-chiprow" aria-label="Holidays">
        {holidayChoices.map(value => (
          <Link key={value} href={seasonalEventsURL(value)} prefetch={false}
            className={`kx-chip${value === holiday ? " is-active" : ""}`}
            aria-current={value === holiday ? "page" : undefined}>{HOLIDAYS[value]}</Link>
        ))}
      </nav>
      <HolidayCollections key={holiday} holiday={holiday} />
    </>
  );
}

export function HolidayCollections({ holiday }: { holiday: Holiday }) {
  const [visible, setVisible] = useState(PAGE_SIZE);
  const query = useQuery({
    queryKey: ["kx-seasonal-events", holiday],
    queryFn: async ({ signal }): Promise<HolidayCollection[]> => {
      const response = await fetch(`${BACKEND}/library/seasonal?holiday=${holiday}`, { signal });
      if (!response.ok) throw new Error("Seasonal events could not be loaded.");
      const data: { holiday: Holiday; collections: HolidayCollection[] } = await response.json();
      if (data.holiday !== holiday) throw new Error("This holiday could not be loaded.");
      return data.collections;
    },
    staleTime: 5 * 60 * 1000,
  });
  const collections = query.data ?? [];

  if (query.error) return <KxErrorBanner detail={query.error.message} onRetry={() => void query.refetch()} />;
  if (query.isPending) return <KxSkeletonCards />;
  if (!collections.length && holiday === "christmas-cards") return <KxEmpty title="No Christmas cards yet."
    body="Cards with Christmas or holiday card names appear here automatically." />;
  if (!collections.length) return <KxEmpty title={`No ${HOLIDAYS[holiday]} collections yet.`}
    body="Collections use the holiday’s dates and nearby photos and videos with matching holiday labels." />;

  return (
    <>
      <div className="kx-album-cards">
        {collections.slice(0, visible).map(({ year, count, cover_photo_id, cover_media_kind, thumbnail_url }) => (
          <Link key={year} href={`/albums/events/seasonal/${holiday}/${year === 0 ? "undated" : year}`} className="kx-album-card" prefetch={false}>
            <span className="kx-album-cover" aria-hidden="true">
              <OptimizedPhoto photoId={cover_photo_id} video={cover_media_kind === "video"} thumbnailUrl={thumbnail_url} />
            </span>
            <strong>{seasonalCollectionTitle(holiday, year)}</strong>
            <small>{fmt.format(count)} {count === 1 ? "item" : "items"}</small>
          </Link>
        ))}
      </div>
      {visible < collections.length && <ScrollLoad onReach={() => setVisible(count => count + PAGE_SIZE)} />}
    </>
  );
}
