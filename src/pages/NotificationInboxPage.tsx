import { ErrorService } from "../services/ErrorService";
import { EventService } from "../services/EventService";
import {
  IonContent,
  IonPage,
  IonRefresher,
  IonRefresherContent,
  useIonRouter,
  useIonToast,
} from "@ionic/react";
import { useAuth } from "../hooks/useAuth";
import { useAlerts } from "../hooks/useAlerts";
import { AlertService, type Alert, type AlertType } from "../services/AlertService";
import LiveErrorBanner from "../components/LiveErrorBanner";
import type { Timestamp } from "firebase/firestore";
import "./NotificationInboxPage.css";

function formatAlertTime(createdAt: Timestamp | undefined, now: Date): string {
  if (!createdAt) return "";
  const d = createdAt.toDate();
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (isToday) {
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  const daysDiff = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  if (daysDiff < 7) {
    return d.toLocaleDateString([], { weekday: "short" });
  }
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

import { alertTitle, alertBody } from "../utils/alertText";

type IconConfig = { bg: string; color: string; symbol: string };

function alertIcon(type: AlertType): IconConfig {
  switch (type) {
    case "new_game":
      return { bg: "#e3f5ef", color: "#0d9677", symbol: "+" };
    case "game_reminder":
      return { bg: "#fdf3e1", color: "#c07c10", symbol: "⏰" };
    case "new_message":
      return { bg: "#e3f5ef", color: "#0d9677", symbol: "💬" };
    case "player_joined":
      return { bg: "#e8f0fe", color: "#1a73e8", symbol: "→" };
    case "player_left":
      return { bg: "#f2f2f7", color: "#8a8a8e", symbol: "←" };
    case "player_removed":
      return { bg: "#fde8e8", color: "#c0392b", symbol: "✕" };
    case "host_transferred":
      return { bg: "#e3f5ef", color: "#0d9677", symbol: "★" };
    case "game_deleted":
      return { bg: "#fde8e8", color: "#c0392b", symbol: "✕" };
  }
}

function isToday(d: Date, now: Date): boolean {
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

const NotificationInboxPage: React.FC = () => {
  const ionRouter = useIonRouter();
  const [presentToast] = useIonToast();
  const { user } = useAuth();
  const { alerts, unreadCount, error, retry } = useAlerts(user?.uid ?? null);
  const now = new Date();

  const todayAlerts = alerts.filter(
    (a) => a.createdAt && isToday(a.createdAt.toDate(), now),
  );
  const earlierAlerts = alerts.filter(
    (a) => !a.createdAt || !isToday(a.createdAt.toDate(), now),
  );

  const handleMarkAllRead = () => {
    const unread = alerts.filter((a) => !a.read);
    void AlertService.markAllRead(unread).catch((err: unknown) => {
      void ErrorService.logSaveFailed("mark_all_read", err);
    });
  };

  const handleRowTap = (a: Alert) => {
    void EventService.recordNotificationOpened(a.gameCourtId ?? "", "inbox", a.id).catch((error: unknown) => {
      void ErrorService.logSaveFailed("notification_opened", error);
      void presentToast({
        message: "Couldn't save notification activity. Check your connection and try again.",
        duration: 4000,
      });
    });
    void AlertService.markRead(a.id).catch((err: unknown) => {
      void ErrorService.logSaveFailed("mark_alert_read", err);
    });
    if (a.type === "new_message" && a.gameId) {
      ionRouter.push(`/chats/${a.gameId}`, "forward");
    } else if (a.gameCourtId) {
      ionRouter.push(`/courts/${a.gameCourtId}?src=inbox`, "forward");
    }
  };

  return (
    <IonPage>
      <IonContent>
        <IonRefresher slot="fixed" onIonRefresh={(e) => { retry(); void e.detail.complete(); }}>
          <IonRefresherContent />
        </IonRefresher>
        <div className="inbox">
          <div className="inbox__header">
            <button
              type="button"
              className="inbox__back"
              onClick={() => ionRouter.goBack()}
              aria-label="Back"
            >
              <svg width="10" height="16" viewBox="0 0 10 16" fill="none" aria-hidden="true">
                <path
                  d="M9 1L1 8L9 15"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Back
            </button>
            {unreadCount > 0 && (
              <button
                type="button"
                className="inbox__mark-all"
                onClick={handleMarkAllRead}
              >
                Mark all read
              </button>
            )}
          </div>

          <h1 className="inbox__title">Notifications</h1>

          {error && (
            <LiveErrorBanner message="Couldn't load. Pull down to try again." />
          )}

          {!error && alerts.length === 0 && (
            <div className="inbox__empty">
              <p className="inbox__empty-title">No notifications yet</p>
              <p className="inbox__empty-sub">
                New games, changes to your games and reminders show up here.
              </p>
            </div>
          )}

          {todayAlerts.length > 0 && (
            <section>
              <p className="inbox__section-label">Today</p>
              <div className="inbox__group">
                {todayAlerts.map((a) => (
                  <AlertRow
                    key={a.id}
                    alert={a}
                    now={now}
                    onTap={handleRowTap}
                  />
                ))}
              </div>
            </section>
          )}

          {earlierAlerts.length > 0 && (
            <section>
              <p className="inbox__section-label">Earlier</p>
              <div className="inbox__group">
                {earlierAlerts.map((a) => (
                  <AlertRow
                    key={a.id}
                    alert={a}
                    now={now}
                    onTap={handleRowTap}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      </IonContent>
    </IonPage>
  );
};

function AlertRow({
  alert: a,
  now,
  onTap,
}: {
  alert: Alert;
  now: Date;
  onTap: (a: Alert) => void;
}) {
  const icon = alertIcon(a.type);
  const timeStr = formatAlertTime(a.createdAt, now);
  return (
    <button
      type="button"
      className={`inbox__row ${a.read ? "inbox__row--read" : "inbox__row--unread"}`}
      onClick={() => onTap(a)}
    >
      <div
        className="inbox__icon"
        style={{ background: icon.bg, color: icon.color }}
        aria-hidden="true"
      >
        {icon.symbol}
      </div>
      <div className="inbox__row-body">
        <p className={`inbox__row-title ${a.read ? "" : "inbox__row-title--unread"}`}>
          {alertTitle(a)}
        </p>
        <p className="inbox__row-sub">{alertBody(a)}</p>
      </div>
      <div className="inbox__row-meta">
        <p className={`inbox__row-time ${a.read ? "inbox__row-time--read" : "inbox__row-time--unread"}`}>
          {timeStr}
        </p>
        {!a.read && <span className="inbox__dot" aria-hidden="true" />}
      </div>
    </button>
  );
}

export default NotificationInboxPage;
