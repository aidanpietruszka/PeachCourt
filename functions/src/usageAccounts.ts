import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

export const usageAccounts = onCall({ region: "us-east1" }, async (request) => {
  if (!request.auth || request.auth.token.firebase.sign_in_provider === "anonymous") {
    throw new HttpsError("unauthenticated", "Sign in required.");
  }
  const uids: unknown = (await getFirestore().doc("config/teamAccounts").get()).data()?.uids;
  const allowed = Array.isArray(uids) ? uids : [];
  if (!allowed.includes(request.auth.uid)) throw new HttpsError("permission-denied", "Dashboard access required.");

  const accounts = [];
  let pageToken: string | undefined;
  do {
    const page = await getAuth().listUsers(1000, pageToken);
    for (const user of page.users) {
      if (allowed.includes(user.uid)) continue;
      const providers = user.providerData.map(({ providerId }) => providerId);
      const method = providers.includes("google.com") ? "google"
        : providers.includes("password") ? "email" : providers.join("+") || "guest";
      const signedUpAt = Date.parse(user.metadata.creationTime);
      accounts.push({ uid: user.uid, signedUpAt: Number.isFinite(signedUpAt) ? signedUpAt : null, method });
    }
    pageToken = page.pageToken;
  } while (pageToken);
  return accounts;
});
