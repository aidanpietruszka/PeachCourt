import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../firebase";

export async function logDashboardFailure(
  type: "sign_in_failed" | "save_failed" | "listener_failed",
  action: string,
  error: unknown,
): Promise<void> {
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
      uid: auth.currentUser?.uid ?? null,
      createdAt: serverTimestamp(),
    });
  } catch {
    console.error("Dashboard error reporting failed", code);
  }
}
