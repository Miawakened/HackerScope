import { cacheLife } from "next/cache";
import sanitizeHtml from "sanitize-html";
import { getSafeExternalUrl } from "./externalUrl";
const API_ROOT = "https://hacker-news.firebaseio.com/v0";
const UPSTREAM_TIMEOUT_MS = 6000;

const STORY_ENDPOINTS = {
  top: "topstories",
  new: "newstories",
  best: "beststories",
  ask: "askstories",
  show: "showstories",
  jobs: "jobstories",
};

export function normalizeStoryId(id) {
  if (typeof id !== "string" && typeof id !== "number") {
    return null;
  }

  const idString = String(id);
  if (!/^\d+$/.test(idString)) {
    return null;
  }

  const numericId = Number(idString);
  return Number.isSafeInteger(numericId) && numericId > 0
    ? String(numericId)
    : null;
}

export function isValidHackerNewsUsername(username) {
  return (
    typeof username === "string" &&
    username.length > 0 &&
    username.length <= 100 &&
    username !== "." &&
    username !== ".." &&
    !/[\\/\u0000-\u001f\u007f]/.test(username)
  );
}

class HackerNewsHttpError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "HackerNewsHttpError";
    this.status = status;
  }
}

function emptyFailureCounts() {
  return { http: 0, network: 0, timeout: 0, other: 0 };
}

function recordFailure(failureCounts, error) {
  if (error?.name === "TimeoutError") {
    failureCounts.timeout += 1;
  } else if (error?.name === "HackerNewsHttpError") {
    failureCounts.http += 1;
  } else if (error?.name === "TypeError") {
    failureCounts.network += 1;
  } else {
    failureCounts.other += 1;
  }
}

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

function formatStory(item, category) {
  const externalUrl = getSafeExternalUrl(item.url);
  const url = externalUrl || `https://news.ycombinator.com/item?id=${item.id}`;

  return {
    id: item.id,
    title: item.title || "Untitled story",
    by: item.by || "unknown",
    time: item.time,
    score: item.score || 0,
    commentCount: item.descendants || 0,
    domain: getDomain(externalUrl),
    url,
    categories: [category],
  };
}

async function fetchHackerNewsJson(url) {
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, UPSTREAM_TIMEOUT_MS);

  try {
    const response = await fetch(url, { signal: controller.signal });
    const data = response.ok ? await response.json() : undefined;

    return { response, data };
  } catch (error) {
    if (timedOut) {
      const timeoutError = new Error(
        `Hacker News request timed out after ${UPSTREAM_TIMEOUT_MS}ms.`
      );
      timeoutError.name = "TimeoutError";
      throw timeoutError;
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchItemFromApi(id) {
  const { response, data: item } = await fetchHackerNewsJson(
    `${API_ROOT}/item/${id}.json`
  );

  if (!response.ok) {
    if (response.status === 404) {
      return null;
    }

    throw new HackerNewsHttpError(
      `Could not load Hacker News item ${id}.`,
      response.status
    );
  }

  if (item === null) {
    return null;
  }

  if (
    !item ||
    typeof item !== "object" ||
    Array.isArray(item) ||
    !Number.isSafeInteger(item.id) ||
    item.id <= 0 ||
    item.id !== Number(id)
  ) {
    throw new Error(
      `Hacker News returned an invalid item for ${id}.`
    );
  }

  const isDeletedItem = item.deleted === true || item.dead === true;
  const isStoryOrJob = item.type === "story" || item.type === "job";

  if (typeof item.type !== "string" && !isDeletedItem) {
    throw new Error(`Hacker News returned an item with no type for ${id}.`);
  }

  if (
    (item.by != null && typeof item.by !== "string") ||
    (item.time != null && (!Number.isSafeInteger(item.time) || item.time < 0)) ||
    (item.deleted != null && typeof item.deleted !== "boolean") ||
    (item.dead != null && typeof item.dead !== "boolean") ||
    (isStoryOrJob &&
      ((item.title != null && typeof item.title !== "string") ||
        (item.url != null && typeof item.url !== "string") ||
        (item.score != null && (!Number.isFinite(item.score) || item.score < 0)) ||
        (item.descendants != null &&
          (!Number.isSafeInteger(item.descendants) || item.descendants < 0)))) ||
    (item.type === "comment" &&
      item.text != null &&
      typeof item.text !== "string")
  ) {
    throw new Error(
      `Hacker News returned malformed fields for item ${id}.`
    );
  }

  return item;
}

async function getCachedItem(id) {
  "use cache";
  cacheLife("minutes");

  return fetchItemFromApi(id);
}

async function getCachedStoryById(id) {
  "use cache";
  cacheLife("minutes");

  const item = await getCachedItem(id);

  if (!item || (item.type !== "story" && item.type !== "job")) {
    return null;
  }

  const category = item.type === "job" ? "jobs" : "top";
  return formatStory(item, category);
}

export async function getStoryById(id) {
  const normalizedId = normalizeStoryId(id);
  if (!normalizedId) {
    return null;
  }

  return getCachedStoryById(normalizedId);
}

async function getCachedCategoryStoryIds(category, limit) {
  "use cache";
  cacheLife("minutes");

  const endpoint = STORY_ENDPOINTS[category];

  if (!endpoint) {
    throw new Error(`Unknown Hacker News category: ${category}`);
  }

  const { response, data: storyIds } = await fetchHackerNewsJson(
    `${API_ROOT}/${endpoint}.json`
  );

  if (!response.ok) {
    throw new HackerNewsHttpError(
      `Could not load Hacker News ${category} stories.`,
      response.status
    );
  }

  if (!Array.isArray(storyIds)) {
    throw new Error(
      `Hacker News returned an invalid ${category} story list.`
    );
  }

  const limitedStoryIds = storyIds.slice(0, limit);
  if (
    limitedStoryIds.some(
      (id) => !Number.isSafeInteger(id) || id <= 0
    )
  ) {
    throw new Error(
      `Hacker News returned an invalid story ID in the ${category} list.`
    );
  }

  return limitedStoryIds;
}

export async function getStoriesByCategory(category, limit = 8) {
  if (!STORY_ENDPOINTS[category]) {
    throw new Error(`Unknown Hacker News category: ${category}`);
  }

  const storyIds = await getCachedCategoryStoryIds(category, limit);
  const itemResults = await Promise.allSettled(
    storyIds.map((id) => getCachedItem(id))
  );
  const failureCounts = emptyFailureCounts();
  const stories = [];
  let missingStoryCount = 0;

  itemResults.forEach((result) => {
    if (result.status === "rejected") {
      recordFailure(failureCounts, result.reason);
      return;
    }

    const item = result.value;
    if (!item) {
      missingStoryCount += 1;
      return;
    }

    const isStory = category === "jobs" ? item?.type === "job" : item?.type === "story";

    if (isStory) {
      stories.push(formatStory(item, category));
    }
  });

  return {
    stories,
    failedStoryCount: Object.values(failureCounts).reduce(
      (total, count) => total + count,
      0
    ),
    missingStoryCount,
    failureCounts,
  };
}

export async function getTopStories(limit = 20) {
  const result = await getStoriesByCategory("top", limit);
  return result.stories;
}

export async function getAllCategoryStories(limit = 8) {
  const categoryIds = Object.keys(STORY_ENDPOINTS);

  const categoryResults = await Promise.allSettled(
    categoryIds.map((category) => getStoriesByCategory(category, limit))
  );

  const failedCategoryCount = categoryResults.filter(
    (result) => result.status === "rejected"
  ).length;

  if (failedCategoryCount === categoryIds.length) {
    throw new Error("Could not load any Hacker News category feeds.");
  }

  const storiesById = new Map();
  const categoryStatus = {};

  categoryResults.forEach((result, index) => {
    const category = categoryIds[index];

    if (result.status === "rejected") {
      const failureCounts = emptyFailureCounts();
      recordFailure(failureCounts, result.reason);
      categoryStatus[category] = {
        feedFailed: true,
        failedStoryCount: 0,
        failureCounts,
      };
      return;
    }

    const {
      stories,
      failedStoryCount,
      missingStoryCount,
      failureCounts,
    } = result.value;
    categoryStatus[category] = {
      feedFailed: false,
      failedStoryCount,
      missingStoryCount,
      failureCounts,
    };

    stories.forEach((story) => {
      const existingStory = storiesById.get(story.id);

      if (existingStory) {
        existingStory.categories.push(category);
      } else {
        storiesById.set(story.id, story);
      }
    });
  });

  return {
    stories: Array.from(storiesById.values()),
    categoryStatus,
  };
}

const COMMENT_SANITIZER_OPTIONS = {
  allowedTags: [
    "p",
    "a",
    "i",
    "em",
    "b",
    "strong",
    "u",
    "code",
    "pre",
    "ul",
    "ol",
    "li",
    "blockquote",
    "br",
    "hr",
    "sup",
    "sub",
  ],
  allowedAttributes: {
    a: ["href", "title"],
  },
  allowedSchemes: ["http", "https", "mailto"],
};

function sanitizeCommentHtml(html) {
  return sanitizeHtml(html || "", COMMENT_SANITIZER_OPTIONS);
}

async function fetchCommentTree(commentIds, depth = 0) {
  const limit = depth === 0 ? 10 : 2;
  const requestedIds = Array.isArray(commentIds)
    ? commentIds.slice(0, limit)
    : [];
  const validIds = requestedIds.filter(
    (id) => Number.isSafeInteger(id) && id > 0
  );
  const failureCounts = emptyFailureCounts();
  failureCounts.other += Array.isArray(commentIds)
    ? requestedIds.length - validIds.length
    : 1;
  const itemResults = await Promise.allSettled(
    validIds.map((id) => getCachedItem(id))
  );
  const visibleComments = [];
  let missingCount = 0;

  itemResults.forEach((result) => {
    if (result.status === "rejected") {
      recordFailure(failureCounts, result.reason);
      return;
    }

    const item = result.value;
    if (!item) {
      missingCount += 1;
      return;
    }

    if (item && item.type === "comment" && !item.deleted && !item.dead) {
      visibleComments.push(item);
    }
  });

  const commentResults = await Promise.all(
    visibleComments.map(async (item) => {
      const replyResult =
        depth === 0 && item.kids !== undefined
          ? await fetchCommentTree(item.kids, depth + 1)
          : {
              comments: [],
              failureCounts: emptyFailureCounts(),
              missingCount: 0,
            };

      return {
        comment: {
          id: item.id,
          by: item.by || "unknown",
          time: item.time,
          html: sanitizeCommentHtml(item.text),
          replies: replyResult.comments,
        },
        failureCounts: replyResult.failureCounts,
        missingCount: replyResult.missingCount,
      };
    })
  );

  commentResults.forEach(({ failureCounts: replyFailures }) => {
    Object.keys(failureCounts).forEach((kind) => {
      failureCounts[kind] += replyFailures[kind];
    });
  });

  commentResults.forEach(({ missingCount: replyMissingCount }) => {
    missingCount += replyMissingCount;
  });

  return {
    comments: commentResults.map(({ comment }) => comment),
    failureCounts,
    missingCount,
    unavailable: false,
    failedCount: Object.values(failureCounts).reduce(
      (total, count) => total + count,
      0
    ),
  };
}

export async function getCommentsForStory(storyId) {
  const normalizedId = normalizeStoryId(storyId);
  if (!normalizedId) {
    return {
      comments: [],
      failedCount: 0,
      missingCount: 0,
      failureCounts: emptyFailureCounts(),
      unavailable: true,
    };
  }

  const story = await getCachedItem(normalizedId);

  if (!story || story.kids === undefined) {
    return {
      comments: [],
      failedCount: 0,
      missingCount: 0,
      failureCounts: emptyFailureCounts(),
      unavailable: !story,
    };
  }

  return fetchCommentTree(story.kids);
}

async function getCachedUserProfile(username) {
  "use cache";
  cacheLife("hours");

  const { response, data: user } = await fetchHackerNewsJson(
    `${API_ROOT}/user/${encodeURIComponent(username)}.json`
  );

  if (!response.ok) {
    if (response.status === 404) {
      return null;
    }

    throw new HackerNewsHttpError(
      `Could not load Hacker News user ${username}.`,
      response.status
    );
  }

  if (user === null) {
    return null;
  }

  if (
    !user ||
    typeof user !== "object" ||
    Array.isArray(user) ||
    typeof user.id !== "string" ||
    !user.id ||
    user.id !== username ||
    (user.karma != null && (!Number.isFinite(user.karma) || user.karma < 0)) ||
    (user.created != null &&
      (!Number.isSafeInteger(user.created) || user.created < 0)) ||
    (user.about != null && typeof user.about !== "string") ||
    (user.submitted !== undefined && !Array.isArray(user.submitted))
  ) {
    throw new Error(
      `Hacker News returned an invalid profile for ${username}.`
    );
  }

  const submittedIds = user.submitted ?? [];
  const limitedSubmittedIds = submittedIds.slice(0, 40);
  if (
    limitedSubmittedIds.some(
      (id) => !Number.isSafeInteger(id) || id <= 0
    )
  ) {
    throw new Error(
      `Hacker News returned invalid submitted item IDs for ${username}.`
    );
  }

  return {
    username: user.id,
    karma: user.karma ?? 0,
    createdAt: user.created ?? null,
    aboutHtml: sanitizeCommentHtml(user.about),
    submittedIds: limitedSubmittedIds,
    submittedCount: submittedIds.length,
  };
}

async function getCachedProfileSubmission(id) {
  "use cache";
  cacheLife("hours");

  return fetchItemFromApi(id);
}

export async function getUserProfile(username) {
  if (!isValidHackerNewsUsername(username)) {
    return null;
  }

  const profile = await getCachedUserProfile(username);

  if (!profile) {
    return null;
  }

  const submittedIdsToFetch = profile.submittedIds;
  const distinctSubmittedIds = Array.from(
    new Map(submittedIdsToFetch.map((id) => [String(id), id])).values()
  );
  const submissionResults = await Promise.allSettled(
    distinctSubmittedIds.map((id) => getCachedProfileSubmission(id))
  );
  const submissionFailureCounts = emptyFailureCounts();
  const submittedItemsById = new Map();
  let missingSubmissionCount = 0;

  submissionResults.forEach((result, index) => {
    if (result.status === "rejected") {
      recordFailure(submissionFailureCounts, result.reason);
    } else {
      submittedItemsById.set(String(distinctSubmittedIds[index]), result.value);
      if (!result.value) {
        missingSubmissionCount += 1;
      }
    }
  });

  const submittedItems = submittedIdsToFetch.map((id) =>
    submittedItemsById.get(String(id))
  );

  const recentStories = submittedItems
    .filter(
      (item) =>
        item &&
        !item.deleted &&
        !item.dead &&
        (item.type === "story" || item.type === "job")
    )
    .sort((a, b) => (b.time || 0) - (a.time || 0))
    .slice(0, 8)
    .map((item) =>
      formatStory(item, item.type === "job" ? "jobs" : "top")
    );

  return {
    username: profile.username,
    karma: profile.karma,
    createdAt: profile.createdAt,
    aboutHtml: profile.aboutHtml,
    recentStories,
    submittedCount: profile.submittedCount,
    failedSubmissionCount: Object.values(submissionFailureCounts).reduce(
      (total, count) => total + count,
      0
    ),
    missingSubmissionCount,
    submissionFailureCounts,
  };
}
