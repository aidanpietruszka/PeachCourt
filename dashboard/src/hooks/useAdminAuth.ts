import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import { auth, db } from "../firebase";
import { logDashboardFailure } from "../utils/logDashboardFailure";

export type AdminAuthStatus = "loading" | "signed-out" | "admin" | "no-access" | "check-failed";

export function useAdminAuth(): AdminAuthStatus {
  const [status, setStatus] = useState<AdminAuthStatus>("loading");

  useEffect(() => {
    let revision = 0;
    let stopMembership: (() => void) | undefined;
    const stopAuth = onAuthStateChanged(auth, (user) => {
      const current = ++revision;
      let verifiedAdmin = false;
      stopMembership?.();
      stopMembership = undefined;
      setStatus(user ? "loading" : "signed-out");
      if (!user) return;

      stopMembership = onSnapshot(
        doc(db, "config/teamAccounts"),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (current !== revision) return;
          if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
            if ((!verifiedAdmin && !navigator.onLine) || (verifiedAdmin && navigator.onLine) || snapshot.metadata.hasPendingWrites) setStatus("check-failed");
            return;
          }
          const uids: unknown = snapshot.data()?.uids;
          verifiedAdmin = Array.isArray(uids) && uids.includes(user.uid);
          setStatus(verifiedAdmin ? "admin" : "no-access");
        },
        (error) => {
          if (current !== revision) return;
          void logDashboardFailure("listener_failed", "dashboard-access", error);
          setStatus("check-failed");
        },
      );
    });

    return () => {
      revision++;
      stopMembership?.();
      stopAuth();
    };
  }, []);

  return status;
}
