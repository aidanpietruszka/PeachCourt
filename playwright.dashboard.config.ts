import { defineConfig, devices } from "@playwright/test";

const DASH_PORT = process.env.E2E_DASH_PORT ?? "5185";
const HOSTING_URL = process.env.E2E_DASH_HOSTING_URL;
const DASH_URL = HOSTING_URL ?? `http://127.0.0.1:${DASH_PORT}`;

const playerPort = process.env.E2E_APP_PORT ?? "5174";
const firebaseEnv = {
  VITE_USE_EMULATORS: "true",
  VITE_FIREBASE_API_KEY: "demo-key",
  VITE_FIREBASE_AUTH_DOMAIN: "127.0.0.1",
  VITE_FIREBASE_PROJECT_ID: "demo-peachcourt",
  VITE_FIREBASE_STORAGE_BUCKET: "",
  VITE_FIREBASE_MESSAGING_SENDER_ID: "",
  VITE_FIREBASE_APP_ID: "demo-app",
  VITE_EMU_AUTH_PORT: process.env.E2E_AUTH_PORT ?? "9099",
  VITE_EMU_FIRESTORE_PORT: process.env.E2E_FIRESTORE_PORT ?? "8080",
  VITE_EMU_FUNCTIONS_PORT: process.env.E2E_FUNCTIONS_PORT ?? "5001",
};

export default defineConfig({
  testDir: "tests/e2e/dashboard",
  fullyParallel: false,
  workers: 1,
  retries: 2,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: {
    baseURL: DASH_URL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "Dashboard",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: HOSTING_URL ? undefined : [
    {
      command: `npm --prefix dashboard run dev -- --host 127.0.0.1 --port ${DASH_PORT} --strictPort`,
      url: DASH_URL,
      reuseExistingServer: false,
      timeout: 120_000,
      env: firebaseEnv,
    },
    {
      command: `vite --host 127.0.0.1 --port ${playerPort} --strictPort`,
      url: `http://127.0.0.1:${playerPort}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: firebaseEnv,
    },
  ],
});
