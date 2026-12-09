"use client";

import { useEffect, useRef } from "react";

export function ScrollLoad({ onReach }: { onReach: () => void }) {
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const target = sentinel.current;
    if (!target) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect();
        onReach();
      }
    }, { root: target.closest(".kx-content"), rootMargin: "0px 0px 240px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [onReach]);

  return <div ref={sentinel} aria-hidden="true" />;
}
