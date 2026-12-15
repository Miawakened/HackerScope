
import { getSafeExternalUrl } from "./externalUrl";

const ALGOLIA_API_ROOT = "https://hn.algolia.com/api/v1";

function getDomain(url) {
  if (!url) {
    return "news.ycombinator.com";
  }

  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "news.ycombinator.com";
  }
}

function formatSearchHit(hit) {
  const externalUrl = getSafeExternalUrl(hit.url);
  const url = externalUrl || `https://news.ycombinator.com/item?id=${hit.objectID}`;

  return {
    id: hit.objectID,
    title: hit.title || "Untitled story",
    by: hit.author || "unknown",
    time: hit.created_at_i,
    score: hit.points || 0,
    commentCount: hit.num_comments || 0,
    domain: getDomain(externalUrl),
    url,
    categories: ["top"],
  };
}

export async function searchStories(query, sortOrder = "relevance", author = "", timeRange = "all", minScore = 0, onlyWithComments = false) {
    const trimmedQuery = query.trim();
    const trimmedAuthor = author.trim();

  if (!trimmedQuery) {
    return [];
  }

  const params = new URLSearchParams({
    query: trimmedQuery,
    tags: trimmedAuthor ? `story,author_${trimmedAuthor}` : "story",
    hitsPerPage: "20",
  });

  const secondsByRange = {
    day: 24 * 60 * 60,
    week: 7 * 24 * 60 * 60,
    month: 30 * 24 * 60 * 60,
  };
  
  const numericFilters = [];
  const rangeInSeconds = secondsByRange[timeRange];
  
  if (rangeInSeconds) {
    const createdAfter =
      Math.floor(Date.now() / 1000) - rangeInSeconds;
  
    numericFilters.push(`created_at_i>${createdAfter}`);
  }
  
  const scoreThreshold = Number(minScore);
  
  if (Number.isFinite(scoreThreshold) && scoreThreshold > 0) {
    numericFilters.push(`points>=${Math.floor(scoreThreshold)}`);
  }

  if (onlyWithComments) {
    numericFilters.push("num_comments>0");
  }
  
  if (numericFilters.length > 0) {
    params.set("numericFilters", numericFilters.join(","));
  }

  const endpoint =
  sortOrder === "newest" ? "search_by_date" : "search";

const response = await fetch(`${ALGOLIA_API_ROOT}/${endpoint}?${params}`);

  if (!response.ok) {
    throw new Error("Could not search Hacker News stories.");
  }

  const data = await response.json();

  if (!data || typeof data !== "object" || !Array.isArray(data.hits)) {
    throw new Error("Algolia returned an invalid search response.");
  }

  const hasMalformedHit = data.hits.some(
    (hit) =>
      !hit ||
      typeof hit !== "object" ||
      Array.isArray(hit) ||
      typeof hit.objectID !== "string" ||
      !/^[1-9]\d*$/.test(hit.objectID) ||
      (hit.title != null && typeof hit.title !== "string") ||
      (hit.author != null && typeof hit.author !== "string") ||
      (hit.url != null && typeof hit.url !== "string") ||
      (hit.created_at_i != null &&
        (!Number.isSafeInteger(hit.created_at_i) || hit.created_at_i < 0)) ||
      (hit.points != null && (!Number.isFinite(hit.points) || hit.points < 0)) ||
      (hit.num_comments != null &&
        (!Number.isSafeInteger(hit.num_comments) || hit.num_comments < 0))
  );

  if (hasMalformedHit) {
    throw new Error("Algolia returned a malformed story result.");
  }

  return data.hits.map(formatSearchHit);
}
