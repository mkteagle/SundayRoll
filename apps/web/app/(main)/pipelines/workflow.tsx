import Link from "next/link";
import type { Pipeline } from "@/components/kx/use-library";
import { NavIcon } from "@/components/kx/icons";
import { libraryOverview, libraryStages, pipelineStatus, type LibraryStage, type PipelineStatus } from "./workflow-model";
import styles from "./workflow.module.css";

const number = new Intl.NumberFormat();
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const icons: Record<LibraryStage["key"], string> = {
  discovery: "M3 6h7l2 2h9v11H3z",
  previews: "M3 4h18v16H3z M3 17l5-5 4 4 3-3 6 6 M15 8h.01",
  r2: "M6 18a4 4 0 0 1-.6-8A6.5 6.5 0 0 1 18 9a4.5 4.5 0 0 1 1 9 M12 21V12m-3 3 3-3 3 3",
};

export function Status({ status }: { status: PipelineStatus }) {
  return <span className={styles.status} data-tone={status.tone}>{status.label}</span>;
}

export function ReportTime({ value }: { value?: string | null }) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return <time dateTime={value}>{timestamp.format(new Date(value))}</time>;
}

export function WorkerReport({ worker }: { worker: Pipeline }) {
  const metrics = [
    worker.failed ? `${number.format(worker.failed)} failed attempts` : "",
    worker.running && worker.rate_per_minute ? `${number.format(Math.round(worker.rate_per_minute))}/min` : "",
    worker.running && worker.eta ? `${worker.eta} left` : "",
  ].filter(Boolean);
  return (
    <div className={styles.report}>
      <div className={styles.reportHead}><strong>{worker.label}</strong><Status status={pipelineStatus(worker)} /></div>
      <p>{worker.detail}</p>
      <p>{number.format(worker.done)}{worker.total !== null && ` of ${number.format(worker.total)}`}{metrics.length > 0 && ` · ${metrics.join(" · ")}`}</p>
      <ReportTime value={worker.measured_at} />
    </div>
  );
}

function StageRow({ stage, worker, allowPreviewReview }: {
  stage: LibraryStage; worker?: Pipeline; allowPreviewReview: boolean;
}) {
  const { key, title, description, unit } = stage;
  const status = pipelineStatus(worker);
  const previewFailures = key === "previews" ? worker?.failed ?? 0 : 0;
  const checkingThumbnails = key === "r2" && (worker?.phase === "reconciling" || worker?.phase === "caught_up");
  const progress = worker?.percent;
  const showProgress = progress != null && worker?.total != null && worker.total > 0;
  return (
    <li className={styles.stage} data-tone={status.tone}>
      <div className={styles.stageIcon}><NavIcon d={icons[key]} size={20} /></div>
      <div className={styles.stageBody}>
        <div className={styles.stageHead}>
          <h3>{title}</h3>
          <Status status={status} />
        </div>
        <p className={styles.stageDescription}>{description}</p>
        {worker && (
          <>
            <div className={styles.stageMetrics}>
              <strong>{number.format(worker.done)} {unit}</strong>
              {worker.remaining != null && worker.remaining > 0 && (
                <span>{number.format(worker.remaining)} {checkingThumbnails ? "inventory entries to verify" : "queued"}</span>
              )}
              {previewFailures > 0 && (allowPreviewReview
                ? <Link href="/pipelines/preview-failures" className={styles.reviewLink}>
                    Review {number.format(previewFailures)} failures →
                  </Link>
                : <span className={styles.issue}>{number.format(previewFailures)} need review</span>)}
              {!!worker.excluded && <span>{number.format(worker.excluded)} excluded</span>}
              {worker.running && !!worker.rate_per_minute && <span>{number.format(Math.round(worker.rate_per_minute))}/min</span>}
            </div>
            {showProgress && (
              <div className={styles.stageProgress}>
                <progress value={progress} max={100} aria-label={`${title} · ${previewFailures ? "files checked" : "progress"}`} />
                <span>{progress}%{previewFailures > 0 ? " checked" : ""}</span>
              </div>
            )}
            <details className={styles.stageDetail}>
              <summary>Report details</summary>
              <p>{worker.detail}</p>
              {worker.total !== null && <p>{number.format(worker.total)} {key === "r2" ? "thumbnails available for upload" : "files in this stage"}</p>}
              <ReportTime value={worker.measured_at} />
            </details>
          </>
        )}
      </div>
    </li>
  );
}

export function IndexerWorkflow({ reports, allowPreviewReview }: {
  reports: ReadonlyMap<string, Pipeline>; allowPreviewReview: boolean;
}) {
  const overview = libraryOverview(reports);
  return (
    <section aria-labelledby="library-indexing-title" className={styles.card}>
      <header className={styles.cardHeading}>
        <h2 id="library-indexing-title">Library indexing</h2>
        <p>Each file can move ahead as soon as its previous step is ready.</p>
      </header>
      <div className={styles.overview} data-tone={overview.tone} aria-live="polite">
        <Status status={overview} />
        <span>{overview.detail}</span>
      </div>
      <ol className={styles.stages}>
        {libraryStages.map(stage => <StageRow key={stage.key} stage={stage} worker={reports.get(stage.key)}
          allowPreviewReview={allowPreviewReview} />)}
      </ol>
    </section>
  );
}
