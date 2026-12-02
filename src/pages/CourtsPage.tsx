import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  IonButton,
  IonContent,
  IonItem,
  IonLabel,
  IonList,
  IonPage,
  IonSegment,
  IonSegmentButton,
  useIonRouter,
  useIonViewWillEnter,
  IonToast,
  IonRefresher,
  IonRefresherContent,
} from "@ionic/react";
import { useAlerts } from "../hooks/useAlerts";
import NotificationBell from "../components/NotificationBell";
import LiveErrorBanner from "../components/LiveErrorBanner";
import { Geolocation } from "@capacitor/geolocation";
import CourtMap, { CourtMapItem } from "../components/CourtMap";
import { useAuth } from "../hooks/useAuth";
import { useLiveCourtData } from "../hooks/useLiveCourtData";
import { useListenerError } from "../hooks/useListenerError";
import { logout } from "../services/auth";
import { CheckinService, type ActiveCheckIn } from "../services/CheckinService";
import { CourtService } from "../services/CourtService";
import { ErrorService } from "../services/ErrorService";
import { UserService } from "../services/UserService";
import type { UserProfile } from "../types/types";
import type { Court, Sport } from "../types/types";
import CourtFilterSheet from "../components/CourtFilterSheet";
import { useCourtFilters } from "../hooks/useCourtFilters";
import {
  activeFilterChips,
  buildRows,
  clearFilters,
  searchRows,
} from "../utils/courtFilters";
import { courtSummary } from "../utils/courts";
import {
  shouldShowGameAlertsCard,
  type NotifPermission,
} from "../utils/notifications";
import { MessagingService } from "../services/messaging";
import { formatDistance } from "../utils/geo";
import { CROWD_RANGES, displayRange } from "../utils/crowdRange";
import { playerMessage } from "../utils/playerMessage";
import { distanceBetweenMeters } from "../utils/geo";
import { EventService } from "../services/EventService";
import { useFlags } from "../hooks/useFlags";
import "./CourtsPage.css";

const AUTO_RADIUS_M = 100;
const AUTO_NEAR_MS = import.meta.env.VITE_AUTO_NEAR_MS
  ? Number(import.meta.env.VITE_AUTO_NEAR_MS)
  : 3 * 60 * 1000;
const AUTO_AWAY_MS = import.meta.env.VITE_AUTO_AWAY_MS
  ? Number(import.meta.env.VITE_AUTO_AWAY_MS)
  : 5 * 60 * 1000;
const AUTO_INTERVAL_MS = import.meta.env.VITE_AUTO_INTERVAL_MS
  ? Number(import.meta.env.VITE_AUTO_INTERVAL_MS)
  : 10_000;

const CourtsPage: React.FC = () => {
  const ionRouter = useIonRouter();
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const { unreadCount } = useAlerts(uid);
  const flags = useFlags();
  const [sport, setSport] = useState<Sport>("tennis");
  const [courts, setCourts] = useState<Court[]>([]);
  const [userLocation, setUserLocation] = useState<[number, number] | null>(
    null,
  );
  const [activeCheckIn, setActiveCheckIn] = useState<ActiveCheckIn | null>(
    null,
  );
  const [isBusy, setIsBusy] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [autoBannerCourtId, setAutoBannerCourtId] = useState<string | null>(null);
  const nearRef = useRef<{ courtId: string; since: number } | null>(null);
  const awaySinceRef = useRef<number | null>(null);
  const [filters, changeFilters] = useCourtFilters();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [centerSerial, setCenterSerial] = useState(1);
  useIonViewWillEnter(() => setCenterSerial((s) => s + 1));
  const [toastMessage, setToastMessage] = useState("");
  const gotLocation = useRef(false);
  const { activity, error: countsError, retry: retryCounts } = useLiveCourtData();
  const courtsList = useListenerError("courts-list");
  const refreshLiveData = () => {
    courtsList.retry();
    retryCounts();
  };
  const [notifPermission, setNotifPermission] = useState<NotifPermission>(() =>
    typeof window !== "undefined" && "Notification" in window
      ? (Notification.permission as NotifPermission)
      : "denied",
  );

  const handleTurnOnAlerts = async () => {
    if (!("Notification" in window)) return;
    const result = await Notification.requestPermission();
    setNotifPermission(result as NotifPermission);
    if (!uid) return;
    const granted = result === "granted";
    void UserService.saveSettings(uid, {
      notificationsEnabled: granted,
    }).then(
      () => {
        void EventService.recordPermission("notifications", granted).catch(
          () => undefined,
        );
      },
      () => undefined,
    );
    if (granted) void MessagingService.enable(uid).catch(() => undefined);
  };

  const handleNotNowAlerts = () => {
    if (!uid) return;
    setProfile((prev) =>
      prev ? { ...prev, gameAlertsCardDismissed: true } : prev,
    );
    void UserService.saveSettings(uid, {
      gameAlertsCardDismissed: true,
    }).catch(() => undefined);
  };

  useEffect(() => {
    return CourtService.subscribeToCourts(setCourts, courtsList.handleError);
  }, [courtsList.retryKey, courtsList.handleError]);

  useEffect(() => {
    if (!uid) {
      setActiveCheckIn(null);
      return;
    }
    return CheckinService.subscribeToActiveCheckIn(
      uid,
      setActiveCheckIn,
      (error) => void ErrorService.logListener("courts-active-checkin", error),
    );
  }, [uid]);

  useEffect(() => {
    if (!uid) {
      setProfile(null);
      return;
    }
    return UserService.subscribeToProfile(uid, setProfile, (error) =>
      void ErrorService.logListener("courts-profile", error),
    );
  }, [uid]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let isDisposed = false;
    let watchId: string | undefined;

    void Geolocation.watchPosition(
      {
        enableHighAccuracy: true,
        maximumAge: 5_000,
        timeout: 15_000,
        minimumUpdateInterval: 5_000,
      },
      (position, error) => {
        if (error) {
          console.warn("Unable to update device location", error);
          return;
        }

        if (position && !isDisposed) {
          gotLocation.current = true;
          setUserLocation([
            position.coords.latitude,
            position.coords.longitude,
          ]);
        }
      },
    )
      .then((id) => {
        if (isDisposed) {
          void Geolocation.clearWatch({ id }).catch((error: unknown) => {
            console.error("Unable to stop the location watcher", error);
          });
        } else {
          watchId = id;
        }
      })
      .catch((error: unknown) => {
        console.error("Unable to start device location updates", error);
      });

    return () => {
      isDisposed = true;
      if (watchId) {
        void Geolocation.clearWatch({ id: watchId }).catch((error: unknown) => {
          console.error("Unable to stop the location watcher", error);
        });
      }
    };
  }, []);

  const autoEnabled = !!(flags.autoCheckin && profile?.autoCheckin && profile?.locationEnabled);

  const showGameAlertsCard =
    profile != null &&
    shouldShowGameAlertsCard({
      hasNotification: typeof window !== "undefined" && "Notification" in window,
      isIPhone: /iPhone|iPad|iPod/.test(navigator.userAgent),
      isStandalone:
        (navigator as { standalone?: boolean }).standalone === true ||
        window.matchMedia("(display-mode: standalone)").matches,
      permission: notifPermission,
      notificationsEnabled: profile.notificationsEnabled,
      dismissed: profile.gameAlertsCardDismissed,
    });

  useEffect(() => {
    if (!autoEnabled || !userLocation) {
      nearRef.current = null;
      return;
    }
    const nearbyCourts = courts.filter(
      (c) =>
        distanceBetweenMeters(userLocation[0], userLocation[1], c.latitude, c.longitude) <=
        AUTO_RADIUS_M,
    );
    if (nearbyCourts.length === 1) {
      const courtId = nearbyCourts[0].id;
      if (nearRef.current?.courtId !== courtId) {
        nearRef.current = { courtId, since: Date.now() };
      }
    } else {
      nearRef.current = null;
    }
  }, [autoEnabled, userLocation, courts]);

  useEffect(() => {
    if (!autoEnabled || !activeCheckIn || activeCheckIn.method !== "auto" || !userLocation) {
      awaySinceRef.current = null;
      return;
    }
    const checkedInCourt = courts.find((c) => c.id === activeCheckIn.courtId);
    if (!checkedInCourt) return;
    const dist = distanceBetweenMeters(
      userLocation[0],
      userLocation[1],
      checkedInCourt.latitude,
      checkedInCourt.longitude,
    );
    if (dist > AUTO_RADIUS_M) {
      if (awaySinceRef.current === null) awaySinceRef.current = Date.now();
    } else {
      awaySinceRef.current = null;
    }
  }, [autoEnabled, activeCheckIn, userLocation, courts]);

  useEffect(() => {
    if (!autoEnabled) return;
    const tick = () => {
      const n = Date.now();
      if (
        activeCheckIn?.method === "auto" &&
        awaySinceRef.current !== null &&
        n - awaySinceRef.current >= AUTO_AWAY_MS
      ) {
        awaySinceRef.current = null;
        void CheckinService.checkOut().catch((error: unknown) => {
          void ErrorService.logSaveFailed("auto_check_out", error);
        });
        return;
      }
      if (!activeCheckIn && nearRef.current && n - nearRef.current.since >= AUTO_NEAR_MS) {
        const { courtId } = nearRef.current;
        nearRef.current = null;
        const court = courts.find((c) => c.id === courtId);
        const dist =
          court && userLocation
            ? distanceBetweenMeters(
                userLocation[0],
                userLocation[1],
                court.latitude,
                court.longitude,
              )
            : null;
        void CheckinService.autoCheckIn(courtId, dist)
          .then(() => setAutoBannerCourtId(courtId))
          .catch((error: unknown) => {
            void ErrorService.logSaveFailed("auto_check_in", error);
          });
      }
    };
    const timer = window.setInterval(tick, AUTO_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [autoEnabled, activeCheckIn, courts, userLocation]);

  const dismissAutoBanner = useCallback(() => setAutoBannerCourtId(null), []);

  const handleBannerRange = useCallback(
    (playerCount: number) => {
      const cid = autoBannerCourtId;
      dismissAutoBanner();
      if (!cid) return;
      void CheckinService.updateCount(cid, playerCount).catch((error: unknown) => {
        void ErrorService.logSaveFailed("update_count", error);
        setToastMessage(
          playerMessage(
            "Couldn't update the count. Check your connection and try again.",
            error,
          ),
        );
      });
      void EventService.recordConfirmYes(cid).catch(() => null);
    },
    [autoBannerCourtId, dismissAutoBanner],
  );

  const handleWrongCourt = useCallback(() => {
    const cid = autoBannerCourtId;
    dismissAutoBanner();
    void CheckinService.checkOut().catch((error: unknown) => {
      void ErrorService.logSaveFailed("check_out", error);
      setToastMessage(
        playerMessage(
          "Couldn't check out. Check your connection and try again.",
          error,
        ),
      );
    });
    if (cid) void EventService.recordConfirmNo(cid).catch(() => null);
  }, [autoBannerCourtId, dismissAutoBanner]);

  const hasLocation = userLocation !== null;
  const isSearching = searchText.length > 0;
  const rows = useMemo(
    () => buildRows(courts, sport, filters, activity, userLocation, now),
    [courts, sport, filters, activity, userLocation, now],
  );
  const visibleRows = useMemo(
    () => (isSearching ? searchRows(rows, searchText) : rows),
    [isSearching, rows, searchText],
  );
  const chips = activeFilterChips(filters, hasLocation);
  const sportName = sport === "tennis" ? "tennis" : "pickleball";

  const items: CourtMapItem[] = visibleRows.map(({ court, reported, openGames }) => ({
    court,
    reported,
    openGames,
  }));

  const checkedInCourt = activeCheckIn
    ? courts.find((court) => court.id === activeCheckIn.courtId)
    : undefined;

  const handleCheckOut = async () => {
    setIsBusy(true);
    try {
      await CheckinService.checkOut();
      setToastMessage("You're checked out.");
    } catch (error) {
      void ErrorService.logSaveFailed("check_out", error);
      setToastMessage(
        playerMessage(
          "Couldn't check out. Check your connection and try again.",
          error,
        ),
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
      ionRouter.push("/login", "root", "replace");
    } catch (error) {
      void ErrorService.logSaveFailed("log_out", error);
      setToastMessage(
        "Couldn't log out. Check your connection and try again.",
      );
    }
  };

  return (
    <IonPage>
      <IonContent>
        <IonRefresher slot="fixed" onIonRefresh={(e) => { refreshLiveData(); void e.detail.complete(); }}>
          <IonRefresherContent />
        </IonRefresher>
        <div className="courts-page">
          <div className="pc-screen courts-page__header">
            <div className="courts-page__title-row">
              <h1 className="pc-title">Courts near you</h1>
              <div className="courts-page__header-actions">
                <NotificationBell
                  unreadCount={unreadCount}
                  onClick={() => ionRouter.push("/notifications", "forward")}
                />
                <IonButton
                  fill="clear"
                  size="small"
                  onClick={() => void handleLogout()}
                >
                  Log out
                </IonButton>
              </div>
            </div>

            <div className="courts-page__search-row">
              <div className="courts-page__search-bar">
                <svg
                  className="courts-page__search-icon"
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle
                    cx="6.5"
                    cy="6.5"
                    r="5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                  <line
                    x1="10.5"
                    y1="10.5"
                    x2="14.5"
                    y2="14.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
                <input
                  type="search"
                  className="courts-page__search-input"
                  placeholder="Search courts"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  aria-label="Search courts"
                />
                {isSearching && (
                  <button
                    type="button"
                    className="courts-page__search-clear"
                    aria-label="Clear search"
                    onClick={() => setSearchText("")}
                  >
                    ×
                  </button>
                )}
              </div>
              {isSearching && (
                <button
                  type="button"
                  className="courts-page__search-cancel"
                  onClick={() => setSearchText("")}
                >
                  Cancel
                </button>
              )}
            </div>

            {autoBannerCourtId && (
              <div className="auto-banner">
                <p className="auto-banner__title">
                  {`You're checked in at ${courts.find((c) => c.id === autoBannerCourtId)?.name ?? "a court"}`}
                </p>
                <p className="auto-banner__subtitle">
                  Checked in automatically. How many players are here?
                </p>
                <div className="auto-banner__chips">
                  {CROWD_RANGES.map(({ min, label, countText }) => (
                    <button
                      key={min}
                      type="button"
                      className="auto-banner__chip"
                      onClick={() => handleBannerRange(min)}
                    >
                      {min === 1 ? label : countText}
                    </button>
                  ))}
                </div>
                <div className="auto-banner__actions">
                  <button
                    type="button"
                    className="auto-banner__btn auto-banner__btn--secondary"
                    onClick={handleWrongCourt}
                  >
                    Wrong court
                  </button>
                  <button
                    type="button"
                    className="auto-banner__btn auto-banner__btn--outline"
                    onClick={dismissAutoBanner}
                  >
                    Skip
                  </button>
                </div>
                <p className="auto-banner__privacy">
                  Location isn't stored — only your distance from this court.
                </p>
              </div>
            )}

            {activeCheckIn && (
              <div className="courts-page__checked-in">
                <span>Checked in at {checkedInCourt?.name ?? "a court"}</span>
                <IonButton
                  size="small"
                  fill="outline"
                  disabled={isBusy}
                  onClick={() => void handleCheckOut()}
                >
                  Check out
                </IonButton>
              </div>
            )}

            {!isSearching && (
              <IonSegment
                value={sport}
                onIonChange={(event) => setSport(event.detail.value as Sport)}
                className="courts-page__segment"
              >
                <IonSegmentButton value="pickleball">
                  <IonLabel>Pickleball</IonLabel>
                </IonSegmentButton>
                <IonSegmentButton value="tennis">
                  <IonLabel>Tennis</IonLabel>
                </IonSegmentButton>
              </IonSegment>
            )}

            {!isSearching && showGameAlertsCard && (
              <div className="game-alerts-card">
                <p className="game-alerts-card__title">Turn on game alerts</p>
                <p className="game-alerts-card__subtitle">
                  Get a notification when someone posts a game for your sport and
                  skill.
                </p>
                <div className="game-alerts-card__actions">
                  <button
                    type="button"
                    className="game-alerts-card__turn-on"
                    onClick={() => void handleTurnOnAlerts()}
                  >
                    Turn on
                  </button>
                  <button
                    type="button"
                    className="game-alerts-card__not-now"
                    onClick={handleNotNowAlerts}
                  >
                    Not now
                  </button>
                </div>
              </div>
            )}
          </div>

          {courtsList.errored ? (
            <LiveErrorBanner message="Courts couldn't load. Pull down to try again." />
          ) : countsError ? (
            <LiveErrorBanner message="Live counts couldn't load. Pull down to try again." />
          ) : null}

          {!isSearching && (
            <div className="courts-page__map">
              <CourtMap
                items={items}
                userLocation={userLocation}
                fitToItems={chips.length > 0}
                centerSerial={centerSerial}
              />
            </div>
          )}

          <section
            className="courts-page__list"
            aria-labelledby="nearby-courts-heading"
          >
            <div className="courts-page__list-header">
              <h2 id="nearby-courts-heading" className="pc-section-heading">
                {isSearching
                  ? `${visibleRows.length} ${visibleRows.length === 1 ? "result" : "results"}`
                  : chips.length > 0
                    ? `${rows.length} of ${courts.length} courts`
                    : `${rows.length} ${sportName} ${rows.length === 1 ? "court" : "courts"}`}
              </h2>
              {!isSearching && (
                <div className="courts-page__list-actions">
                  {chips.length > 0 && (
                    <button
                      type="button"
                      className="courts-page__link"
                      onClick={() => changeFilters(clearFilters)}
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    className={`courts-chip courts-chip--filter${chips.length > 0 ? " courts-chip--on" : ""}`}
                    onClick={() => setSheetOpen(true)}
                  >
                    {chips.length > 0
                      ? `Filter courts · ${chips.length}`
                      : "Filter courts"}
                  </button>
                </div>
              )}
            </div>
            {!isSearching && !userLocation && (
              <p className="courts-page__location-note">
                Allow location access to sort courts by distance.
              </p>
            )}
            {!isSearching && rows.length === 0 && chips.length > 0 && (
              <div className="courts-page__empty">
                <p>No courts match</p>
                <IonButton
                  size="small"
                  fill="outline"
                  onClick={() => changeFilters(clearFilters)}
                >
                  Clear filters
                </IonButton>
              </div>
            )}
            {!courtsList.errored && (
            <IonList inset>
              {visibleRows.map(({ court, reported, openGames, distance }) => (
                <IonItem
                  key={court.id}
                  button
                  detail
                  routerLink={`/courts/${court.id}`}
                  routerDirection="forward"
                >
                  <IonLabel>
                    <h3>{court.name}</h3>
                    <p>
                      {distance === null
                        ? ""
                        : `${formatDistance(distance)} · `}
                      {courtSummary(court)}
                    </p>
                    <p>{court.address}</p>
                  </IonLabel>
                  <div className="courts-page__live" slot="end">
                    <span
                      className={
                        !countsError && reported !== null
                          ? "courts-page__activity courts-page__activity--active"
                          : "courts-page__activity"
                      }
                    >
                      {countsError
                        ? "—"
                        : reported === null
                          ? "No reports"
                          : displayRange(reported)}
                    </span>
                    {countsError ? (
                      <span className="courts-page__games">—</span>
                    ) : (
                      openGames > 0 && (
                        <span className="courts-page__games">
                          {`${openGames} open ${openGames === 1 ? "game" : "games"}`}
                        </span>
                      )
                    )}
                  </div>
                </IonItem>
              ))}
            </IonList>
            )}
          </section>
        </div>
      </IonContent>
      <CourtFilterSheet
        isOpen={sheetOpen}
        filters={filters}
        resultCount={rows.length}
        hasLocation={hasLocation}
        onChange={changeFilters}
        onClose={() => setSheetOpen(false)}
      />
      <IonToast
        isOpen={toastMessage.length > 0}
        message={toastMessage}
        duration={4000}
        onDidDismiss={() => setToastMessage("")}
      />
    </IonPage>
  );
};

export default CourtsPage;
