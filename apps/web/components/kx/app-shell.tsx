"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useUser } from "@/lib/use-user";
import type { User } from "@/types";
import { KxSearchProvider } from "./search-state";
import { KxSidebar } from "./sidebar";
import { KxTopbar } from "./topbar";
import { KxUiProvider, useKxUi } from "./ui-state";
import { KxUploadDialog } from "./upload-dialog";
import { LiveLibraryUpdates } from "./live-library-updates";

const API = "/api";

/** The library screen — the only one with tile zoom and multi-select. */
const LIBRARY_PATH = "/gallery";

/**
 * Routes that render without the shell: the auth screens have their own
 * full-page layouts, and the demo tour ships its own topbar.
 */
function isBareRoute(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/privacy" ||
    pathname === "/terms" ||
    pathname.startsWith("/join") ||
    pathname.startsWith("/reset") ||
    pathname.startsWith("/demo")
  );
}

/** The grid, the chrome, and the upload dialog. */
function ShellFrame({ user, children }: { user: User | null; children: React.ReactNode }) {
  const { tile, loose, railCollapsed, searchOpen, setSearchOpen, uploadOpen, setUploadOpen, exitSelect } = useKxUi();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerTrigger = useRef<HTMLButtonElement>(null);
  const drawerClose = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    if (!drawerOpen) return;
    const trigger = drawerTrigger.current;
    drawerClose.current?.focus({ preventScroll: true });
    return () => trigger?.focus({ preventScroll: true });
  }, [drawerOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (drawerOpen) {
        if (e.key === "Escape" && !e.defaultPrevented) setDrawerOpen(false);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const field = pathname === "/search" && document.querySelector<HTMLInputElement>("#kx-library-search");
        if (searchOpen) document.querySelector<HTMLInputElement>(".kx-search-popover input")?.focus();
        else if (field) field.focus();
        else setSearchOpen(true);
        return;
      }
      if (e.key === "Escape") exitSelect();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerOpen, pathname, searchOpen, setSearchOpen, exitSelect]);

  useEffect(() => {
    setDrawerOpen(false);
    setSearchOpen(false);
    exitSelect();
  }, [pathname, setSearchOpen, exitSelect]);

  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 640px)");
    const closeDrawer = () => { if (!mobile.matches) setDrawerOpen(false); };
    mobile.addEventListener("change", closeDrawer);
    return () => mobile.removeEventListener("change", closeDrawer);
  }, []);

  return (
    <div
      className={`kx kx-shell${railCollapsed ? " is-compact" : ""}`}
      style={{ ["--tile" as string]: `${tile}px`, ["--gap" as string]: loose ? "12px" : "8px" }}
    >
      <LiveLibraryUpdates enabled={!!user?.loggedIn} />
      <KxSidebar user={user} open={drawerOpen} closeButtonRef={drawerClose} onClose={() => setDrawerOpen(false)} />
      {drawerOpen && (
        <button type="button" className="kx-drawer-scrim" aria-hidden="true" tabIndex={-1} onClick={() => setDrawerOpen(false)} />
      )}
      <div className="kx-content" inert={drawerOpen}>
        <KxTopbar user={user} drawerOpen={drawerOpen} drawerTrigger={drawerTrigger} onOpenDrawer={() => setDrawerOpen(true)} />
        {children}
      </div>
      {uploadOpen && <KxUploadDialog onClose={() => setUploadOpen(false)} />}
    </div>
  );
}

export function KxAppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user } = useUser();

  if (isBareRoute(pathname)) return <>{children}</>;

  return (
    <KxUiProvider isLibrary={pathname === LIBRARY_PATH || pathname.startsWith(`${LIBRARY_PATH}/`) || pathname === "/timeline"}>
      <KxSearchProvider>
        <ShellFrame user={user?.loggedIn ? user : null}>{children}</ShellFrame>
      </KxSearchProvider>
    </KxUiProvider>
  );
}
