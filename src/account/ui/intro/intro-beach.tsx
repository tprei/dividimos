import styles from "./intro-beach.module.css";

/** The beach behind the table and the login. It stays out of focus so the table is what people look at. */
export function IntroBeach() {
  return <div aria-hidden="true" className={styles.beach} />;
}
