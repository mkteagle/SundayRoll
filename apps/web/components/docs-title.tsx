"use client";

import { useEffect } from "react";

// Vinext streams article metadata into the body on client navigation.
// Keep the tab title in sync even when a previous head title remains.
export function DocsTabTitle({ title }: { title: string }) {
  useEffect(() => {
    document.title = title + " | SundayRoll";
  }, [title]);
  return null;
}
