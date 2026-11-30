import { SignOutButton } from "../components/SignOutButton";
import styles from "./NoAccessPage.module.css";

export function NoAccessPage() {
  return (
    <div className={styles.page}>
      <p className={styles.message}>This account doesn&apos;t have dashboard access.</p>
      <SignOutButton className={styles.btn} />
    </div>
  );
}
