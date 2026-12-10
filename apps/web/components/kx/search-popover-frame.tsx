"use client";

import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { NavIcon, SearchIcon } from "./icons";

export function SearchPopoverFrame({
  open,
  onOpenChange,
  className,
  triggerClassName,
  triggerLabel,
  trigger,
  opensOverTrigger = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  className: string;
  triggerClassName: string;
  triggerLabel: string;
  trigger: ReactNode;
  opensOverTrigger?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const anchorRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (open) panelRef.current?.querySelector("input")?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !anchorRef.current?.contains(event.target)) onOpenChange(false);
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [open, onOpenChange]);

  return (
    <div
      className={`kx-search-anchor ${className}`}
      ref={anchorRef}
      onBlur={(event) => {
        if (open && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
          onOpenChange(false);
        }
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          triggerRef.current?.focus({ preventScroll: true });
          onOpenChange(false);
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        tabIndex={open && opensOverTrigger ? -1 : undefined}
        aria-label={triggerLabel}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-keyshortcuts="Meta+K Control+K"
        onClick={() => onOpenChange(!open)}
      >
        {trigger}
      </button>
      {open && <div id={id} ref={panelRef} className="kx-search-popover" role="search" aria-label="Quick search">
        {children}
      </div>}
    </div>
  );
}

export function SearchSuggestions({
  suggestions,
  recent = [],
  onSelect,
}: {
  suggestions: readonly string[];
  recent?: readonly string[];
  onSelect: (query: string) => void;
}) {
  const groups = [
    { label: "Suggested searches", terms: suggestions, icon: <SearchIcon size={16} /> },
    { label: "Recent searches", terms: recent, icon: <NavIcon d="M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z M12 7v5l3 2" size={16} /> },
  ];

  return groups.filter(({ terms }) => terms.length > 0).map(({ label, terms, icon }) => (
    <div key={label} className="kx-search-suggestions" role="group" aria-label={label}>
      <p>{label}</p>
      {terms.map((term) => (
        <button key={term} type="button" onClick={() => onSelect(term)}>
          {icon}
          <span>{term}</span>
        </button>
      ))}
    </div>
  ));
}
