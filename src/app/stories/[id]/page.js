import Link from "next/link";
import { notFound } from "next/navigation";
import CommentList from "../../../components/CommentList";
import {
  getCommentsForStory,
  getStoryById,
  normalizeStoryId,
} from "../../../lib/hackerNews";
import StoryHistoryTracker from "../../../components/StoryHistoryTracker";
import styles from "./page.module.css";
import StoryBookmarkButton from "../../../components/StoryBookmarkButton";
import RelativeTime from "../../../components/RelativeTime";

export default async function StoryPage({ params }) {
  const { id } = await params;
  const storyId = normalizeStoryId(id);

  if (!storyId) {
    notFound();
  }

  const story = await getStoryById(storyId);

  if (!story) {
    notFound();
  }

  let commentResult = {
    comments: [],
    failedCount: 0,
    missingCount: 0,
    unavailable: false,
  };

  try {
    commentResult = await getCommentsForStory(storyId);
  } catch {
    commentResult = {
      comments: [],
      failedCount: 1,
      missingCount: 0,
      unavailable: true,
    };
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link className={styles.brand} href="/">
          <span className={styles.logoMark} aria-hidden="true">
            {"</>"}
          </span>
          HackerScope
        </Link>

        <Link className={styles.backLink} href="/">
          ← Back to Top Stories
        </Link>
      </header>

      <main className={styles.main}>
      <StoryHistoryTracker story={story} />
        <article className={styles.story}>
          <p className={styles.eyebrow}>HACKERSCOPE STORY</p>
          <div className={styles.titleRow}>
            <h1>{story.title}</h1>
            <StoryBookmarkButton story={story} />
          </div>

          <p className={styles.meta}>
          {story.domain} <span>·</span> by{" "}
          {story.by && story.by !== "unknown" ? (
            <Link   className={styles.authorLink}
            href={`/users/${encodeURIComponent(story.by)}`}>
              {story.by}
            </Link>
          ) : (
            story.by
          )}{" "}
          <span>·</span>{" "}
            <RelativeTime unixTime={story.time} fallback={story.timeAgo} />{" "}
            <span>·</span> {story.score} points
          </p>

          <a
            className={styles.articleLink}
            href={story.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Read original article ↗
          </a>
        </article>

        <CommentList
          comments={commentResult.comments}
          commentCount={story.commentCount}
          failedCount={commentResult.failedCount}
          missingCount={commentResult.missingCount}
          unavailable={commentResult.unavailable}
        />
      </main>
    </div>
  );
}
