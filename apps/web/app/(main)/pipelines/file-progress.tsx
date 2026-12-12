"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { KxErrorBanner } from "@/components/kx/states";
import { BACKEND } from "@/lib/constants";
import { ReportTime, Status } from "./workflow";
import type { PipelineStatus } from "./workflow-model";
import styles from "./workflow.module.css";

type Step = { state: string; completed_at?: string | null; retry_at?: string | null };
type FileReport = { filename: string; registered_at: string; preview: Step; thumbnail: Step; flickr: Step };

const states: Record<string, PipelineStatus> = {
  complete: { label: "Complete", tone: "ok" },
  backed_up: { label: "Flickr copy recorded", tone: "ok" },
  failed: { label: "Failed", tone: "warning" },
  review: { label: "Needs reconciliation", tone: "warning" },
  queued: { label: "Queued", tone: "quiet" },
  pending: { label: "Flickr copy not recorded", tone: "quiet" },
  waiting: { label: "Waiting", tone: "quiet" },
  retry: { label: "Waiting to retry", tone: "quiet" },
  untracked: { label: "No tracking record", tone: "quiet" },
  disconnected: { label: "Flickr connection unverified", tone: "quiet" },
  excluded: { label: "Excluded from backup", tone: "quiet" },
  unsupported: { label: "Outside direct-upload limits", tone: "quiet" },
};

function FileStep({ label, step }: { label: string; step: Step }) {
  return (
    <li>
      <strong>{label}</strong>
      <Status status={states[step.state] ?? states.untracked} />
      {step.completed_at && <ReportTime value={step.completed_at} />}
      {step.retry_at && <span>Retry after <ReportTime value={step.retry_at} /></span>}
    </li>
  );
}

export function FileProgress() {
  const id = useSearchParams().get("file");
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ["pipeline-file", id],
    enabled: !!id,
    queryFn: async ({ signal }): Promise<FileReport> => {
      const response = await fetch(`${BACKEND}/pipelines/files/${encodeURIComponent(id!)}`, { signal });
      if (response.status === 404) throw new Error("No NAS original was found for this item.");
      if (response.status === 403) throw new Error("File processing details are available to household admins.");
      if (!response.ok) throw new Error("The file's processing report could not be read.");
      return response.json();
    },
    refetchInterval: 15000,
    retry: false,
  });
  if (!id) return null;
  return (
    <section aria-labelledby="file-progress-heading" className={`${styles.card} ${styles.fileProgress}`}>
      <header className={styles.cardHeading}>
        <h2 id="file-progress-heading">{data?.filename ?? "File progress"}</h2>
        <Link href="/activity">Back to library activity</Link>
      </header>
      {error && <KxErrorBanner detail={error.message} onRetry={() => void refetch()} />}
      {isPending && <p role="status">Loading the file’s processing steps…</p>}
      {data && (
        <ol className={styles.fileSteps}>
          <FileStep label="Registered on NAS" step={{ state: "complete", completed_at: data.registered_at }} />
          <FileStep label="Preview" step={data.preview} />
          <FileStep label="Published thumbnail" step={data.thumbnail} />
          <FileStep label="Flickr backup" step={data.flickr} />
        </ol>
      )}
    </section>
  );
}
