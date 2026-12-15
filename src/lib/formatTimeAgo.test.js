import { formatTimeAgo } from "./formatTimeAgo";

describe("formatTimeAgo", () => {
  const now = 1_800_000_000;

  it("formats recent, hour, day, month and year ranges", () => {
    expect(formatTimeAgo(now - 20, now)).toBe("just now");
    expect(formatTimeAgo(now - 90, now)).toBe("1m ago");
    expect(formatTimeAgo(now - 3_600, now)).toBe("1h ago");
    expect(formatTimeAgo(now - 86_400, now)).toBe("1 day ago");
    expect(formatTimeAgo(now - 31 * 86_400, now)).toBe("1 month ago");
    expect(formatTimeAgo(now - 365 * 86_400, now)).toBe("1 year ago");
  });

  it("handles timestamps that are newer than the current time and missing times", () => {
    expect(formatTimeAgo(now + 60, now)).toBe("just now");
    expect(formatTimeAgo(undefined, now)).toBe("time unknown");
  });
});
