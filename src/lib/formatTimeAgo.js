export function formatTimeAgo(unixTime, nowUnixTime) {
  if (!unixTime) {
    return "time unknown";
  }

  const secondsAgo = Math.max(0, nowUnixTime - unixTime);

  if (secondsAgo < 60) return "just now";

  const minutesAgo = Math.floor(secondsAgo / 60);
  if (minutesAgo < 60) return `${minutesAgo}m ago`;

  const hoursAgo = Math.floor(minutesAgo / 60);
  if (hoursAgo < 24) return `${hoursAgo}h ago`;

  const daysAgo = Math.floor(hoursAgo / 24);
  if (daysAgo < 30) {
    return `${daysAgo} ${daysAgo === 1 ? "day" : "days"} ago`;
  }

  if (daysAgo < 365) {
    const monthsAgo = Math.max(1, Math.floor(daysAgo / 30.4375));
    return `${monthsAgo} ${monthsAgo === 1 ? "month" : "months"} ago`;
  }

  const yearsAgo = Math.floor(daysAgo / 365);
  return `${yearsAgo} ${yearsAgo === 1 ? "year" : "years"} ago`;
}
