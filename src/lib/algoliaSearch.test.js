import { searchStories } from "./algoliaSearch";

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(data),
  };
}

describe("Algolia search response validation", () => {
  beforeEach(() => {
    global.fetch = jest.fn();
  });

  afterEach(() => {
    delete global.fetch;
  });

  it("accepts valid hits with optional fields omitted and accepts no hits", async () => {
    global.fetch.mockResolvedValueOnce(
      jsonResponse({ hits: [{ objectID: "501" }] })
    );

    await expect(searchStories("react")).resolves.toMatchObject([
      {
        id: "501",
        title: "Untitled story",
        by: "unknown",
        score: 0,
        commentCount: 0,
      },
    ]);

    global.fetch.mockResolvedValueOnce(jsonResponse({ hits: [] }));
    await expect(searchStories("no-match")).resolves.toEqual([]);
  });

  it("keeps results with invalid or missing external URLs and uses the HN item link", async () => {
    const cases = [
      ["503", "data:text/html,unsafe"],
      ["504", "not a URL"],
      ["505", undefined],
    ];

    for (const [objectID, url] of cases) {
      global.fetch.mockResolvedValueOnce(
        jsonResponse({ hits: [{ objectID, title: `Story ${objectID}`, url }] })
      );

      await expect(searchStories("react")).resolves.toMatchObject([
        {
          id: objectID,
          title: `Story ${objectID}`,
          url: `https://news.ycombinator.com/item?id=${objectID}`,
          domain: "news.ycombinator.com",
        },
      ]);
    }
  });

  it.each([
    ["http://example.com/story", "http://example.com/story"],
    ["https://example.com/story", "https://example.com/story"],
  ])("preserves valid article URL %s", async (url, expected) => {
    global.fetch.mockResolvedValueOnce(
      jsonResponse({ hits: [{ objectID: "506", url }] })
    );

    await expect(searchStories("react")).resolves.toMatchObject([
      { id: "506", url: expected, domain: "example.com" },
    ]);
  });

  it("rejects a malformed response envelope or a hit missing its ID", async () => {
    global.fetch.mockResolvedValueOnce(jsonResponse({ results: [] }));
    await expect(searchStories("react")).rejects.toThrow(
      "Algolia returned an invalid search response."
    );

    global.fetch.mockResolvedValueOnce(jsonResponse({ hits: [{ title: "No ID" }] }));
    await expect(searchStories("react")).rejects.toThrow(
      "Algolia returned a malformed story result."
    );
  });

  it("rejects malformed hit fields and recovers on the next request", async () => {
    global.fetch
      .mockResolvedValueOnce(
        jsonResponse({ hits: [{ objectID: "502", points: "a lot" }] })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          hits: [
            {
              objectID: "502",
              title: "Recovered result",
              author: "reader",
              created_at_i: 1700000000,
              points: 12,
              num_comments: 3,
              url: "https://example.com/story",
            },
          ],
        })
      );

    await expect(searchStories("react")).rejects.toThrow(
      "Algolia returned a malformed story result."
    );
    await expect(searchStories("react")).resolves.toMatchObject([
      { id: "502", title: "Recovered result", score: 12, commentCount: 3 },
    ]);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps HTTP search errors distinct from malformed successful responses", async () => {
    global.fetch.mockResolvedValueOnce(jsonResponse({}, 503));

    await expect(searchStories("react")).rejects.toThrow(
      "Could not search Hacker News stories."
    );
  });
});
