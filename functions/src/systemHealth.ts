export type SystemErrorKind = "function_error" | "push_failed";

export interface SystemErrorEntry {
  functionName: string;
  kind: SystemErrorKind;
  code: string;
  tokenRemoved: boolean;
  createdAt: Date;
}

export interface HealthDb {
  collection: (name: string) => {
    doc: (id: string) => {
      set: (data: Record<string, unknown>) => Promise<unknown>;
    };
    add: (data: Record<string, unknown>) => Promise<unknown>;
  };
}

function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && (error as { code: unknown }).code) {
    return String((error as { code: unknown }).code).slice(0, 200);
  }
  if (error instanceof Error && error.name) return error.name.slice(0, 200);
  return "unknown";
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 500);
  if (typeof error === "string") return error.slice(0, 500);
  return String(error ?? "Unknown error").slice(0, 500);
}

export async function logSystemError(db: HealthDb, entry: SystemErrorEntry): Promise<void> {
  await db.collection("systemErrors").add(entry as unknown as Record<string, unknown>);
}

export async function runFunctionWithErrorLog<T>(
  functionName: string,
  db: HealthDb,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    await logSystemError(db, {
      functionName,
      kind: "function_error",
      code: errorCode(error),
      tokenRemoved: false,
      createdAt: new Date(),
    }).catch(() => undefined);
    throw error;
  }
}

export async function runScheduledJob<T>(
  jobName: string,
  db: HealthDb,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    const result = await fn();
    await db.collection("systemHealth").doc(jobName).set({
      lastRunAt: new Date(),
      status: "ok",
      error: null,
    });
    return result;
  } catch (error) {
    const now = new Date();
    await Promise.all([
      db.collection("systemHealth").doc(jobName).set({
        lastRunAt: now,
        status: "error",
        error: errorMessage(error),
      }).catch(() => undefined),
      logSystemError(db, {
        functionName: jobName,
        kind: "function_error",
        code: errorCode(error),
        tokenRemoved: false,
        createdAt: now,
      }).catch(() => undefined),
    ]);
    throw error;
  }
}
