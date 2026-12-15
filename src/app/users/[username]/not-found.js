import Link from "next/link";
import styles from "../../error.module.css";

export default function UserNotFound() {
  return (
    <main className={styles.page}>
      <section className={styles.card}>
        <p className={styles.brand}>{"</>"} HackerScope</p>
        <h1>User not found</h1>
        <p>This Hacker News profile may no longer be available.</p>
        <Link className={styles.backLink} href="/">
          Back to the feed
        </Link>
      </section>
    </main>
  );
}
