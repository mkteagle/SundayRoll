import type { Pipeline } from "@/components/kx/use-library";

export const libraryStages = [
  { key: "discovery", title: "Find originals", description: "Register photos and videos from the NAS.", unit: "registered" },
  { key: "previews", title: "Prepare previews", description: "Create previews and read capture dates for each file.", unit: "ready" },
  { key: "r2", title: "Publish thumbnails", description: "Make prepared thumbnails available to the website.", unit: "published" },
] as const;

export type LibraryStage = typeof libraryStages[number];
export type PipelineStatus = { label: string; tone: "ok" | "active" | "warning" | "quiet" };

const waitingLabels: Record<string, string> = {
  backing_up: "Backing up to Flickr",
  checking_completion: "Checking remaining work",
  counting_thumbnails: "Counting thumbnails",
  preparing_nas_catalog: "Preparing the NAS catalog",
  queued: "Queued",
  reading_flickr: "Reading Flickr inventory",
  reconciling: "Checking thumbnail inventory",
  restoring_flickr_albums: "Restoring Flickr albums",
  retrying: "Waiting to retry",
  waiting_for_capacity: "Waiting for NAS capacity",
  waiting_for_discovery: "Waiting for discovery",
  waiting_for_flickr_batch: "Between Flickr batches",
  waiting_for_flickr_downloads: "Waiting for Flickr downloads",
  waiting_for_flickr_match: "Waiting for Flickr matching",
  waiting_for_nas: "Waiting for NAS capacity",
  waiting_for_previews: "Waiting for previews",
};

export function pipelineStatus(pipeline?: Pipeline): PipelineStatus {
  if (!pipeline) return { label: "No report", tone: "quiet" };
  const { phase, stage, stale, running, complete } = pipeline;
  if (stale) return { label: "Report overdue", tone: "warning" };
  if (phase === "complete_with_errors") return { label: "Completed with errors", tone: "warning" };
  if (phase === "needs_review" || phase === "reconciliation_needed") return { label: "Needs review", tone: "warning" };
  if (phase === "failed" || stage === "failed") return { label: "Worker failed", tone: "warning" };
  if (phase === "stopped") return { label: "Stopped", tone: "warning" };
  if (pipeline.key === "r2" && phase === "caught_up" && (pipeline.remaining ?? 0) > 0) {
    return { label: "Inventory needs review", tone: "warning" };
  }
  if (complete || phase === "caught_up") return { label: "Caught up", tone: "ok" };
  const label = phase ? waitingLabels[phase] : undefined;
  if (label) return { label, tone: running ? "active" : "quiet" };
  if (running) return { label: "Working", tone: "active" };
  return { label: "Waiting", tone: "quiet" };
}

export function libraryOverview(reports: ReadonlyMap<string, Pipeline>): PipelineStatus & { detail: string } {
  const stages = libraryStages.map(stage => ({ stage, report: reports.get(stage.key) }));
  const warning = stages.filter(({ report }) => pipelineStatus(report).tone === "warning");
  if (warning.length) {
    return {
      label: "Needs attention",
      tone: "warning",
      detail: warning.map(({ stage, report }) => `${stage.title} · ${pipelineStatus(report).label.toLowerCase()}`).join(" / "),
    };
  }
  const active = stages.filter(({ report }) => pipelineStatus(report).tone === "active");
  if (active.length) {
    return { label: "Indexing library", tone: "active", detail: active.map(({ stage }) => stage.title).join(" · ") };
  }
  if (stages.every(({ report }) => pipelineStatus(report).tone === "ok")) {
    return { label: "Library is caught up", tone: "ok", detail: "All three stages are current." };
  }
  return stages.some(({ report }) => report)
    ? { label: "Waiting on the indexer", tone: "quiet", detail: "See the stage reports below for details." }
    : { label: "Waiting for worker reports", tone: "quiet", detail: "No indexing reports are available yet." };
}

export function backupReport(pipelines: readonly Pipeline[]) {
  const rank = ["flickr_backup", "flickr_recent_backup", "flickr_scoped_backup"];
  const backups = rank.flatMap(key => pipelines.filter(worker => worker.key === key));
  return backups.find(worker => !worker.stale && worker.running)
    ?? backups.find(worker => !worker.stale)
    ?? backups[0];
}
