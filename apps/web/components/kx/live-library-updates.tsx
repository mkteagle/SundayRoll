"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BACKEND } from "@/lib/constants";

type Worker = { counts_authoritative?: boolean };
type EventPayload = { snapshot: Record<string, Worker | null>; counts_changed: boolean; previews_changed: boolean };

export function LiveLibraryUpdates({ enabled }: { enabled: boolean }) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let source: EventSource | null = null;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    let countsDirty = false;
    let progressDirty = false;
    const flush = () => {
      refresh = undefined;
      if (countsDirty) void queryClient.invalidateQueries({ queryKey: ["library-counts"] });
      if (progressDirty) void queryClient.invalidateQueries({ queryKey: ["pipelines"] });
      countsDirty = false; progressDirty = false;
    };
    const connect = () => {
      source?.close(); source = null;
      if (document.visibilityState === "hidden") return;
      source = new EventSource(`${BACKEND}/library/events`);
      source.addEventListener("progress", event => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as EventPayload;
          queryClient.setQueryData(["library-discovery"], data.snapshot);
          // Keep each pipeline row from a single API snapshot, including its
          // catalog scope, completion state and count of terminal failures.
          countsDirty ||= data.counts_changed;
          progressDirty ||= data.counts_changed || data.previews_changed;
          if ((countsDirty || progressDirty) && !refresh) refresh = setTimeout(flush, 500);
        } catch { /* A truncated event can be recovered by the next snapshot. */ }
      });
    };
    connect();
    document.addEventListener("visibilitychange", connect);
    const fallback = setInterval(() => {
      if (document.visibilityState !== "hidden" && source?.readyState !== EventSource.OPEN) {
        void queryClient.invalidateQueries({ queryKey: ["library-counts"] });
        void queryClient.invalidateQueries({ queryKey: ["pipelines"] });
      }
    }, 30_000);
    return () => { source?.close(); clearInterval(fallback); if (refresh) clearTimeout(refresh); document.removeEventListener("visibilitychange", connect); };
  }, [enabled, queryClient]);
  return null;
}
