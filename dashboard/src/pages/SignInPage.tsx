import { type FormEvent, useState } from "react";
import { logDashboardFailure } from "../utils/logDashboardFailure";
import { signInWithEmailAndPassword } from "firebase/auth";
import { auth } from "../firebase";
import { dashboardError } from "../utils/dashboardError";
import styles from "./SignInPage.module.css";

export function SignInPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (error) {
      void logDashboardFailure("sign_in_failed", "dashboard-sign-in", error);
      setError(dashboardError("log in"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      <form className={styles.card} onSubmit={handleSubmit}>
        <h1 className={styles.title}>PeachCourt Operations</h1>
        <p className={styles.subtitle}>Admin accounts only</p>
        <label className={styles.field}>
          <span>Email</span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
          />
        </label>
        <label className={styles.field}>
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="current-password"
          />
        </label>
        {error && <p className={styles.error}>{error}</p>}
        <button type="submit" disabled={busy} className={styles.btn}>
          Sign in
        </button>
      </form>
    </div>
  );
}
