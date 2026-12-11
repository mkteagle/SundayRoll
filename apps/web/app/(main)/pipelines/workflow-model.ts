import type { Pipeline } from "@/components/kx/use-library";

export type Stage = "nas" | "preview" | "r2" | "flickr" | "outcome";
export type LoadState = "loading" | "unavailable" | "ready";

export const stageLabels: Record<Stage, string> = {
  nas: "Register on NAS",
  preview: "Prepare photo",
  r2: "Publish thumbnail",
  flickr: "Send to Flickr",
  outcome: "Record outcome",
};

type StageDetail = { title: string; label: string; description: string };

export const stageDetails: Record<Stage, StageDetail> = {
    nas: {
      title: "Discovery walks the folders",
      label: "Disk and folders",
      description: "Each registered photo or video can start preview and Flickr work while discovery continues.",
    },
    preview: {
      title: "Each photo gets its own preview",
      label: "Per photo",
      description: "The worker reads each original, saves its preview and capture metadata, and queues its thumbnail for R2.",
    },
    r2: {
      title: "R2 receives previews as they are ready",
      label: "Per photo",
      description: "Each preview can publish as soon as it is ready. Failed uploads retry separately.",
    },
    flickr: {
      title: "The Flickr worker sends one file at a time",
      label: "Throughput limit",
      description: "This branch starts when a photo is registered. Transfers, format conversion, video processing, and retry lookups can add time. The worker also pauses between attempts.",
    },
    outcome: {
      title: "Flickr counts cover the worker's run",
      label: "No backup total",
      description: "The worker reports linked files and retry outcomes. Failed photos retry when their next attempt is due. This worker does not report a total for the full backup.",
    },
};

const fmt = new Intl.NumberFormat("en-US");

export function stageWorkers(pipelines: readonly Pipeline[]) {
  const keyed = new Map(pipelines.map((pipeline) => [pipeline.key, pipeline]));
  const flickr = ["flickr_backup", "flickr_recent_backup", "flickr_scoped_backup"].map((key) => keyed.get(key));
  const backup = flickr.find((worker) => worker && !worker.stale) ?? flickr.find(Boolean);
  return { nas: keyed.get("discovery"), preview: keyed.get("previews"), r2: keyed.get("r2"), flickr: backup, outcome: backup };
}

export function stageSummary(stage: Stage, worker: Pipeline | undefined, load: LoadState): string {
  if (!worker) {
    if (load === "loading") return "Loading status…";
    return load === "unavailable" ? "Status unavailable" : "No worker report";
  }
  if (worker.stale) return "Last report is out of date";
  if (stage === "nas") return `${fmt.format(worker.done)} registered`;
  if (stage === "preview") return `${fmt.format(worker.done)} previews ready`;
  if (stage === "r2") return (worker.complete || worker.phase === "caught_up") ? "Caught up" : `${fmt.format(worker.done)} uploaded`;
  if (stage === "outcome") return `${fmt.format(worker.done)} linked this run`;
  if (worker.running && worker.rate_per_minute && worker.rate_per_minute > 0) {
    return `About ${worker.rate_per_minute.toLocaleString("en-US", { maximumSignificantDigits: 2 })} links/min recently`;
  }
  if (worker.running) return "Working now";
  if (worker.phase === "retrying") return "Waiting to retry";
  if (worker.phase === "needs_review") return "Review needed";
  if (worker.phase === "caught_up" || worker.complete) return "Caught up";
  return "Waiting";
}

export const workflowEdges = {
  discovery: "Photo registered",
  preview: "Preview ready",
  nas: "Photo registered",
  flickr: "Flickr responds",
};
