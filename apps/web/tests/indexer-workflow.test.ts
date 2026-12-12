import assert from "node:assert/strict";
import test from "node:test";
import type { Pipeline } from "../components/kx/use-library";
import { backupReport, libraryOverview, libraryStages, pipelineStatus } from "../app/(main)/pipelines/workflow-model";

function worker(key: string, changes: Partial<Pipeline> = {}): Pipeline {
  return {
    key, label: key, detail: "", done: 0, total: null, percent: null, remaining: null,
    running: false, rate_per_minute: null, eta: "", measured_at: null, ...changes,
  };
}

test("shows the library stages in dependency order", () => {
  assert.deepEqual(libraryStages.map(stage => stage.key), ["discovery", "previews", "r2"]);
});

test("surfaces the live preview failure even when the phase still says previews", () => {
  const previews = worker("previews", { phase: "previews", stage: "failed" });
  assert.deepEqual(pipelineStatus(previews), { label: "Worker failed", tone: "warning" });
  assert.deepEqual(libraryOverview(new Map([["previews", previews]])), {
    label: "Needs attention", tone: "warning", detail: "Prepare previews · worker failed",
  });
});

test("requires current reports from all library workers before showing caught up", () => {
  const workers = libraryStages.map(({ key }) => [key, worker(key, { complete: true })] as const);
  assert.equal(libraryOverview(new Map(workers)).label, "Library is caught up");
  assert.equal(libraryOverview(new Map(workers.slice(0, 2))).label, "Waiting on the indexer");
  assert.equal(pipelineStatus(worker("discovery", { complete: true, stale: true })).label, "Report overdue");
});

test("keeps backup status independent and prefers a current active transfer", () => {
  const stopped = worker("flickr_backup", { stale: true });
  const recent = worker("flickr_recent_backup", { running: true, done: 7 });
  const reconciling = worker("flickr_match", { running: true });
  assert.equal(backupReport([stopped, recent, reconciling]), recent);
  assert.equal(backupReport([reconciling]), undefined);
  assert.equal(libraryOverview(new Map([["flickr_backup", stopped]])).label, "Waiting for worker reports");
});

test("distinguishes a capacity pause from a failure", () => {
  assert.deepEqual(pipelineStatus(worker("r2", { phase: "waiting_for_capacity" })), {
    label: "Waiting for NAS capacity", tone: "quiet",
  });
  assert.equal(pipelineStatus(worker("r2", { phase: "reconciling" })).label, "Checking thumbnail inventory");
  assert.deepEqual(pipelineStatus(worker("r2", { phase: "caught_up", remaining: 2 })), {
    label: "Inventory needs review", tone: "warning",
  });
});
