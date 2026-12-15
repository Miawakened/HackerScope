import styles from "./CommentList.module.css";
import Link from "next/link";
import RelativeTime from "./RelativeTime";

function CommentItem({ comment }) {
  return (
    <li className={styles.comment}>
      <p className={styles.meta}>
      <strong>
        {comment.by && comment.by !== "unknown" ? (
          <Link
            className={styles.authorLink}
            href={`/users/${encodeURIComponent(comment.by)}`}
          >
            {comment.by}
          </Link>
        ) : (
          comment.by
        )}
      </strong>
        {comment.score != null && <span>{comment.score} points</span>}
        <span>
          <RelativeTime unixTime={comment.time} fallback={comment.timeAgo} />
        </span>
      </p>

      {comment.html ? (
        <div
          className={styles.text}
          dangerouslySetInnerHTML={{ __html: comment.html }}
        />
      ) : (
        <p className={styles.text}>{comment.text}</p>
      )}

      {comment.replies?.length > 0 && (
        <ul className={styles.replies}>
          {comment.replies.map((reply) => (
            <CommentItem comment={reply} key={reply.id} />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function CommentList({
  comments,
  commentCount,
  failedCount = 0,
  missingCount = 0,
  unavailable = false,
}) {
  return (
    <section className={styles.section} aria-label="Story comments">
      <div className={styles.heading}>
        <h2>Comments ({commentCount})</h2>
      </div>

      {(unavailable || failedCount > 0) && (
        <p className={styles.empty} role={unavailable ? "alert" : "status"}>
          {unavailable
            ? "Comments are temporarily unavailable. You can still read the story."
            : "Some comments couldn’t be loaded. Showing the comments that are available."}
        </p>
      )}

      {missingCount > 0 && (
        <p className={styles.empty} role="status">
          Some comments are no longer available.
        </p>
      )}

      {comments.length > 0 ? (
        <ul className={styles.list}>
          {comments.map((comment) => (
            <CommentItem comment={comment} key={comment.id} />
          ))}
        </ul>
      ) : unavailable || failedCount > 0 || missingCount > 0 ? null : (
        <p className={styles.empty}>No comments are available for this story.</p>
      )}
    </section>
  );
}
