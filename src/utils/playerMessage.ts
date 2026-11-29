export const KNOWN_PLAYER_MESSAGES = new Set<string>([
  "This game is full.",
  "This game has already started.",
  "This game no longer exists.",
  "You were removed from this game.",
  "You're already in a game at this time.",
  "You can't join your own game.",
  "You've already joined this game.",
  "You're not in this game.",
  "Only the host can do this.",
  "Only the host can remove players.",
  "Only the host can delete this game.",
  "This player is not in the game.",
  "Choose a valid skill level.",
  "Choose a valid check-in duration.",
  "Choose a valid number of players.",
  "Choose a valid arrival time.",
  "Sign in to see games.",
]);

export function playerMessage(fallback: string, error: unknown): string {
  if (error instanceof Error && KNOWN_PLAYER_MESSAGES.has(error.message)) {
    return error.message;
  }
  return fallback;
}
