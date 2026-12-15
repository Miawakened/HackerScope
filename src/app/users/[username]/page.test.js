import UserProfilePage from "./page";
import { getUserProfile } from "../../../lib/hackerNews";

jest.mock("../../../lib/hackerNews", () => ({
  getUserProfile: jest.fn(),
  isValidHackerNewsUsername: (username) =>
    typeof username === "string" &&
    username.length > 0 &&
    username.length <= 100 &&
    username !== "." &&
    username !== ".." &&
    !/[\\/\u0000-\u001f\u007f]/.test(username),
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

function getProfileContentElement(pageElement) {
  const [, main] = pageElement.props.children;
  return main.props.children.props.children;
}

describe("UserProfilePage route parameter validation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("uses the profile helper for a valid username", async () => {
    getUserProfile.mockResolvedValue({
      username: "Mia_Reader-2",
      karma: 1,
      createdAt: null,
      aboutHtml: "",
      submittedCount: 0,
      failedSubmissionCount: 0,
      missingSubmissionCount: 0,
      recentStories: [],
    });
    const page = UserProfilePage({
      params: Promise.resolve({ username: "Mia_Reader-2" }),
    });
    const content = getProfileContentElement(page);

    await content.type(content.props);

    expect(getUserProfile).toHaveBeenCalledWith("Mia_Reader-2");
  });

  it.each(["", "../reader", "a\\reader", ".", "x".repeat(101)])(
    "sends invalid username %s to not-found without fetching",
    async (username) => {
      const page = UserProfilePage({
        params: Promise.resolve({ username }),
      });
      const content = getProfileContentElement(page);

      await expect(content.type(content.props)).rejects.toThrow("NEXT_NOT_FOUND");
      expect(getUserProfile).not.toHaveBeenCalled();
    }
  );
});
