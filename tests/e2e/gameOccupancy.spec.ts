import { expect, test } from "@playwright/test";
import { COURTS, gameCard, joinGame, loggedEvents, onboardedPlayer, openCourt, postGame, resetData, waitForCollection } from "./support";

test("simultaneous doubles joins record each committed occupancy", async ({ browser }) => {
  await resetData();
  const players = await Promise.all(["Host", "Ana", "Ben", "Cam"].map((name) => onboardedPlayer(browser, name)));
  const [host, ...guests] = players;
  try {
    await openCourt(host.page, COURTS.alpha.name);
    await postGame(host.page, { skill: "Any level" });
    const [posted] = await loggedEvents("match_posted");
    expect(posted.spotsTotal).toBe(3);
    await Promise.all(guests.map(({ page }) => openCourt(page, COURTS.alpha.name)));
    await Promise.all(guests.map(({ page }) => joinGame(page, gameCard(page, "Host"))));
    await expect.poll(async () =>
      (await loggedEvents("match_joined")).filter((entry) => entry.matchId === posted.matchId)
        .map((entry) => Number(entry.joinedPlayers)).sort((a, b) => a - b),
    ).toEqual([1, 2, 3]);
    const matches = await waitForCollection("matches");
    expect(matches).toEqual([expect.objectContaining({ status: "full", playerUids: expect.arrayContaining(guests.map(({ uid }) => uid)) })]);
  } finally {
    await Promise.all(players.map(({ context }) => context.close()));
  }
});
