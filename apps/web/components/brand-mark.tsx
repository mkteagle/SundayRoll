/** Theme-specific exports of the approved Sunday Roll artwork. */
export function BrandMark({ className, size = 48 }: { className?: string; size?: number }) {
  return (
    <>
      <img src="/brand/sunday-roll-icon.png" alt="" width={size} height={size}
        className={className} data-mark-theme="light" />
      <img src="/brand/sunday-roll-icon-dark.png" alt="" width={size} height={size}
        className={className} data-mark-theme="dark" />
    </>
  );
}

export function BrandWordmark({ className, alt = "Sunday Roll" }: { className?: string; alt?: string }) {
  return (
    <>
      <img src="/brand/sunday-roll-wordmark.png" alt={alt} className={className} data-mark-theme="light" />
      <img src="/brand/sunday-roll-wordmark-dark.png" alt={alt} className={className} data-mark-theme="dark" />
    </>
  );
}
