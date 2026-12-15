import { getSafeExternalUrl } from "./externalUrl";

describe("getSafeExternalUrl", () => {
  it.each([
    ["http://example.com/story", "http://example.com/story"],
    ["https://example.com/story", "https://example.com/story"],
  ])("accepts absolute HTTP(S) URL %s", (input, expected) => {
    expect(getSafeExternalUrl(input)).toBe(expected);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "ftp://example.com/story",
    "not a URL",
    "",
    null,
    undefined,
  ])("rejects unsupported, malformed, or missing URL %s", (input) => {
    expect(getSafeExternalUrl(input)).toBeNull();
  });
});
