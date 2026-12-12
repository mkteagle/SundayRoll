"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import { BACKEND } from "@/lib/constants";
import { KxErrorBanner, KxSkeletonRows } from "@/components/kx/states";
import { usePipelines } from "@/components/kx/use-library";
import { useUser } from "@/lib/use-user";
import { IndexerWorkflow, ReportTime, Status, WorkerReport } from "./workflow";
import { backupReport, libraryStages, pipelineStatus } from "./workflow-model";
import styles from "./workflow.module.css";
import { FileProgress } from "./file-progress";

type FlickrCoverage = {
  total: number;
  backed_up: number;
  remaining: number;
  pending: number;
  needs_review: number;
  outside_queue: number;
  measured_at: string;
};

export default function PipelinesPage() {
  const { data, error, isPending, isFetching, refetch } = usePipelines();
  const { isAdmin } = useUser();
  const coverageQuery = useQuery({
    queryKey: ["pipeline-flickr-coverage"],
    queryFn: async ({ signal }): Promise<FlickrCoverage | null> => {
      const response = await fetch(`${BACKEND}/pipelines/flickr-coverage`, { signal });
      if (!response.ok) throw new Error("Flickr coverage could not be read.");
      return (await response.json()).coverage;
    },
    staleTime: 60000,
    refetchInterval: 300000,
    retry: false,
  });
  const coverage = coverageQuery.data;
  const workers = data?.pipelines ?? [];
  const reports = new Map(workers.map(worker => [worker.key, worker]));
  const backup = backupReport(workers);
  const other = workers.filter(worker => worker !== backup && !libraryStages.some(stage => stage.key === worker.key));

  return (
    <main className={`kx-page ${styles.page}`}>
      <Link href="/settings/backup" className="kx-category-back">← Backup &amp; Sync</Link>
      <header className={styles.header}>
        <div>
          <h1 className="kx-title">Pipelines</h1>
          <p>Track library indexing and Flickr backup.</p>
        </div>
        <button type="button" className={styles.refresh} aria-disabled={isFetching} onClick={() => {
          if (!isFetching) {
            void refetch();
            void coverageQuery.refetch();
          }
        }}>Refresh reports</button>
      </header>

      <Suspense><FileProgress /></Suspense>
      {error && <KxErrorBanner detail={data ? "Refresh failed. Showing the last reports received." : error.message} onRetry={() => void refetch()} />}
      {isPending && <KxSkeletonRows count={3} height={90} />}
      {data && (
        <>
          <div className={styles.layout}>
            <IndexerWorkflow reports={reports} allowPreviewReview={isAdmin} />
            <aside className={styles.sidebar}>
              <section className={styles.card} aria-labelledby="backup-status-title">
                <header className={styles.cardHeading}>
                  <h2 id="backup-status-title">Flickr backup</h2>
                  <p>Copies eligible originals independently of library indexing.</p>
                </header>
                <div className={styles.backup}>
                  {coverage ? (
                    <>
                      <dl className={styles.coverage}>
                        <div><dt>Total in scope</dt><dd>{coverage.total.toLocaleString()}</dd></div>
                        <div><dt>Backed up</dt><dd>{coverage.backed_up.toLocaleString()}</dd></div>
                        <div><dt>Remaining</dt><dd>{coverage.remaining.toLocaleString()}</dd></div>
                        {!!coverage.needs_review && (
                          <>
                            <div><dt>Missing a receipt</dt><dd>{coverage.pending.toLocaleString()}</dd></div>
                            <div><dt>Needs reconciliation</dt><dd>{coverage.needs_review.toLocaleString()}</dd></div>
                          </>
                        )}
                      </dl>
                      {!!coverage.outside_queue && <p>{coverage.outside_queue.toLocaleString()} outside the backup queue</p>}
                      <p>Catalog snapshot <ReportTime value={coverage.measured_at} /></p>
                    </>
                  ) : <p role="status">{coverageQuery.isError ? "Flickr totals are unavailable." :
                    coverageQuery.isPending ? "Loading Flickr totals…" : "No verified Flickr connection."}</p>}
                  {backup && (
                    <div className={styles.backupReport}>
                      <Status status={pipelineStatus(backup)} />
                      <p>
                        {backup.done.toLocaleString()} linked since startup
                        {!backup.stale && backup.in_flight != null && !!backup.workers && (
                          <> · {backup.in_flight} of {backup.workers} jobs in flight</>
                        )}
                      </p>
                      {!!backup.failed && <p>{backup.failed.toLocaleString()} attempts marked for retry</p>}
                      <ReportTime value={backup.measured_at} />
                    </div>
                  )}
                </div>
              </section>
              <nav className={styles.links} aria-label="Pipeline details">
                <Link href="/activity">Find a file in Library Activity <span aria-hidden="true">→</span></Link>
                {isAdmin && <Link href="/pipelines/failures">Categorization failures <span aria-hidden="true">→</span></Link>}
                <Link href="/settings/health">Service health <span aria-hidden="true">→</span></Link>
              </nav>
            </aside>
          </div>
          {other.length > 0 && (
            <details className={styles.other}>
              <summary>Other worker reports <span>{other.length}</span></summary>
              <div className={styles.reportList}>{other.map(worker => <WorkerReport key={worker.key} worker={worker} />)}</div>
            </details>
          )}
        </>
      )}
    </main>
  );
}
