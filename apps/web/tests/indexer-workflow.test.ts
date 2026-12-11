import assert from "node:assert/strict";
import test from "node:test";
import type { Pipeline } from "../components/kx/use-library";
import { stageSummary, stageWorkers, workflowEdges } from "../app/(main)/pipelines/workflow-model";

function worker(key: string, changes: Partial<Pipeline> = {}): Pipeline {
  return {
    key, label: key, detail: "", done: 0, total: null, percent: null, remaining: null,
    running: true, rate_per_minute: null, eta: "", measured_at: null, ...changes,
  };
}

test("shows reported counts and keeps Flickr's count scoped to this run", () => {
  assert.equal(stageSummary("nas", worker("discovery", { done: 2576048 }), "ready"), "2,576,048 registered");
  assert.equal(stageSummary("r2", worker("r2", { complete: true }), "ready"), "Caught up");
  assert.equal(stageSummary("outcome", worker("flickr_backup", { done: 1889 }), "ready"), "1,889 linked this run");
  assert.equal(stageSummary("flickr", worker("flickr_backup", { rate_per_minute: 9 }), "ready"), "About 9 links/min recently");
});

test("distinguishes waiting, missing, and stale Flickr reports", () => {
  assert.equal(stageSummary("flickr", worker("flickr_backup", { running: false, phase: "retrying" }), "ready"), "Waiting to retry");
  assert.equal(stageSummary("outcome", worker("flickr_backup", { stale: true }), "ready"), "Last report is out of date");
  assert.equal(stageSummary("outcome", undefined, "ready"), "No worker report");
  assert.equal(stageSummary("outcome", undefined, "unavailable"), "Status unavailable");
});

test("uses the fresh backup worker and never counts the legacy matcher as uploads", () => {
  const recent = worker("flickr_recent_backup", { done: 7 });
  assert.equal(stageWorkers([worker("flickr_match"), worker("flickr_backup", { stale: true }), recent]).outcome, recent);
  assert.equal(stageWorkers([worker("flickr_match")]).outcome, undefined);
});

test("shows individual photo events on both branches", () => {
  assert.deepEqual(workflowEdges, {
    discovery: "Photo registered", preview: "Preview ready",
    nas: "Photo registered", flickr: "Flickr responds",
  });
});
