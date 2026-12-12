"use client";

import Link from "next/link";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ScrollLoad } from "@/components/kx/scroll-load";
import { KxErrorBanner, KxSkeletonRows } from "@/components/kx/states";
import { BACKEND } from "@/lib/constants";
import { useUser } from "@/lib/use-user";
import styles from "../../activity/page.module.css";

type Failure = { photo_id: string; relative_path: string; reason: string };
type FailurePage = { failures: Failure[]; next_cursor: string | null };

export default function PreviewFailuresPage() {
  const { isAdmin, isLoading } = useUser();
  const { data, error, isPending, isFetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery({
    queryKey: ["preview-failures"],
    enabled: isAdmin,
    initialPageParam: null as string | null,
    queryFn: async ({ signal, pageParam }): Promise<FailurePage> => {
      const params = new URLSearchParams({ limit: "50" });
      if (pageParam) params.set("after", pageParam);
      const response = await fetch(`${BACKEND}/pipelines/preview-failures?${params}`, { signal });
      if (!response.ok) throw new Error("Preview failures could not be loaded.");
      return response.json();
    },
    getNextPageParam: page => page.next_cursor ?? undefined,
    retry: false,
  });
  const failures = data?.pages.flatMap(page => page.failures) ?? [];

  return (
    <main className={`kx-page ${styles.page}`}>
      <Link href="/pipelines" className={styles.progress}>← Pipelines</Link>
      <h1 className="kx-title">Preview failures</h1>
      {!isLoading && !isAdmin && <p>Preview failure details are available to household admins.</p>}
      {(isLoading || (isAdmin && isPending)) && <KxSkeletonRows count={6} height={52} />}
      {isAdmin && error && <KxErrorBanner detail={error.message} onRetry={() => void refetch()} />}
      {isAdmin && data && (
        <>
          <p className="kx-lede">A file returns to the preview queue when its NAS source changes.</p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className={styles.caption}>Files with a recorded preview failure</caption>
              <thead><tr><th scope="col">Path on NAS</th><th scope="col">Recorded error</th><th scope="col">Original</th></tr></thead>
              <tbody>
                {failures.map(file => (
                  <tr key={file.photo_id}>
                    <td className={styles.filename}>
                      <Link href={`/pipelines?file=${encodeURIComponent(file.photo_id)}`}>{file.relative_path}</Link>
                    </td>
                    <td>{file.reason}</td>
                    <td><a href={`${BACKEND}/photos/${encodeURIComponent(file.photo_id)}/local?variant=original`}
                      target="_blank" rel="noopener noreferrer">Open original</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!failures.length && <p className={styles.empty}>No unresolved preview failures.</p>}
          </div>
          {isFetchingNextPage && <p role="status" className={styles.empty}>Loading more files…</p>}
          {hasNextPage && !isFetching && !error && <ScrollLoad onReach={() => void fetchNextPage()} />}
        </>
      )}
    </main>
  );
}
