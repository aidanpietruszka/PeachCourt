import { describe, expect, it } from "vitest";

const files = {
  ...import.meta.glob("../pages/**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob("../components/**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
} as Record<string, string>;

const EXPECTED: Record<string, string> = {
  check_in: "Couldn't check in. Check your connection and try again.",
  update_count: "Couldn't update the count. Check your connection and try again.",
  check_out: "Couldn't check out. Check your connection and try again.",
  post_game: "Couldn't post your game. Check your connection and try again.",
  join_game: "Couldn't join the game. Check your connection and try again.",
  leave_game: "Couldn't leave the game. Check your connection and try again.",
  delete_game: "Couldn't delete the game. Check your connection and try again.",
  remove_player:
    "Couldn't remove ${removeTarget.name}. Check your connection and try again.",
  send_message: "Couldn't send your message. Check your connection and try again.",
  settings: "Couldn't save your settings. Check your connection and try again.",
  delete_account:
    "Couldn't delete your account. Check your connection and try again.",
  save_profile: "Couldn't save your profile. Check your connection and try again.",
  real_count: "Couldn't save the real count. Check your connection and try again.",
  log_out: "Couldn't log out. Check your connection and try again.",
};

function fallbackAfter(content: string, index: number): string | null {
  const after = content.slice(index, index + 400);
  const match = after.match(/["'`](Couldn't [^"'`]+)["'`]/);
  return match ? match[1] : null;
}

describe("action to Z11 message mapping", () => {
  const found = new Map<string, Set<string>>();
  for (const [path, content] of Object.entries(files)) {
    if (/\.test\.tsx?$/.test(path)) continue;
    const re = /logSaveFailed\(\s*["']([a-z_]+)["']/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(content)) !== null) {
      const action = m[1];
      const fallback = fallbackAfter(content, m.index);
      if (fallback === null) continue;
      if (!found.has(action)) found.set(action, new Set());
      found.get(action)!.add(fallback);
    }
  }

  for (const [action, expected] of Object.entries(EXPECTED)) {
    it(`U-304 ${action} uses its exact Z11 message`, () => {
      const seen = found.get(action);
      expect(seen, `no logSaveFailed("${action}") with a fallback found`).toBeDefined();
      expect([...(seen ?? [])]).toEqual([expected]);
    });
  }
});
