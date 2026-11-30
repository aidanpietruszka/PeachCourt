import { expect, test } from "@playwright/test";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInAnonymously, signInWithEmailAndPassword, signOut } from "firebase/auth";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";
import { createAuthUser, resetDashboardData, seedTeamAccountsForDashboard } from "./support";

test("usage accounts requires a team account and returns only the export fields", async () => {
  await resetDashboardData();
  const member = await createAuthUser("ops@test.com", "password123");
  const player = await createAuthUser("player@test.com", "password123");
  await seedTeamAccountsForDashboard([member]);
  const app = initializeApp({ projectId: "demo-peachcourt", apiKey: "demo-key" }, "usage-accounts-test");
  try {
    const auth = getAuth(app);
    connectAuthEmulator(auth, `http://127.0.0.1:${process.env.E2E_AUTH_PORT ?? "9099"}`);
    const functions = getFunctions(app, "us-east1");
    connectFunctionsEmulator(functions, "127.0.0.1", Number(process.env.E2E_FUNCTIONS_PORT ?? "5001"));
    const accounts = httpsCallable(functions, "usageAccounts");

    await expect(accounts()).rejects.toMatchObject({ code: "functions/unauthenticated" });
    const anonymous = await signInAnonymously(auth);
    await expect(accounts()).rejects.toMatchObject({ code: "functions/unauthenticated" });
    await anonymous.user.delete();
    await signOut(auth);
    await signInWithEmailAndPassword(auth, "player@test.com", "password123");
    await expect(accounts()).rejects.toMatchObject({ code: "functions/permission-denied" });
    await signInWithEmailAndPassword(auth, "ops@test.com", "password123");
    expect((await accounts()).data).toEqual([
      { uid: player, method: "email", signedUpAt: expect.any(Number) },
    ]);
  } finally {
    await deleteApp(app);
  }
});
