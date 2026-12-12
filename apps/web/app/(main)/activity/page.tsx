"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { BACKEND } from "@/lib/constants";
import { KxErrorBanner, KxSkeletonRows } from "@/components/kx/states";
import styles from "./page.module.css";

type Kind = "all" | "imported" | "indexed";
interface Activity {
  event_id: string;
  photo_id: string;
  filename: string;
  occurred_at: string;
  kind: Exclude<Kind, "all">;
}
interface History { events: Activity[]; next_cursor: string | null }

export default function ActivityPage() {
  const [kind, setKind] = useState<Kind>("all");
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const sentinel = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(true);
  const { data, error, isPending, isFetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch, dataUpdatedAt } = useInfiniteQuery({
    queryKey: ["import-activity", kind, search],
    initialPageParam: null as string | null,
    queryFn: async ({ signal, pageParam }): Promise<History> => {
      const params = new URLSearchParams({ kind, search, limit: "50" });
      if (pageParam) params.set("cursor", pageParam);
      const response = await fetch(`${BACKEND}/import-activity?${params}`, { signal });
      if (!response.ok) throw new Error(response.status === 403
        ? "An administrator account is needed to view the library activity log."
        : response.status === 401 ? "Sign in to view library activity."
        : "Activity could not be loaded. Please try again.");
      return response.json();
    },
    getNextPageParam: page => page.next_cursor ?? undefined,
    refetchInterval: ({ state }) => live && (state.data?.pages.length ?? 0) <= 1 ? 10000 : false,
    retry: false,
  });
  const events = data?.pages.flatMap(page => page.events) ?? [];

  useEffect(() => {
    const target = sentinel.current;
    if (!target || !hasNextPage || isFetching || error) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void fetchNextPage();
    }, { root: target.closest(".kx-content"), rootMargin: "400px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [error, fetchNextPage, hasNextPage, isFetching]);

  return (
    <main className={`kx-page ${styles.page}`}>
      <h1 className="kx-title">Library activity</h1>
      <p className="kx-lede">A file-by-file record of what reached your library and what finished indexing.</p>
      <Link href="/pipelines" className={styles.progress}>View overall processing progress →</Link>
      <form className={styles.controls} onSubmit={(event) => {
        event.preventDefault(); setSearch(draft.trim());
      }}>
        <label className={styles.search}>Filename
          <input className="kx-input" value={draft} maxLength={200} placeholder="Search filenames…"
            onChange={(event) => setDraft(event.target.value)} />
        </label>
        <button className={styles.button} type="submit">Search</button>
        <label>Activity
          <select className="kx-select" value={kind} onChange={(event) => {
            setKind(event.target.value as Kind);
          }}>
            <option value="all">All activity</option>
            <option value="imported">Added to library</option>
            <option value="indexed">Indexing completed</option>
          </select>
        </label>
      </form>
      <div className={styles.status}>
        <label><input type="checkbox" checked={live} onChange={(event) => setLive(event.target.checked)} /> Auto-refresh</label>
        <span>{(data?.pages.length ?? 0) > 1 ? "Viewing older activity" : live ? "Refreshes every 10 seconds" : "Auto-refresh paused"}</span>
        <button className={styles.button} disabled={isFetching} onClick={() => void refetch()}>Refresh</button>
      </div>
      {error && <KxErrorBanner detail={error.message} onRetry={() => void refetch()} />}
      {isPending ? <KxSkeletonRows count={8} height={56} /> : data && (
        <>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className={styles.caption}>Newest first · Times shown in your local timezone</caption>
              <thead><tr><th scope="col">Filename</th><th scope="col">Activity</th><th scope="col">Recorded at</th></tr></thead>
              <tbody>{events.map((event) => (
                <tr key={event.event_id}>
                  <td className={styles.filename}><Link href={`/pipelines?file=${encodeURIComponent(event.photo_id)}`}>{event.filename}</Link></td>
                  <td><span className={styles.badge} data-kind={event.kind}>{event.kind === "imported" ? "Added to library" : "Indexing completed"}</span></td>
                  <td className={styles.time}><time dateTime={event.occurred_at} title={event.occurred_at}>
                    {new Date(event.occurred_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" })}
                  </time></td>
                </tr>
              ))}</tbody>
            </table>
            {events.length === 0 && <p className={styles.empty}>{search ? "No activity matches that filename." : "No recorded activity yet."}</p>}
          </div>
          {isFetchingNextPage && <p className={styles.empty} role="status">Loading more activity…</p>}
          <div ref={sentinel} aria-hidden="true" style={{ height: 1 }} />
        </>
      )}
      <p className={styles.note}>“Added to library” is when Sunday Roll created the catalog record, not when the photo was taken.
        Older records may reflect catalog migration. “Indexing completed” means analysis finished; it does not guarantee a face was found.
        This history records completed work, not failed attempts or files still waiting.</p>
      {dataUpdatedAt > 0 && <p className={styles.note}>Last checked {new Date(dataUpdatedAt).toLocaleTimeString()}</p>}
    </main>
  );
}
