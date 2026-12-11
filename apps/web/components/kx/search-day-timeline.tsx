"use client";

import { Fragment, useId, useLayoutEffect, useRef } from "react";
import { captureDayStops, formatCaptureDay } from "@/lib/search-capture-date";

export function SearchDayTimeline({ days, month, activeDay, onJump }: {
  days: string[];
  month: string;
  activeDay: string | null;
  onJump: (day: string) => void;
}) {
  const rail = useRef<HTMLElement>(null);
  const picker = useRef<HTMLDialogElement>(null);
  const pickerTitle = useId();
  const stops = captureDayStops(days, activeDay);

  useLayoutEffect(() => {
    const container = rail.current;
    const layout = container?.closest(".kx-search-results-layout");
    const scroller = layout?.closest<HTMLElement>(".kx-content");
    if (!container || !layout || !scroller) return;
    let frame = 0;
    let lastHeight = -1;
    const fit = () => {
      frame = 0;
      if (!container.offsetWidth) return;
      const layoutTop = layout.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      const height = Math.max(0, Math.floor(scroller.clientHeight - Math.max(12, layoutTop) - 12));
      if (height === lastHeight) return;
      lastHeight = height;
      container.style.setProperty("--day-rail-height", `${height}px`);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(fit); };
    const resize = new ResizeObserver(schedule);
    resize.observe(scroller);
    resize.observe(layout);
    const page = container.closest("main");
    if (page) resize.observe(page);
    scroller.addEventListener("scroll", schedule, { passive: true });
    fit();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      scroller.removeEventListener("scroll", schedule);
    };
  }, []);

  function showDayPicker() {
    picker.current?.showModal();
    picker.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus();
  }

  return (
    <div className="kx-search-day-navigation">
      <nav ref={rail} className="kx-scrubber kx-search-day-rail" aria-label={`Days in ${month}`}>
        <ol>
          {stops.map(({ day, gapBefore }) => (
            <Fragment key={day}>
              {gapBefore && <li>
                <button className="kx-year-gap" type="button" onClick={showDayPicker}
                  aria-label="Choose another day" aria-haspopup="dialog" title="Choose another day">
                  <span aria-hidden="true">…</span>
                </button>
              </li>}
              <li>
                <button type="button" aria-label={formatCaptureDay(day)}
                  aria-current={day === activeDay ? "true" : undefined} onClick={() => onJump(day)}>
                  <span className="kx-year-marker" aria-hidden="true" />
                  <span>{Number(day.slice(-2))}</span>
                </button>
              </li>
            </Fragment>
          ))}
        </ol>
      </nav>
      <label className="kx-search-day-picker">
        <span>Jump to day</span>
        <select className="kx-input" value={activeDay ?? ""} onChange={event => onJump(event.target.value)}>
          <option value="" disabled>Choose a day</option>
          {days.map(day => <option key={day} value={day}>{formatCaptureDay(day)}</option>)}
        </select>
      </label>
      <dialog ref={picker} className="kx-search-day-dialog" aria-labelledby={pickerTitle}>
        <div className="kx-search-day-dialog-heading">
          <h2 id={pickerTitle}>Jump to day</h2>
          <form method="dialog"><button type="submit" className="kx-chip">Close</button></form>
        </div>
        <p>{month}</p>
        <ol className="kx-search-day-options">
          {days.map(day => <li key={day}>
            <button type="button" className={`kx-chip${day === activeDay ? " is-active" : ""}`}
              aria-label={formatCaptureDay(day)} aria-current={day === activeDay ? "true" : undefined}
              onClick={() => {
                picker.current?.close();
                onJump(day);
              }}>
              {Number(day.slice(-2))}
            </button>
          </li>)}
        </ol>
      </dialog>
    </div>
  );
}
