import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../firebase";

const loggedListeners = new Set<string>();

export async function logDashboardFailure(
  type: "sign_in_failed" | "save_failed" | "listener_failed",
  action: string,
  error: unknown,
): Promise<void> {
  const uid = auth.currentUser?.uid ?? null;
  const key = `peachcourt-dashboard-listener-${uid ?? "signed-out"}-${action}`;
  if (type === "listener_failed") {
    if (loggedListeners.has(key)) return;
    try {
      if (sessionStorage.getItem(key)) return;
    } catch {
      loggedListeners.delete(key);
    }
    loggedListeners.add(key);
  }
  const errorCode = typeof error === "object" && error !== null && "code" in error ? error.code : null;
  const code = typeof errorCode === "string" && errorCode ? errorCode.slice(0, 200) : action;
  try {
    await addDoc(collection(db, "clientErrors"), {
      type,
      code,
      screen: window.location.pathname.slice(0, 200),
      device: "Desktop",
      browser: navigator.userAgent.slice(0, 200),
      appVersion: "dashboard",
      message: "",
      uid,
      createdAt: serverTimestamp(),
    });
    if (type === "listener_failed") {
      try {
        sessionStorage.setItem(key, "true");
      } catch {
        return;
      }
    }
  } catch {
    loggedListeners.delete(key);
    console.error("Dashboard error reporting failed", code);
  }
}
