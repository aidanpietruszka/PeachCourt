import { ErrorService } from "../services/ErrorService";
import { EventService } from "../services/EventService";
import { useEffect, useRef, useState } from "react";
import "./TabsLayout.css";
import {
  IonRouterOutlet,
  IonTabBar,
  IonTabButton,
  IonTabs,
  IonLabel,
  useIonRouter,
  useIonToast,
} from "@ionic/react";
import { Route } from "react-router-dom";
import {
  ActivityTabIcon,
  ChatsTabIcon,
  CourtsTabIcon,
  ProfileTabIcon,
} from "./TabBarIcons";
import CourtsPage from "../pages/CourtsPage";
import ProfilePage from "../pages/ProfilePage";
import ChatsPage from "../pages/ChatsPage";
import MyActivityPage from "../pages/MyActivityPage";
import ProtectedRoute from "./ProtectedRoute";
import { useAuth } from "../hooks/useAuth";
import { useFlags } from "../hooks/useFlags";
import { useAlerts } from "../hooks/useAlerts";
import { useChatList } from "../hooks/useChatList";
import { AlertService, type Alert } from "../services/AlertService";
import type { Timestamp } from "firebase/firestore";

import { alertTitle as alertBannerTitle, alertBody as alertBannerBody } from "../utils/alertText";

const TabsLayout: React.FC = () => {
  const ionRouter = useIonRouter();
  const [presentToast] = useIonToast();
  const { user } = useAuth();
  const flags = useFlags();
  const { alerts } = useAlerts(user?.uid ?? null);
  const { unreadChatCount } = useChatList(user?.uid ?? null);
  const [bannerAlert, setBannerAlert] = useState<Alert | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerCutoffRef = useRef<number>(Date.now());

  useEffect(() => {
    const cutoff = bannerCutoffRef.current;
    const newest = alerts.find((a) => {
      const ts = a.createdAt as Timestamp | undefined;
      if (!ts) return false;
      return ts.toMillis() > cutoff && !a.read;
    });
    if (!newest) return;
    setBannerAlert(newest);
    bannerCutoffRef.current = newest.createdAt.toMillis();
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => setBannerAlert(null), 6_000);
  }, [alerts]);

  const dismissBanner = () => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    setBannerAlert(null);
  };

  const handleBannerView = () => {
    if (!bannerAlert) return;
    void EventService.recordNotificationOpened(bannerAlert.gameCourtId ?? "", "banner", bannerAlert.id).catch((error: unknown) => {
      void ErrorService.logSaveFailed("notification_opened", error);
      void presentToast({
        message: "Couldn't save notification activity. Check your connection and try again.",
        duration: 4000,
      });
    });
    void AlertService.markRead(bannerAlert.id).catch((err: unknown) => {
      void ErrorService.logSaveFailed("mark_alert_read", err);
    });
    if (bannerAlert.type === "new_message" && bannerAlert.gameId) {
      ionRouter.push(`/chats/${bannerAlert.gameId}`, "forward");
    } else if (bannerAlert.gameCourtId) {
      ionRouter.push(`/courts/${bannerAlert.gameCourtId}?src=banner`, "forward");
    }
    dismissBanner();
  };

  return (
    <>
      {bannerAlert && (
        <div className="alert-banner" role="status" aria-live="polite">
          <span className="alert-banner__dot" aria-hidden="true" />
          <div className="alert-banner__body">
            <p className="alert-banner__title">{alertBannerTitle(bannerAlert)}</p>
            <p className="alert-banner__sub">{alertBannerBody(bannerAlert)}</p>
          </div>
          <button
            type="button"
            className="alert-banner__view"
            onClick={handleBannerView}
          >
            View
          </button>
        </div>
      )}
      <IonTabs>
        <IonRouterOutlet>
          <Route
            path="/profile"
            element={
              <ProtectedRoute>
                <ProfilePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/courts"
            element={
              <ProtectedRoute>
                <CourtsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/activity"
            element={
              <ProtectedRoute>
                <MyActivityPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/chats"
            element={
              <ProtectedRoute>
                <ChatsPage />
              </ProtectedRoute>
            }
          />
        </IonRouterOutlet>
        <IonTabBar slot="bottom">
          <IonTabButton tab="profile" href="/profile">
            <ProfileTabIcon />
            <IonLabel>Profile</IonLabel>
          </IonTabButton>
          <IonTabButton tab="courts" href="/courts">
            <CourtsTabIcon />
            <IonLabel>Courts</IonLabel>
          </IonTabButton>
          <IonTabButton tab="activity" href="/activity">
            <ActivityTabIcon />
            <IonLabel>My Activity</IonLabel>
          </IonTabButton>
          {flags.gameChat && (
            <IonTabButton tab="chats" href="/chats">
              <ChatsTabIcon />
              <IonLabel>Chats</IonLabel>
              {unreadChatCount > 0 && (
                <span className="tab-badge" aria-label={`${unreadChatCount} unread`}>
                  {unreadChatCount}
                </span>
              )}
            </IonTabButton>
          )}
        </IonTabBar>
      </IonTabs>
    </>
  );
};

export default TabsLayout;
