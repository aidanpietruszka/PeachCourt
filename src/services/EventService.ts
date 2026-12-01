import { isStandaloneDisplay } from "../utils/notifications";
import { addDoc, collection, doc, getDoc, Timestamp } from "firebase/firestore";
import type { CheckinVariant } from "../types/types";
import { REPORT_WINDOW_MINUTES } from "../utils/activity";
import { auth, db } from "./firebase";

async function signedInUid(): Promise<string | null> {
  await auth.authStateReady();
  return auth.currentUser?.uid ?? null;
}

async function logEvent(
  eventName: string,
  fields: Record<string, unknown> = {},
): Promise<void> {
  const uid = await signedInUid();
  if (!uid) {
    return;
  }
  await addDoc(collection(db, "events"), {
    eventName,
    uid,
    ...fields,
    timestamp: Timestamp.now(),
  });
}

async function currentReport(courtId: string): Promise<number | null> {
  const snapshot = await getDoc(doc(db, "courtStatus", courtId));
  const data = snapshot.data();
  if (
    !data ||
    typeof data.playerCount !== "number" ||
    !(data.reportedAt instanceof Timestamp) ||
    Date.now() - data.reportedAt.toMillis() > REPORT_WINDOW_MINUTES * 60_000
  ) {
    return null;
  }
  return data.playerCount;
}

export interface AutoCheckinChange {
  from: boolean;
  to: boolean;
  source: "onboarding" | "settings";
  cause: "user" | "location_off";
  variant?: CheckinVariant;
}

const sessionOpens = new Set<string>();
const sessionOverlapBlocks = new Set<string>();

async function recordSessionOnce(
  cache: Set<string>,
  storageKey: string,
  write: () => Promise<void>,
): Promise<void> {
  if (cache.has(storageKey)) return;
  try {
    if (sessionStorage.getItem(storageKey)) return;
  } catch {
    cache.delete(storageKey);
  }
  cache.add(storageKey);
  try {
    await write();
  } catch (error) {
    cache.delete(storageKey);
    throw error;
  }
  try {
    sessionStorage.setItem(storageKey, "true");
  } catch {
    return;
  }
}

export const EventService = {
  async recordAppOpened(uid: string): Promise<void> {
    const userAgent = navigator.userAgent;
    const platform = /iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && navigator.maxTouchPoints > 1)
      ? "ios" : /Android/i.test(userAgent) ? "android" : "other";
    await recordSessionOnce(sessionOpens, `peachcourt-app-opened-${uid}`, async () => {
      await addDoc(collection(db, "events"), {
        uid,
        eventName: "app_opened",
        displayMode: isStandaloneDisplay() ? "standalone" : "browser",
        platform,
        timestamp: Timestamp.now(),
      });
    });
  },

  async recordStillHereShown(courtId: string): Promise<void> {
    await logEvent("still_here_shown", { courtId });
  },
  async recordAutoCheckinChange(change: AutoCheckinChange): Promise<void> {
    if (change.from === change.to) {
      return;
    }
    await logEvent("auto_checkin_changed", {
      wasOn: change.from,
      isOn: change.to,
      source: change.source,
      cause: change.cause,
      variant: change.variant ?? null,
    });
  },

  async recordCourtView(courtId: string): Promise<void> {
    if (!(await signedInUid())) {
      return;
    }
    await logEvent("court_viewed", {
      courtId,
      reportedCount: await currentReport(courtId),
    });
  },

  async recordTrustRating(
    courtId: string,
    rating: number,
    liveCount: number,
  ): Promise<void> {
    await logEvent("trust_rating", { courtId, rating, liveCount });
  },

  async recordTrustSkipped(courtId: string, liveCount: number): Promise<void> {
    await logEvent("trust_skipped", { courtId, liveCount });
  },

  async recordFeedbackSkipped(): Promise<void> {
    await logEvent("feedback_skipped");
  },

  async recordConfirmYes(courtId: string): Promise<void> {
    await logEvent("confirm_yes", { courtId });
  },

  async recordConfirmNo(courtId: string): Promise<void> {
    await logEvent("confirm_no", { courtId });
  },

  async recordNotificationOpened(courtId: string, source: "push" | "banner" | "inbox" = "push", alertId?: string): Promise<void> {
    if (!(await signedInUid())) {
      return;
    }
    await logEvent("notification_opened", { source, courtId, ...(alertId ? { alertId } : {}) });
  },

  async recordPermission(
    type: "location" | "notifications",
    granted: boolean,
  ): Promise<void> {
    await logEvent(type === "location" ? "permission_location" : "permission_notifications", {
      granted,
    });
  },

  async recordOverlapBlocked(
    courtId: string,
    action: "join" | "post",
    dedupeId: string,
  ): Promise<void> {
    const uid = await signedInUid();
    if (!uid) {
      return;
    }
    await recordSessionOnce(
      sessionOverlapBlocks,
      `peachcourt-overlap-${uid}-${action}-${dedupeId}`,
      async () => {
        await addDoc(collection(db, "events"), {
          eventName: "game_overlap_blocked",
          uid,
          courtId,
          action,
          timestamp: Timestamp.now(),
        });
      },
    );
  },
};
