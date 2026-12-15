import { render, screen } from "@testing-library/react";
import {
  getCommentsForStory,
  getStoryById,
  normalizeStoryId,
} from "../../../lib/hackerNews";
import StoryPage from "./page";

jest.mock("../../../lib/hackerNews", () => ({
  getCommentsForStory: jest.fn(),
  getStoryById: jest.fn(),
  normalizeStoryId: (id) => {
    if (typeof id !== "string" || !/^\d+$/.test(id)) return null;
    const numericId = Number(id);
    return Number.isSafeInteger(numericId) && numericId > 0
      ? String(numericId)
      : null;
  },
}));

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

jest.mock("next/link", () => {
  const React = require("react");
  return {
    __esModule: true,
    default: ({ href, children, ...props }) =>
      React.createElement("a", { href, ...props }, children),
  };
});

jest.mock("../../../components/StoryHistoryTracker", () => () => null);
jest.mock("../../../components/StoryBookmarkButton", () => () => null);

describe("StoryPage comment failure handling", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getStoryById.mockResolvedValue({
      id: 950,
      title: "Readable story",
      by: "author",
      domain: "example.com",
      timeAgo: "1h ago",
      score: 12,
      commentCount: 3,
      url: "https://example.com/story",
    });
  });

  it("keeps a fetched story readable when its comments fail", async () => {
    getCommentsForStory.mockRejectedValue(new Error("temporary timeout"));

    const page = await StoryPage({ params: Promise.resolve({ id: "950" }) });
    render(page);

    expect(
      screen.getByRole("heading", { name: "Readable story" })
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Comments are temporarily unavailable"
    );
  });

  it("normalizes a valid numeric story ID before fetching", async () => {
    getCommentsForStory.mockResolvedValue({
      comments: [],
      failedCount: 0,
      missingCount: 0,
      unavailable: false,
    });

    const page = await StoryPage({
      params: Promise.resolve({ id: "000950" }),
    });
    render(page);

    expect(getStoryById).toHaveBeenCalledWith("950");
    expect(getCommentsForStory).toHaveBeenCalledWith("950");
  });

  it.each(["abc", "-950", "1.5", "0", "9007199254740992"])(
    "sends invalid story ID %s to not-found without fetching",
    async (id) => {
      await expect(
        StoryPage({ params: Promise.resolve({ id }) })
      ).rejects.toThrow("NEXT_NOT_FOUND");

      expect(getStoryById).not.toHaveBeenCalled();
      expect(getCommentsForStory).not.toHaveBeenCalled();
    }
  );
});
