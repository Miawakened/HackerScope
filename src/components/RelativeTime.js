"use client";

import { useEffect, useState } from "react";
import { formatTimeAgo } from "../lib/formatTimeAgo";

export default function RelativeTime({ unixTime, fallback }) {
  const hasUnixTime = Number.isSafeInteger(unixTime) && unixTime > 0;
  const [relativeTime, setRelativeTime] = useState(fallback || "");

  useEffect(() => {
    if (!hasUnixTime) return;

    const timeoutId = setTimeout(() => {
      setRelativeTime(formatTimeAgo(unixTime, Math.floor(Date.now() / 1000)));
    }, 0);

    return () => clearTimeout(timeoutId);
  }, [hasUnixTime, unixTime]);

  return (
    <time
      dateTime={hasUnixTime ? new Date(unixTime * 1000).toISOString() : undefined}
    >
      {relativeTime || (hasUnixTime ? "…" : "time unknown")}
    </time>
  );
}
