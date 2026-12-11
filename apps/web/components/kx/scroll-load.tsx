"use client";

import { useEffect, useRef } from "react";

export function ScrollLoad({ onReach, scrollWithin = ".kx-content" }: { onReach: () => void; scrollWithin?: string }) {
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const target = sentinel.current;
    if (!target) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect();
        onReach();
      }
    }, { root: target.closest(scrollWithin), rootMargin: "0px 0px 240px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [onReach, scrollWithin]);

  return <div ref={sentinel} aria-hidden="true" />;
}
