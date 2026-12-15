import { cacheLife } from "next/cache";
import {
  getAllCategoryStories,
  getCommentsForStory,
  getStoriesByCategory,
  getStoryById,
  getUserProfile,
  isValidHackerNewsUsername,
  normalizeStoryId,
} from "./hackerNews";

jest.mock("next/cache", () => ({
  cacheLife: jest.fn(),
}));
jest.mock("sanitize-html", () => (html) => html);

const API_ROOT = "https://hacker-news.firebaseio.com/v0";

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(data),
  };
}

// Jest does not run Next's `use cache` transform. This models sharing for
// identical request/cache keys so the tests can count underlying mock calls.
function installRequestDeduplicatingFetch(resolver) {
  let requestMemo = new Map();
  const actualFetch = jest.fn(resolver);

  const memoizedFetch = jest.fn((url, options = {}) => {
    const method = options.method ?? "GET";
    const key = `${method}:${url}:${JSON.stringify(options)}`;

    if (!requestMemo.has(key)) {
      const pendingRequest = actualFetch(url, options);
      requestMemo.set(key, pendingRequest);
      pendingRequest.catch(() => requestMemo.delete(key));
    }

    return requestMemo.get(key);
  });
  global.fetch = memoizedFetch;

  return {
    actualFetch,
    memoizedFetch,
    beginNextRequest() {
      requestMemo = new Map();
    },
  };
}

describe("Hacker News data caching boundaries", () => {
  beforeEach(() => {
    global.fetch = jest.fn();
    cacheLife.mockClear();
  });

  afterEach(() => {
    delete global.fetch;
    jest.useRealTimers();
  });

  it("normalizes positive safe story IDs and rejects invalid IDs before fetching", async () => {
    expect(normalizeStoryId("00042")).toBe("42");
    expect(normalizeStoryId(42)).toBe("42");
    for (const id of ["0", "-1", "1.5", "abc", "9007199254740992", null]) {
      expect(normalizeStoryId(id)).toBeNull();
    }

    await expect(getStoryById("not-an-id")).resolves.toBeNull();
    await expect(getCommentsForStory("-1")).resolves.toMatchObject({
      comments: [],
      unavailable: true,
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("accepts conservative username syntax, rejects path-like or overlong values, and encodes valid names", async () => {
    expect(isValidHackerNewsUsername("Mia_Reader-2")).toBe(true);
    expect(isValidHackerNewsUsername("a?b#c")).toBe(true);
    expect(isValidHackerNewsUsername("")).toBe(false);
    expect(isValidHackerNewsUsername("../reader")).toBe(false);
    expect(isValidHackerNewsUsername("a\\reader")).toBe(false);
    expect(isValidHackerNewsUsername("\u0000reader")).toBe(false);
    expect(isValidHackerNewsUsername("x".repeat(101))).toBe(false);

    global.fetch.mockResolvedValue(
      jsonResponse({ id: "a?b#c", submitted: [] })
    );
    await expect(getUserProfile("a?b#c")).resolves.toMatchObject({
      username: "a?b#c",
    });
    expect(global.fetch.mock.calls[0][0]).toBe(
      `${API_ROOT}/user/a%3Fb%23c.json`
    );

    global.fetch.mockClear();
    await expect(getUserProfile("../reader")).resolves.toBeNull();
    await expect(getUserProfile("x".repeat(101))).resolves.toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("uses the minutes profile and preserves category-specific keys and story limits", async () => {
    const ids = Array.from({ length: 9 }, (_, index) => index + 1);
    global.fetch.mockImplementation(async (url) => {
      if (url === `${API_ROOT}/topstories.json`) return jsonResponse(ids);
      if (url === `${API_ROOT}/newstories.json`) return jsonResponse([]);

      const id = Number(url.match(/item\/(\d+)\.json$/)?.[1]);
      return jsonResponse({ id, type: "story", title: `Story ${id}` });
    });

    const topResult = await getStoriesByCategory("top", 8);
    const newStories = await getStoriesByCategory("new", 8);

    expect(topResult.stories).toHaveLength(8);
    expect(newStories.stories).toEqual([]);
    expect(global.fetch.mock.calls.map(([url]) => url)).toContain(
      `${API_ROOT}/topstories.json`
    );
    expect(global.fetch.mock.calls.map(([url]) => url)).toContain(
      `${API_ROOT}/newstories.json`
    );
    expect(
      global.fetch.mock.calls.filter(([url]) => url.includes("/item/")).length
    ).toBe(8);
    expect(cacheLife).toHaveBeenCalledWith("minutes");
  });

  it("loads all six categories for the merged feed and applies the minutes profile", async () => {
    global.fetch.mockResolvedValue(jsonResponse([]));

    const result = await getAllCategoryStories(8);

    expect(global.fetch).toHaveBeenCalledTimes(6);
    expect(result.stories).toEqual([]);
    expect(Object.values(result.categoryStatus).every((status) => !status.feedFailed)).toBe(true);
    expect(
      global.fetch.mock.calls.map(([url]) => url).sort()
    ).toEqual(
      ["topstories", "newstories", "beststories", "askstories", "showstories", "jobstories"]
        .map((endpoint) => `${API_ROOT}/${endpoint}.json`)
        .sort()
    );
    expect(cacheLife).toHaveBeenCalledWith("minutes");
  });

  it("caches story details and comment trees with the minutes profile", async () => {
    global.fetch.mockImplementation(async (url) => {
      if (url === `${API_ROOT}/item/100.json`) {
        return jsonResponse({
          id: 100,
          type: "story",
          title: "Cached story",
          by: "author",
          time: 1,
          score: 20,
          descendants: 1,
          kids: [200],
          url: "https://example.com/story",
        });
      }

      if (url === `${API_ROOT}/item/200.json`) {
        return jsonResponse({
          id: 200,
          type: "comment",
          by: "commenter",
          time: 1,
          text: "<p>Comment text</p>",
          kids: [],
        });
      }

      throw new Error(`Unexpected mocked request: ${url}`);
    });

    const story = await getStoryById(100);
    const commentResult = await getCommentsForStory(100);

    expect(story.title).toBe("Cached story");
    expect(commentResult.comments).toHaveLength(1);
    expect(commentResult.comments[0].html).toBe("<p>Comment text</p>");
    expect(cacheLife).toHaveBeenCalledWith("minutes");
  });

  it("does not turn upstream server failures into empty cached results", async () => {
    global.fetch.mockResolvedValue(jsonResponse({ message: "unavailable" }, 503));

    await expect(getStoriesByCategory("top")).rejects.toThrow(
      "Could not load Hacker News top stories."
    );
    await expect(getStoryById(100)).rejects.toThrow(
      "Could not load Hacker News item 100."
    );
    await expect(getCommentsForStory(100)).rejects.toThrow(
      "Could not load Hacker News item 100."
    );
    await expect(getUserProfile("reader")).rejects.toThrow(
      "Could not load Hacker News user reader."
    );

    expect(global.fetch).toHaveBeenCalledTimes(4);
  });

  it("keeps the existing hours profile for user profiles", async () => {
    global.fetch.mockImplementation(async (url) => {
      if (url === `${API_ROOT}/user/reader.json`) {
        return jsonResponse({ id: "reader", karma: 4, created: 1, submitted: [] });
      }

      throw new Error(`Unexpected mocked request: ${url}`);
    });

    const profile = await getUserProfile("reader");

    expect(profile.username).toBe("reader");
    expect(cacheLife).toHaveBeenCalledWith("hours");
  });

  it("keeps successful stories when one item request fails", async () => {
    global.fetch.mockImplementation(async (url) => {
      if (url === `${API_ROOT}/topstories.json`) {
        return jsonResponse([801, 802, 803]);
      }

      const id = Number(url.match(/item\/(\d+)\.json$/)?.[1]);
      if (id === 802) return jsonResponse({}, 503);
      return jsonResponse({ id, type: "story", title: `Story ${id}` });
    });

    const result = await getStoriesByCategory("top", 8);

    expect(result.stories.map(({ id }) => id)).toEqual([801, 803]);
    expect(result.failedStoryCount).toBe(1);
    expect(result.failureCounts.http).toBe(1);
    expect(cacheLife).toHaveBeenCalledWith("minutes");
  });

  it("reports missing feed items separately from temporary fetch failures", async () => {
    global.fetch.mockImplementation(async (url) => {
      if (url === `${API_ROOT}/topstories.json`) {
        return jsonResponse([804, 805]);
      }

      const id = Number(url.match(/item\/(\d+)\.json$/)?.[1]);
      if (id === 804) return jsonResponse(null, 404);
      return jsonResponse({ id, type: "story", title: "Available" });
    });

    const result = await getStoriesByCategory("top", 8);

    expect(result.stories.map(({ id }) => id)).toEqual([805]);
    expect(result.missingStoryCount).toBe(1);
    expect(result.failedStoryCount).toBe(0);
  });

  it("accepts empty category lists and rejects malformed lists or IDs", async () => {
    global.fetch.mockResolvedValueOnce(jsonResponse([]));
    await expect(getStoriesByCategory("top")).resolves.toMatchObject({
      stories: [],
      failedStoryCount: 0,
    });

    global.fetch.mockResolvedValueOnce(jsonResponse({ ids: [801] }));
    await expect(getStoriesByCategory("new")).rejects.toThrow(
      "Hacker News returned an invalid new story list."
    );

    global.fetch.mockResolvedValueOnce(jsonResponse(["801"]));
    await expect(getStoriesByCategory("best")).rejects.toThrow(
      "Hacker News returned an invalid story ID in the best list."
    );
  });

  it("accepts optional story fields but rejects missing identity or malformed fields", async () => {
    global.fetch.mockResolvedValueOnce(
      jsonResponse({ id: 806, type: "story" })
    );
    await expect(getStoryById(806)).resolves.toMatchObject({
      id: 806,
      title: "Untitled story",
      by: "unknown",
      score: 0,
    });

    global.fetch.mockResolvedValueOnce(jsonResponse({ type: "story" }));
    await expect(getStoryById(807)).rejects.toThrow(
      "Hacker News returned an invalid item for 807."
    );

    global.fetch.mockResolvedValueOnce(
      jsonResponse({ id: 808, type: "story", score: "many" })
    );
    await expect(getStoryById(808)).rejects.toThrow(
      "Hacker News returned malformed fields for item 808."
    );
  });

  it("keeps stories with invalid or missing external URLs and uses the HN item link", async () => {
    const cases = [
      [813, "javascript:alert(1)"],
      [814, "not a URL"],
      [815, undefined],
    ];

    for (const [id, url] of cases) {
      global.fetch.mockResolvedValueOnce(
        jsonResponse({ id, type: "story", title: `Story ${id}`, url })
      );

      await expect(getStoryById(id)).resolves.toMatchObject({
        id,
        title: `Story ${id}`,
        url: `https://news.ycombinator.com/item?id=${id}`,
        domain: "news.ycombinator.com",
      });
    }
  });

  it("treats a null item as missing and allows a deleted item without a type", async () => {
    global.fetch.mockResolvedValueOnce(jsonResponse(null));
    await expect(getStoryById(809)).resolves.toBeNull();

    global.fetch.mockResolvedValueOnce(jsonResponse({ id: 810, deleted: true }));
    await expect(getStoryById(810)).resolves.toBeNull();
  });

  it("does not reject an otherwise valid item solely for an unfamiliar type", async () => {
    global.fetch.mockResolvedValueOnce(
      jsonResponse({ id: 812, type: "future-item-type" })
    );

    await expect(getStoryById(812)).resolves.toBeNull();
  });

  it("does not cache malformed items as success and recovers on a later request", async () => {
    global.fetch
      .mockResolvedValueOnce(jsonResponse({ id: 811 }))
      .mockResolvedValueOnce(
        jsonResponse({ id: 811, type: "story", title: "Recovered" })
      );

    await expect(getStoryById(811)).rejects.toThrow(
      "Hacker News returned an item with no type for 811."
    );
    await expect(getStoryById(811)).resolves.toMatchObject({
      title: "Recovered",
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps the other category feeds available when one category fails", async () => {
    const categoryEndpoints = [
      "topstories",
      "newstories",
      "beststories",
      "askstories",
      "showstories",
      "jobstories",
    ];
    global.fetch.mockImplementation(async (url) => {
      const categoryIndex = categoryEndpoints.findIndex(
        (endpoint) => url === `${API_ROOT}/${endpoint}.json`
      );

      if (categoryIndex >= 0) {
        return categoryIndex === 2
          ? jsonResponse({}, 503)
          : jsonResponse([900 + categoryIndex]);
      }

      const id = Number(url.match(/item\/(\d+)\.json$/)?.[1]);
      return jsonResponse({
        id,
        type: id === 905 ? "job" : "story",
        title: `Story ${id}`,
      });
    });

    const result = await getAllCategoryStories(8);

    expect(result.stories.map(({ id }) => id)).toEqual([900, 901, 903, 904, 905]);
    expect(result.categoryStatus.best.feedFailed).toBe(true);
    expect(result.categoryStatus.best.failureCounts.http).toBe(1);
    expect(result.categoryStatus.top.feedFailed).toBe(false);
    expect(result.categoryStatus.jobs.feedFailed).toBe(false);
  });

  it("preserves the feed error boundary when all six category requests fail", async () => {
    global.fetch.mockResolvedValue(jsonResponse({}, 503));

    await expect(getAllCategoryStories(8)).rejects.toMatchObject({
      message: "Could not load any Hacker News category feeds.",
    });
    expect(global.fetch).toHaveBeenCalledTimes(6);
  });

  it("keeps successful comments and replies when individual comment requests fail", async () => {
    global.fetch.mockImplementation(async (url) => {
      const id = Number(url.match(/item\/(\d+)\.json$/)?.[1]);
      if (id === 910) {
        return jsonResponse({ id, type: "story", kids: [911, 912, 913] });
      }
      if (id === 912 || id === 914) return jsonResponse({}, 503);
      if (id === 911) {
        return jsonResponse({
          id,
          type: "comment",
          by: "first",
          text: "First comment",
          kids: [914],
        });
      }
      return jsonResponse({
        id,
        type: "comment",
        by: "third",
        text: "Third comment",
        kids: [],
      });
    });

    const result = await getCommentsForStory(910);

    expect(result.comments.map(({ id }) => id)).toEqual([911, 913]);
    expect(result.comments[0].replies).toEqual([]);
    expect(result.failedCount).toBe(2);
    expect(result.failureCounts.http).toBe(2);
  });

  it("reports deleted comments separately from transient request failures", async () => {
    global.fetch.mockImplementation(async (url) => {
      const id = Number(url.match(/item\/(\d+)\.json$/)?.[1]);
      if (id === 915) return jsonResponse({ id, type: "story", kids: [916] });
      return jsonResponse(null, 404);
    });

    const result = await getCommentsForStory(915);

    expect(result.comments).toEqual([]);
    expect(result.missingCount).toBe(1);
    expect(result.failedCount).toBe(0);
    expect(result.unavailable).toBe(false);
  });

  it("keeps a story despite malformed comment IDs and reports malformed reply IDs", async () => {
    global.fetch.mockImplementation(async (url) => {
      const id = Number(url.match(/item\/(\d+)\.json$/)?.[1]);
      if (id === 917) {
        return jsonResponse({
          id,
          type: "story",
          title: "Readable despite bad kids",
          kids: ["bad-id", 918],
        });
      }
      if (id === 918) return jsonResponse({ id, type: "comment", kids: null });
      throw new Error(`Unexpected mocked request: ${url}`);
    });

    await expect(getStoryById(917)).resolves.toMatchObject({
      title: "Readable despite bad kids",
    });

    await expect(getCommentsForStory(917)).resolves.toMatchObject({
      comments: [{ id: 918, replies: [] }],
      failedCount: 2,
      failureCounts: { other: 2 },
    });

    global.fetch.mockImplementation(async (url) => {
      const id = Number(url.match(/item\/(\d+)\.json$/)?.[1]);
      if (id === 919) return jsonResponse({ id, type: "story", kids: [920] });
      if (id === 920) return jsonResponse({ id, type: "comment", kids: [] });
      throw new Error(`Unexpected mocked request: ${url}`);
    });

    await expect(getCommentsForStory(919)).resolves.toMatchObject({
      comments: [{ id: 920, html: "" }],
      failedCount: 0,
    });
  });

  it("keeps a user profile available when some submitted items fail", async () => {
    global.fetch.mockImplementation(async (url) => {
      if (url === `${API_ROOT}/user/reader.json`) {
        return jsonResponse({
          id: "reader",
          karma: 17,
          submitted: [920, 921, 922, 920],
        });
      }

      const id = Number(url.match(/item\/(\d+)\.json$/)?.[1]);
      if (id === 921) return jsonResponse({}, 503);
      return jsonResponse({
        id,
        type: "story",
        title: `Story ${id}`,
        time: id,
      });
    });

    const profile = await getUserProfile("reader");

    expect(profile.username).toBe("reader");
    expect(profile.karma).toBe(17);
    expect(profile.submittedCount).toBe(4);
    expect(profile.failedSubmissionCount).toBe(1);
    expect(profile.recentStories.map(({ id }) => id)).toEqual([922, 920, 920]);
  });

  it("reports unavailable profile submissions separately from fetch failures", async () => {
    global.fetch.mockImplementation(async (url) => {
      if (url === `${API_ROOT}/user/reader.json`) {
        return jsonResponse({ id: "reader", submitted: [923] });
      }

      return jsonResponse(null, 404);
    });

    const profile = await getUserProfile("reader");

    expect(profile.failedSubmissionCount).toBe(0);
    expect(profile.missingSubmissionCount).toBe(1);
    expect(profile.recentStories).toEqual([]);
  });

  it("accepts omitted optional profile fields and rejects malformed submissions", async () => {
    global.fetch.mockResolvedValueOnce(jsonResponse({ id: "reader" }));
    await expect(getUserProfile("reader")).resolves.toMatchObject({
      username: "reader",
      karma: 0,
      submittedCount: 0,
      recentStories: [],
    });

    global.fetch.mockResolvedValueOnce(
      jsonResponse({ id: "reader", submitted: "not-an-id-list" })
    );
    await expect(getUserProfile("reader")).rejects.toMatchObject({
      message: "Hacker News returned an invalid profile for reader.",
    });

    global.fetch.mockResolvedValueOnce(
      jsonResponse({ id: "reader", submitted: ["not-a-numeric-id"] })
    );
    await expect(getUserProfile("reader")).rejects.toMatchObject({
      message: "Hacker News returned invalid submitted item IDs for reader.",
    });
  });

  it("reuses an overlapping story item across category feeds in one render", async () => {
    const fetchMock = installRequestDeduplicatingFetch(async (url) => {
      if (url === `${API_ROOT}/topstories.json`) return jsonResponse([10, 42]);
      if (url === `${API_ROOT}/newstories.json`) return jsonResponse([42, 11]);

      const id = Number(url.match(/item\/(\d+)\.json$/)?.[1]);
      return jsonResponse({ id, type: "story", title: `Story ${id}` });
    });

    // Baseline: without cache-key sharing, the overlapping item is fetched twice.
    global.fetch = fetchMock.actualFetch;
    await Promise.all([
      getStoriesByCategory("top", 8),
      getStoriesByCategory("new", 8),
    ]);
    expect(fetchMock.actualFetch).toHaveBeenCalledTimes(6);

    fetchMock.actualFetch.mockClear();
    fetchMock.beginNextRequest();
    global.fetch = fetchMock.memoizedFetch;
    const [top, newest] = await Promise.all([
      getStoriesByCategory("top", 8),
      getStoriesByCategory("new", 8),
    ]);

    expect(top.stories.map(({ id }) => id)).toEqual([10, 42]);
    expect(newest.stories.map(({ id }) => id)).toEqual([42, 11]);
    expect(fetchMock.actualFetch).toHaveBeenCalledTimes(5);
    expect(
      fetchMock.actualFetch.mock.calls.filter(([url]) =>
        url.endsWith("/item/42.json")
      )
    ).toHaveLength(1);
  });

  it("coalesces concurrent story-detail and comment requests for the same item", async () => {
    const fetchMock = installRequestDeduplicatingFetch(async (url) => {
      if (url === `${API_ROOT}/item/100.json`) {
        return jsonResponse({
          id: 100,
          type: "story",
          title: "Shared story",
          kids: [200],
        });
      }

      if (url === `${API_ROOT}/item/200.json`) {
        return jsonResponse({
          id: 200,
          type: "comment",
          by: "reader",
          text: "Comment",
          kids: [],
        });
      }

      throw new Error(`Unexpected mocked request: ${url}`);
    });

    global.fetch = fetchMock.actualFetch;
    await Promise.all([getStoryById(100), getCommentsForStory(100)]);
    expect(fetchMock.actualFetch).toHaveBeenCalledTimes(3);

    fetchMock.actualFetch.mockClear();
    fetchMock.beginNextRequest();
    global.fetch = fetchMock.memoizedFetch;
    const [story, commentResult] = await Promise.all([
      getStoryById(100),
      getCommentsForStory(100),
    ]);

    expect(story.title).toBe("Shared story");
    expect(commentResult.comments).toHaveLength(1);
    expect(fetchMock.actualFetch).toHaveBeenCalledTimes(2);
    expect(
      fetchMock.actualFetch.mock.calls.filter(([url]) =>
        url.endsWith("/item/100.json")
      )
    ).toHaveLength(1);
    expect(
      fetchMock.actualFetch.mock.calls.filter(([url]) =>
        url.endsWith("/item/200.json")
      )
    ).toHaveLength(1);
  });

  it("deduplicates repeated item IDs in user-profile submissions", async () => {
    const fetchMock = installRequestDeduplicatingFetch(async (url) => {
      if (url === `${API_ROOT}/user/reader.json`) {
        return jsonResponse({ id: "reader", submitted: [300, 300] });
      }

      if (url === `${API_ROOT}/item/300.json`) {
        return jsonResponse({ id: 300, type: "story", title: "Submitted" });
      }

      throw new Error(`Unexpected mocked request: ${url}`);
    });

    // Profile submission IDs are deduplicated in the data helper itself;
    // this check deliberately uses raw fetch with no framework memoization.
    global.fetch = fetchMock.actualFetch;
    const profile = await getUserProfile("reader");
    expect(profile.recentStories).toHaveLength(2);
    expect(fetchMock.actualFetch).toHaveBeenCalledTimes(2);
    expect(
      fetchMock.actualFetch.mock.calls.filter(([url]) =>
        url.endsWith("/item/300.json")
      )
    ).toHaveLength(1);
  });

  it("allows an item request to succeed on a later render after a failure", async () => {
    let attempts = 0;
    const fetchMock = installRequestDeduplicatingFetch(async (url) => {
      if (url !== `${API_ROOT}/item/500.json`) {
        throw new Error(`Unexpected mocked request: ${url}`);
      }

      attempts += 1;
      if (attempts === 1) throw new Error("temporary connection failure");
      return jsonResponse({ id: 500, type: "story", title: "Recovered" });
    });

    await expect(getStoryById(500)).rejects.toThrow(
      "temporary connection failure"
    );

    fetchMock.beginNextRequest();
    await expect(getStoryById(500)).resolves.toMatchObject({
      id: 500,
      title: "Recovered",
    });
    expect(fetchMock.actualFetch).toHaveBeenCalledTimes(2);
  });

  it("passes an abort signal and clears the timeout after a fast response", async () => {
    jest.useFakeTimers();
    global.fetch.mockImplementation(async (_url, options) => {
      expect(options.signal).toBeDefined();
      return jsonResponse({ id: 701, type: "story", title: "Fast response" });
    });

    await expect(getStoryById(701)).resolves.toMatchObject({
      title: "Fast response",
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch.mock.calls[0][1].signal.aborted).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });

  it("aborts an upstream request that has not returned headers within six seconds", async () => {
    jest.useFakeTimers();
    global.fetch.mockImplementation((_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => reject(new Error("Underlying request aborted")),
          { once: true }
        );
      })
    );

    const pendingStory = getStoryById(702);
    const timeoutAssertion = expect(pendingStory).rejects.toMatchObject({
      name: "TimeoutError",
      message: "Hacker News request timed out after 6000ms.",
    });
    await jest.advanceTimersByTimeAsync(0);
    const signal = global.fetch.mock.calls[0][1].signal;

    await jest.advanceTimersByTimeAsync(5999);
    expect(signal.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await timeoutAssertion;

    expect(signal.aborted).toBe(true);
  });

  it("keeps the timeout active while reading the response body", async () => {
    jest.useFakeTimers();
    global.fetch.mockImplementation(async (_url, { signal }) => ({
      ok: true,
      status: 200,
      json: () =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(new Error("Response body aborted")),
            { once: true }
          );
        }),
    }));

    const pendingStory = getStoryById(703);
    const timeoutAssertion = expect(pendingStory).rejects.toMatchObject({
      name: "TimeoutError",
    });
    await jest.advanceTimersByTimeAsync(0);
    const signal = global.fetch.mock.calls[0][1].signal;

    await jest.advanceTimersByTimeAsync(6000);
    await timeoutAssertion;
    expect(signal.aborted).toBe(true);
  });

  it("allows a new item request to succeed after the prior request timed out", async () => {
    jest.useFakeTimers();
    let attempts = 0;
    global.fetch.mockImplementation((_url, { signal }) => {
      attempts += 1;

      if (attempts === 1) {
        return new Promise((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(new Error("Underlying request aborted")),
            { once: true }
          );
        });
      }

      return Promise.resolve(
        jsonResponse({ id: 704, type: "story", title: "Recovered after timeout" })
      );
    });

    const pendingStory = getStoryById(704);
    const timeoutAssertion = expect(pendingStory).rejects.toMatchObject({
      name: "TimeoutError",
    });
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(6000);
    await timeoutAssertion;

    await expect(getStoryById(704)).resolves.toMatchObject({
      title: "Recovered after timeout",
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps a missing item distinct from a timeout", async () => {
    global.fetch.mockResolvedValue(jsonResponse(null, 404));

    await expect(getStoryById(705)).resolves.toBeNull();
    expect(global.fetch.mock.calls[0][1].signal.aborted).toBe(false);
  });
});
