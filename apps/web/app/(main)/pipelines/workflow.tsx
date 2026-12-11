"use client";

import { useEffect, useRef, useState } from "react";
import { NavIcon } from "@/components/kx/icons";
import type { Pipeline } from "@/components/kx/use-library";
import { stageDetails, stageLabels, stageSummary, stageWorkers, workflowEdges, type LoadState, type Stage } from "./workflow-model";
import styles from "./workflow.module.css";

const stageIcons: Record<Stage, string> = {
  nas: "M4 6h16v12H4z M4 13h16 M7 16h2",
  preview: "M3 4h18v16H3z M3 17l5-5 4 4 3-3 6 6 M15 8h.01",
  r2: "M6 18a4 4 0 0 1-.6-8A6.5 6.5 0 0 1 18 9a4.5 4.5 0 0 1 1 9 M12 21V12m-3 3 3-3 3 3",
  flickr: "M4 15v4h16v-4 M12 16V4m-4 4 4-4 4 4",
  outcome: "M4 6h10 M4 12h6 M4 18h8 M14 12l2 2 4-5",
};

type Edge = { label: string; gate: boolean };

function Arrow({ edge, from = false }: { edge: Edge; from?: boolean }) {
  return (
    <div className={styles.arrow} data-gate={edge.gate} data-from={from}>
      <span>{edge.label}</span><i aria-hidden="true" />
    </div>
  );
}

function Report({ worker, stage }: { worker: Pipeline; stage: Stage }) {
  const showProgress = worker.percent != null && worker.total != null && worker.total > 0;
  return (
    <div className={styles.report}>
      <div>{worker.detail}</div>
      {stage === "outcome" && !!worker.failed && <div>{worker.failed.toLocaleString("en-US")} retry outcomes in this run</div>}
      {showProgress && (
        <div className={styles.progress}>
          <progress aria-label={worker.label} value={worker.percent!} max={100} />
          <span>{worker.percent}%{worker.eta && worker.running ? ` · ${worker.eta} left` : ""}</span>
        </div>
      )}
      {worker.measured_at && !Number.isNaN(Date.parse(worker.measured_at)) && (
        <div className={styles.reportTime}>Reported <time dateTime={worker.measured_at}>{new Date(worker.measured_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZoneName: "short" })}</time></div>
      )}
    </div>
  );
}

export function IndexerWorkflow({ pipelines, load }: { pipelines: readonly Pipeline[]; load: LoadState }) {
  const [selected, setSelected] = useState<Stage>("preview");
  const chartRef = useRef<HTMLDivElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const workers = stageWorkers(pipelines);
  const detail = stageDetails[selected];
  const report = workers[selected];

  useEffect(() => {
    const chart = chartRef.current;
    const path = pathRef.current;
    const source = chart?.querySelector('[data-stage="nas"]');
    const [topArrow, bottomArrow] = chart?.querySelectorAll('[data-from="true"] i') ?? [];
    if (!chart || !path || !source || !topArrow || !bottomArrow) return;

    const draw = () => {
      const origin = chart.getBoundingClientRect();
      const node = source.getBoundingClientRect();
      const top = topArrow.getBoundingClientRect();
      const bottom = bottomArrow.getBoundingClientRect();
      if (!top.width || !bottom.width) {
        path.removeAttribute("d");
        return;
      }
      const branch = top.left - origin.left;
      const sourceY = node.top - origin.top + node.height / 2;
      const topY = top.top - origin.top + top.height / 2;
      const bottomY = bottom.top - origin.top + bottom.height / 2;
      const forkY = Math.min(bottomY, Math.max(topY, sourceY));
      path.setAttribute("d", `M ${node.right - origin.left} ${sourceY} H ${branch} V ${forkY} M ${branch} ${topY} V ${bottomY}`);
    };
    draw();
    const observer = new ResizeObserver(draw);
    [chart, source, topArrow, bottomArrow].forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);

  function stageButton(stage: Stage) {
    return (
      <button
        type="button"
        data-stage={stage}
        className={styles.stage}
        aria-pressed={stage === selected}
        aria-controls="indexer-stage-detail"
        onClick={() => setSelected(stage)}
      >
        <span className={styles.stageLabel}><NavIcon d={stageIcons[stage]} size={16} />{stageLabels[stage]}</span>
        <span className={styles.stageSummary}>
          {stageSummary(stage, workers[stage], load)}
        </span>
      </button>
    );
  }

  return (
    <section className={styles.workflow} aria-label="Indexer workflow">
      <header className={styles.header}>
        <div>
          <h2>Photo workflow</h2>
          <p>Live worker status and where each step can wait.</p>
        </div>
      </header>
      <div className={styles.chart} ref={chartRef}>
        <svg className={styles.fork} aria-hidden="true"><path ref={pathRef} fill="none" stroke="currentColor" /></svg>
        {stageButton("nas")}
        <div className={styles.lane}>
          <h3>Library and thumbnails</h3>
          <div className={styles.track}>
            <Arrow edge={workflowEdges.discovery} from />
            {stageButton("preview")}
            <Arrow edge={workflowEdges.preview} />
            {stageButton("r2")}
          </div>
        </div>
        <div className={styles.lane}>
          <h3>Optional Flickr copy</h3>
          <div className={styles.track}>
            <Arrow edge={workflowEdges.nas} from />
            {stageButton("flickr")}
            <Arrow edge={workflowEdges.flickr} />
            {stageButton("outcome")}
          </div>
        </div>
      </div>
      <p className={styles.legend}>Amber arrows mark waits for the whole library.</p>
      <div className={styles.detail} id="indexer-stage-detail">
        <div aria-live="polite">
          <div className={styles.detailTitle}><h3>{detail.title}</h3><span>{detail.label}</span></div>
          <p>{detail.description}</p>
        </div>
        {report && <Report worker={report} stage={selected} />}
      </div>
    </section>
  );
}
