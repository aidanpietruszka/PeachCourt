const PROJECT_ID = "demo-peachcourt";
const FIRESTORE = `http://127.0.0.1:${process.env.E2E_FIRESTORE_PORT ?? "8080"}`;
const DOCUMENTS = `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const AUTH = `http://127.0.0.1:${process.env.E2E_AUTH_PORT ?? "9099"}`;

export async function createAuthUser(
  email: string,
  password: string,
  createdAt?: Date,
): Promise<string> {
  const response = await fetch(
    `${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer owner",
      },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  const body = (await response.json()) as {
    localId?: string;
    error?: { message: string };
  };
  if (!body.localId) {
    throw new Error(
      `createAuthUser failed: ${JSON.stringify(body.error ?? body)}`,
    );
  }
  if (createdAt) {
    const update = await fetch(
      `${AUTH}/identitytoolkit.googleapis.com/v1/accounts:update?key=fake-key`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer owner",
        },
        body: JSON.stringify({
          localId: body.localId,
          createdAt: String(createdAt.getTime()),
        }),
      },
    );
    if (!update.ok) {
      throw new Error(`createAuthUser set createdAt failed: ${update.status}`);
    }
  }
  return body.localId;
}

export async function resetDashboardData() {
  const firestore = await fetch(
    `${FIRESTORE}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: "DELETE" },
  );
  const auth = await fetch(`${AUTH}/emulator/v1/projects/${PROJECT_ID}/accounts`, {
    method: "DELETE",
  });
  if (!firestore.ok || !auth.ok) {
    throw new Error(`Dashboard reset failed: Firestore ${firestore.status}, Auth ${auth.status}`);
  }
}

export async function seedTeamAccountsForDashboard(uids: string[]) {
  const response = await fetch(
    `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/config?documentId=teamAccounts`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer owner",
      },
      body: JSON.stringify({
        fields: {
          uids: { arrayValue: { values: uids.map((u) => ({ stringValue: u })) } },
        },
      }),
    },
  );
  if (!response.ok) {
    const patch = await fetch(
      `${FIRESTORE}/v1/projects/${PROJECT_ID}/databases/(default)/documents/config/teamAccounts?updateMask.fieldPaths=uids`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer owner",
        },
        body: JSON.stringify({
          fields: {
            uids: { arrayValue: { values: uids.map((u) => ({ stringValue: u })) } },
          },
        }),
      },
    );
    if (!patch.ok) {
      throw new Error(`seedTeamAccounts failed: ${patch.status}`);
    }
  }
}

export async function removeTeamAccountsDocument() {
  const response = await fetch(`${DOCUMENTS}/config/teamAccounts`, {
    method: "DELETE",
    headers: { Authorization: "Bearer owner" },
  });
  if (!response.ok) throw new Error(`Team accounts removal failed: ${response.status}`);
}

export async function dashboardErrors() {
  const response = await fetch(`${DOCUMENTS}/clientErrors`, {
    headers: { Authorization: "Bearer owner" },
  });
  if (!response.ok) throw new Error(`Dashboard error read failed: ${response.status}`);
  const result = await response.json() as {
    documents?: Array<{ fields: Record<string, { stringValue?: string; timestampValue?: string; nullValue?: null }> }>;
  };
  return (result.documents ?? []).map(({ fields }) => ({
    type: fields.type.stringValue,
    code: fields.code.stringValue,
    screen: fields.screen.stringValue,
    uid: fields.uid.stringValue ?? fields.uid.nullValue,
    createdAt: fields.createdAt.timestampValue,
  }));
}
