import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

export interface DirectoryAuthUser {
  uid: string;
  email: string | null;
  lastSignInAt: number | null;
}

interface UsersDirectoryDeps {
  db: {
    doc: (path: string) => { get: () => Promise<{ data: () => Record<string, unknown> | undefined }> };
  };
  auth: {
    listUsers: (
      maxResults?: number,
      pageToken?: string,
    ) => Promise<{
      users: Array<{ uid: string; email?: string; metadata?: { lastSignInTime?: string } }>;
      pageToken?: string;
    }>;
  };
}

export async function fetchUsersDirectory(
  uid: string | undefined,
  signInProvider: string | undefined,
  { db, auth }: UsersDirectoryDeps,
): Promise<DirectoryAuthUser[]> {
  if (!uid || signInProvider === "anonymous") {
    throw new HttpsError("unauthenticated", "Sign in required.");
  }
  const teamData = (await db.doc("config/teamAccounts").get()).data();
  const allowed = Array.isArray(teamData?.uids) ? teamData.uids : [];
  if (!allowed.includes(uid)) {
    throw new HttpsError("permission-denied", "Dashboard access required.");
  }

  const accounts: DirectoryAuthUser[] = [];
  let pageToken: string | undefined;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const user of page.users) {
      const lastSignInMs = user.metadata?.lastSignInTime ? Date.parse(user.metadata.lastSignInTime) : NaN;
      accounts.push({
        uid: user.uid,
        email: typeof user.email === "string" && user.email ? user.email : null,
        lastSignInAt: Number.isFinite(lastSignInMs) ? lastSignInMs : null,
      });
    }
    pageToken = page.pageToken;
  } while (pageToken);
  return accounts;
}

export const usersDirectory = onCall({ region: "us-east1" }, async (request) =>
  fetchUsersDirectory(request.auth?.uid, request.auth?.token.firebase.sign_in_provider, {
    db: getFirestore(),
    auth: getAuth(),
  }),
);
