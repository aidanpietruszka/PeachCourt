import { useState } from "react";
import { logDashboardFailure } from "../utils/logDashboardFailure";
import { signOut } from "firebase/auth";
import { auth } from "../firebase";
import { dashboardError } from "../utils/dashboardError";

export function SignOutButton({ className }: { className?: string }) {
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleSignOut() {
    setFailed(false);
    setBusy(true);
    try {
      await signOut(auth);
    } catch (error) {
      void logDashboardFailure("save_failed", "dashboard-sign-out", error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {failed && <p role="alert">{dashboardError("log out")}</p>}
      <button className={className} disabled={busy} onClick={() => void handleSignOut()}>
        Sign out
      </button>
    </>
  );
}
