"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent, Ref } from "react";
import type { User } from "@/types";
import { KxUserMenu, displayNameOf } from "./user-menu";
import { useStorageStatus } from "./use-library";
import { useSidebarPeople } from "./use-people";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { BrandMark, BrandWordmark } from "@/components/brand-mark";
import { CloseIcon, LIBRARY_ICON_PATHS, NavIcon, SidebarIcon } from "./icons";
import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, SIDEBAR_WIDTH_KEY } from "./sidebar-script";
import { useKxUi } from "./ui-state";

const LIBRARY_ROWS = [
  { href: "/gallery", label: "Library", icon: LIBRARY_ICON_PATHS.allPhotos },
  { href: "/categories", label: "Categories", icon: "M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z" },
  { href: "/search", label: "Search", icon: "M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" },
  { href: "/people", label: "People", icon: LIBRARY_ICON_PATHS.people },
  { href: "/albums", label: "Albums", icon: "M3 7h7l2 2h9v11H3z M3 7V4h7l2 3" },
  { href: "/settings", label: "Settings", icon: "M4 6h16M4 12h16M4 18h16 M9 4v4m6 2v4m-6 2v4" },
];

/** Where the rail tooltip should be drawn, in viewport coordinates. */
interface RailTip {
  label: string;
  top: number;
  left: number;
}

const CATEGORY_DESTINATIONS = [
  "/gallery/professional", "/animals", "/vehicles", "/locations", "/colors", "/objects", "/landmarks",
  "/favorites", "/videos", "/live-photos", "/together",
];
const LIBRARY_DESTINATIONS = ["/timeline", "/shares"];
const SETTINGS_DESTINATIONS = ["/storage", "/pipelines", "/duplicates", "/activity"];

function BrandLockup() {
  return (
    <Link href="/gallery" className="kx-brand" aria-label="Sunday Roll home" prefetch={false}>
      <span className="kx-brand-mark"><BrandMark size={36} className="kx-mark" /></span>
      <span className="kx-brand-word"><BrandWordmark className="kx-wordmark" alt="" /></span>
    </Link>
  );
}

function RailToggle() {
  const { railCollapsed, toggleRail } = useKxUi();
  const label = railCollapsed ? "Expand sidebar" : "Collapse sidebar";
  return (
    <button
      type="button"
      className="kx-railtoggle"
      onClick={toggleRail}
      aria-label={label}
      aria-expanded={!railCollapsed}
      aria-controls="kx-sidebar"
    >
      <span className="kx-railtoggle-brand" aria-hidden="true">
        <BrandMark size={36} className="kx-mark" />
      </span>
      <span className="kx-railtoggle-glyph" aria-hidden="true">
        <SidebarIcon direction={railCollapsed ? "right" : "left"} />
      </span>
    </button>
  );
}

function SidebarResizeHandle() {
  const [width, setWidth] = useState(SIDEBAR_DEFAULT_WIDTH);
  const [resizing, setResizing] = useState(false);
  const drag = useRef<{ pointerId: number; x: number; startWidth: number; width: number } | null>(null);

  useEffect(() => {
    const saved = parseInt(document.documentElement.style.getPropertyValue("--kindred-sidebar-width"), 10);
    if (saved >= SIDEBAR_MIN_WIDTH && saved <= SIDEBAR_MAX_WIDTH) setWidth(saved);
  }, []);

  const resize = (value: number) => {
    const next = Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, value));
    document.documentElement.style.setProperty("--kindred-sidebar-width", `${next}px`);
    setWidth(next);
    return next;
  };

  const remember = (value: number) => {
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(value));
    } catch {
      // The current width still works when storage is disabled.
    }
  };

  return (
    <div
      className="kx-sidebar-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-controls="kx-sidebar"
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      data-resizing={resizing ? "true" : undefined}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        const startWidth = Math.round(event.currentTarget.parentElement?.getBoundingClientRect().width ?? width);
        drag.current = { pointerId: event.pointerId, x: event.clientX, startWidth, width: startWidth };
        event.currentTarget.setPointerCapture(event.pointerId);
        setResizing(true);
      }}
      onPointerMove={event => {
        const active = drag.current;
        if (active?.pointerId !== event.pointerId) return;
        active.width = resize(active.startWidth + Math.round(event.clientX - active.x));
      }}
      onLostPointerCapture={event => {
        const active = drag.current;
        if (active?.pointerId !== event.pointerId) return;
        remember(active.width);
        drag.current = null;
        setResizing(false);
      }}
      onKeyDown={event => {
        const targets: Partial<Record<string, number>> = {
          ArrowLeft: width - 12,
          ArrowRight: width + 12,
          Home: SIDEBAR_MIN_WIDTH,
          End: SIDEBAR_MAX_WIDTH,
        };
        const target = targets[event.key];
        if (target === undefined || resizing) return;
        event.preventDefault();
        remember(resize(target));
      }}
    />
  );
}

function NavRow({
  href,
  label,
  icon,
  active,
  collapsed,
  onNavigate,
  onShowTip,
  onHideTip,
}: {
  href: string;
  label: string;
  icon: string;
  active: boolean;
  collapsed: boolean;
  onNavigate: () => void;
  onShowTip: (label: string, el: HTMLElement) => void;
  onHideTip: () => void;
}) {
  const ref = useRef<HTMLAnchorElement | null>(null);

  const reveal = useCallback(() => {
    if (collapsed && ref.current && window.matchMedia("(width > 640px)").matches) onShowTip(label, ref.current);
  }, [collapsed, label, onShowTip]);

  // Focus only counts when the browser would have drawn a ring for it, so a
  // mouse click on a row does not leave its tooltip hanging after the pointer
  // has gone.
  const revealOnFocus = useCallback(() => {
    if (ref.current?.matches(":focus-visible")) reveal();
  }, [reveal]);

  return (
    <Link
      ref={ref}
      href={href}
      // The rail is on every screen, so viewport prefetching pulls the whole
      // app down on every load -- twenty-odd routes, several requests each,
      // ahead of the data the page actually needs. Next still prefetches on
      // hover, which is the intent that matters.
      prefetch={false}
      className={`kx-navrow${active ? " is-active" : ""}`}
      aria-current={active ? "page" : undefined}
      aria-label={label}
      onPointerEnter={reveal}
      onPointerLeave={onHideTip}
      onFocus={revealOnFocus}
      onBlur={onHideTip}
      onClick={() => {
        onHideTip();
        onNavigate();
      }}
    >
      <NavIcon d={icon} />
      <span className="kx-navlabel">{label}</span>

    </Link>
  );
}

function PeopleShortcuts({ open, collapsed, enabled, onNavigate, onShowTip, onHideTip }: {
  open: boolean;
  collapsed: boolean;
  enabled: boolean;
  onNavigate: () => void;
  onShowTip: (label: string, el: HTMLElement) => void;
  onHideTip: () => void;
}) {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(width > 640px)");
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const visible = open || (wide && !collapsed);
  const { data } = useSidebarPeople(enabled && visible);
  if (!visible || !data?.albums.length) return null;

  const tipHandlers = (label: string) => ({
    "aria-label": label,
    onPointerEnter: (event: React.PointerEvent<HTMLAnchorElement>) => {
      if (event.pointerType !== "touch") onShowTip(label, event.currentTarget);
    },
    onPointerLeave: onHideTip,
    onFocus: (event: React.FocusEvent<HTMLAnchorElement>) => {
      if (event.currentTarget.matches(":focus-visible")) onShowTip(label, event.currentTarget);
    },
    onBlur: onHideTip,
    onClick: () => {
      onHideTip();
      onNavigate();
    },
  });

  return (
    <nav className="kx-sidebar-people" aria-label="People shortcuts">
      <span className="kx-sidebar-people-heading" aria-hidden="true">People</span>
      <div className="kx-sidebar-avatars">
        {data.albums.slice(0, 4).map(person => (
          <Link key={person.album_id} href={`/people?person=${encodeURIComponent(person.album_id)}`}
            prefetch={false} className="kx-sidebar-avatar" {...tipHandlers(person.display_name ?? "Person")}>
            <span aria-hidden="true">{person.display_name?.trim().slice(0, 1).toLocaleUpperCase() ?? "?"}</span>
            {person.cover_photo_id && <OptimizedPhoto photoId={person.cover_photo_id} video={person.cover_media_kind === "video"}
              thumbnailUrl={person.thumbnail_url} />}
          </Link>
        ))}
        <Link href="/people" prefetch={false} className="kx-sidebar-avatar" {...tipHandlers("Show all people")}>
          <span aria-hidden="true">…</span>
        </Link>
      </div>
    </nav>
  );
}

function keepFocusInDrawer(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab" || event.defaultPrevented) return;
  const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("a[href], button:not([disabled])"))
    .filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0);
  const first = stops[0];
  const last = stops.at(-1);
  if (event.shiftKey ? event.target !== first : event.target !== last) return;
  event.preventDefault();
  (event.shiftKey ? last : first)?.focus();
}

export function KxSidebar({ user, open, closeButtonRef, onClose }: {
  user: User | null;
  open: boolean;
  closeButtonRef: Ref<HTMLButtonElement>;
  onClose: () => void;
}) {
  const { data: storage } = useStorageStatus(false);
  const pathname = usePathname();
  const { railCollapsed } = useKxUi();
  const [tip, setTip] = useState<RailTip | null>(null);
  const insideCategory = CATEGORY_DESTINATIONS.some(path => pathname === path || pathname.startsWith(`${path}/`));
  const isActive = (href: string) => {
    if (href === "/categories" && insideCategory) return true;
    if (href === "/gallery") {
      if (insideCategory) return false;
      if (LIBRARY_DESTINATIONS.some(path => pathname === path || pathname.startsWith(`${path}/`))) return true;
    }
    return pathname === href || pathname.startsWith(`${href}/`) ||
      (href === "/settings" && SETTINGS_DESTINATIONS.includes(pathname));
  };

  const hideTip = useCallback(() => setTip(null), []);

  // Measured off the row itself rather than assumed from the 64px rail, so the
  // tooltip stays put if the rail's metrics ever change.
  const showTip = useCallback((label: string, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const left = Math.min(rect.right + 10, window.innerWidth - 96);
    setTip({ label, top: rect.top + rect.height / 2, left });
  }, []);

  // Expanding the rail (or opening the drawer) has to take the tooltip with it.
  useEffect(() => {
    setTip(null);
  }, [railCollapsed, open, pathname]);

  return (
    <div
      className={`kx-sidebar ${open ? "is-open" : ""}`}
      id="kx-sidebar"
      role={open ? "dialog" : "complementary"}
      aria-modal={open || undefined}
      aria-label={open ? "Navigation" : undefined}
      onKeyDown={event => {
        if (event.key === "Escape") hideTip();
        if (open) keepFocusInDrawer(event);
      }}
    >
      {!railCollapsed && <SidebarResizeHandle />}
      <div className="kx-brandbar">
        <BrandLockup />
        <RailToggle />
        <button type="button" className="kx-iconbutton kx-drawer-close" ref={closeButtonRef} aria-label="Close navigation" onClick={onClose}>
          <CloseIcon size={20} />
        </button>
      </div>

      <div className="kx-sidebar-scroll" onScroll={hideTip}>
        <nav className="kx-navgroup" aria-label="Library">
          {LIBRARY_ROWS.map((row) => (
            <NavRow
              key={row.href}
              href={row.href}
              label={row.label}
              icon={row.icon}
              active={isActive(row.href)}
              collapsed={railCollapsed}
              onNavigate={onClose}
              onShowTip={showTip}
              onHideTip={hideTip}
            />
          ))}
        </nav>
        <PeopleShortcuts open={open} collapsed={railCollapsed} enabled={Boolean(user)} onNavigate={onClose}
          onShowTip={showTip} onHideTip={hideTip} />
      </div>
      <div className="kx-sidebar-account">
        <div className="kx-account-row"><KxUserMenu user={user} placement="sidebar" />
          <div className="kx-account-copy"><strong>{storage?.household_name || "Household"}</strong>
            {user && <span>{displayNameOf(user)}</span>}
          </div>
        </div>
      </div>

      {/* Not a `title`: that waits half a second, cannot be styled, and never
          appears for keyboard focus. It is `position: fixed` so the rail's own
          overflow cannot clip it, and `aria-hidden` because the row it names
          already carries that name as its own `aria-label`. */}
      {tip && (
        <div className="kx-navtip" style={{ top: tip.top, left: tip.left, maxWidth: `min(240px, calc(100vw - ${tip.left + 8}px))` }} aria-hidden="true">
          {tip.label}
        </div>
      )}
    </div>
  );
}
