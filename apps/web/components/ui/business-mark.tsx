"use client";

import { useState } from "react";

/** A business's mark until it uploads a logo: its first letter. */
export function BusinessMark({
  name,
  logoUrl = null,
  size = 28,
}: {
  name: string;
  /** The business's logo, served by the API; null shows its initial. */
  logoUrl?: string | null;
  size?: number;
}) {
  // A logo that fails to load (its file gone) shows the initial, never a broken image.
  const [failed, setFailed] = useState<string | null>(null);
  if (logoUrl && failed !== logoUrl) {
    return (
      // biome-ignore lint/performance/noImgElement: the business's uploaded logo, served by the API
      <img
        className="mark biz-logo"
        src={logoUrl}
        alt=""
        width={size}
        height={size}
        onError={() => setFailed(logoUrl)}
      />
    );
  }
  return (
    <svg
      className="mark biz-mark"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="7" />
      <text x="16" y="22" textAnchor="middle" fontSize="17" fontWeight="600">
        {name.trim().charAt(0).toUpperCase()}
      </text>
    </svg>
  );
}
