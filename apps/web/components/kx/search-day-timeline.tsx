"use client";

import { useEffect, useRef } from "react";
import { formatCaptureDay } from "@/lib/search-capture-date";

export function SearchDayTimeline({ days, month, activeDay, onJump }: {
  days: string[];
  month: string;
  activeDay: string | null;
  onJump: (day: string) => void;
}) {
  const rail = useRef<HTMLElement>(null);

  useEffect(() => {
    const container = rail.current;
    const scroller = container?.closest<HTMLElement>(".kx-content");
    if (!container || !scroller) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      if (!container.offsetWidth) return;
      const available = scroller.getBoundingClientRect().top + scroller.clientHeight - container.getBoundingClientRect().top - 12;
      container.style.setProperty("--day-rail-height", `${Math.max(24, Math.floor(available))}px`);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(fit); };
    const resize = new ResizeObserver(schedule);
    resize.observe(scroller);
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

  useEffect(() => {
    const container = rail.current;
    const activeButton = container?.querySelector('[aria-current="true"]');
    if (!container || !activeButton || !container.clientHeight) return;
    const bounds = container.getBoundingClientRect();
    const button = activeButton.getBoundingClientRect();
    if (button.top < bounds.top) container.scrollBy(0, button.top - bounds.top);
    if (button.bottom > bounds.bottom) container.scrollBy(0, button.bottom - bounds.bottom);
  }, [activeDay]);

  return (
    <div className="kx-search-day-navigation">
      <nav ref={rail} className="kx-scrubber kx-search-day-rail" aria-label={`Days in ${month}`}>
        <ol>
          {days.map(day => (
            <li key={day}>
              <button type="button" aria-label={formatCaptureDay(day)}
                aria-current={day === activeDay ? "true" : undefined} onClick={() => onJump(day)}>
                <span className="kx-year-marker" aria-hidden="true" />
                <span>{Number(day.slice(-2))}</span>
              </button>
            </li>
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
    </div>
  );
}
