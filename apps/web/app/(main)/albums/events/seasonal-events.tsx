"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { KxEmpty, KxErrorBanner, KxSkeletonCards } from "@/components/kx/states";
import { ScrollLoad } from "@/components/kx/scroll-load";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { BACKEND, fmt } from "@/lib/constants";

const PAGE_SIZE = 12;

type ChristmasCollection = {
  year: number;
  count: number;
  cover_photo_id: string;
  cover_media_kind: "photo" | "video";
  thumbnail_url?: string;
};

export function SeasonalEvents() {
  const [visible, setVisible] = useState(PAGE_SIZE);
  const query = useQuery({
    queryKey: ["kx-seasonal-events"],
    queryFn: async ({ signal }): Promise<{ christmas: ChristmasCollection[] }> => {
      const response = await fetch(`${BACKEND}/library/seasonal`, { signal });
      if (!response.ok) throw new Error("Seasonal events could not be loaded.");
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });
  const collections = query.data?.christmas ?? [];

  if (query.error) return <KxErrorBanner detail={query.error.message} onRetry={() => void query.refetch()} />;
  if (query.isPending) return <KxSkeletonCards />;
  if (!collections.length) return <KxEmpty title="No seasonal collections yet."
    body="Christmas collections appear when the library has Christmas Day or confirmed holiday photos and videos." />;

  return (
    <>
      <div className="kx-album-cards">
        {collections.slice(0, visible).map(({ year, count, cover_photo_id, cover_media_kind, thumbnail_url }) => (
          <Link key={year} href={`/albums/events/seasonal/${year}`} className="kx-album-card">
            <span className="kx-album-cover" aria-hidden="true">
              <OptimizedPhoto photoId={cover_photo_id} video={cover_media_kind === "video"} thumbnailUrl={thumbnail_url} />
            </span>
            <strong>Christmas {year}</strong>
            <small>{fmt.format(count)} {count === 1 ? "item" : "items"}</small>
          </Link>
        ))}
      </div>
      {visible < collections.length && <ScrollLoad onReach={() => setVisible(count => count + PAGE_SIZE)} />}
    </>
  );
}
