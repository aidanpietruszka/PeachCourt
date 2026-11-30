import { connectFunctionsEmulator, getFunctions } from "firebase/functions";
import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";

const app = initializeApp({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
});

export const auth = getAuth(app);
export const db = getFirestore(app);
export const functions = getFunctions(app, "us-east1");

if (import.meta.env.VITE_USE_EMULATORS === "true") {
  connectFunctionsEmulator(functions, "127.0.0.1", Number(import.meta.env.VITE_EMU_FUNCTIONS_PORT ?? "5001"));
  connectAuthEmulator(
    auth,
    `http://127.0.0.1:${import.meta.env.VITE_EMU_AUTH_PORT ?? "9099"}`,
    { disableWarnings: true },
  );
  connectFirestoreEmulator(
    db,
    "127.0.0.1",
    Number(import.meta.env.VITE_EMU_FIRESTORE_PORT ?? "8080"),
  );
}
