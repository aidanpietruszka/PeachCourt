import {
  collection,
  doc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  Timestamp,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import { auth, db } from "./firebase";
import type { Match, MatchFormat, SkillLevel, Sport } from "../types/types";
import { isValidSkill } from "../utils/skill";
import { findConflict, type PlayerGame } from "../utils/gameOverlap";
import { isStandaloneDisplay } from "../utils/notifications";

export const SPOTS_BY_FORMAT: Record<MatchFormat, number> = {
  singles: 1,
  doubles: 3,
};

export interface MyActivityGame {
  id: string;
  sport: Sport;
  format: MatchFormat;
  startAt: number;
  courtId: string;
  courtName: string;
  hostUid: string;
  spotsTotal: number;
  playerUids: string[];
}

async function currentUid(): Promise<string> {
  await auth.authStateReady();
  if (!auth.currentUser) {
    throw new Error("Sign in to see games.");
  }
  return auth.currentUser.uid;
}

function matchToPlayerGame(match: Match): PlayerGame {
  return {
    id: match.id,
    sport: match.sport,
    format: match.format,
    startAt: match.startAt.toMillis(),
    courtName: match.courtName ?? "",
  };
}

function matchToMyActivityGame(match: Match): MyActivityGame {
  return {
    id: match.id,
    sport: match.sport,
    format: match.format,
    startAt: match.startAt.toMillis(),
    courtId: match.courtId,
    courtName: match.courtName ?? "",
    hostUid: match.hostUid,
    spotsTotal: match.spotsTotal,
    playerUids: match.playerUids,
  };
}

export const MatchService = {
  subscribeToMyGames(
    uid: string,
    onChange: (games: PlayerGame[]) => void,
    onError: (error: Error) => void,
  ): Unsubscribe {
    const hostedQuery = query(
      collection(db, "matches"),
      where("hostUid", "==", uid),
    );
    const joinedQuery = query(
      collection(db, "matches"),
      where("playerUids", "array-contains", uid),
    );

    const hostedMatches: Match[] = [];
    const joinedMatches: Match[] = [];

    const emit = () => {
      const seen = new Set<string>();
      const merged: PlayerGame[] = [];
      for (const match of [...hostedMatches, ...joinedMatches]) {
        if (!seen.has(match.id)) {
          seen.add(match.id);
          merged.push(matchToPlayerGame(match));
        }
      }
      onChange(merged);
    };

    const unsubHosted = onSnapshot(
      hostedQuery,
      (snapshot) => {
        hostedMatches.length = 0;
        for (const d of snapshot.docs) {
          hostedMatches.push({ ...(d.data() as Omit<Match, "id">), id: d.id });
        }
        emit();
      },
      onError,
    );

    const unsubJoined = onSnapshot(
      joinedQuery,
      (snapshot) => {
        joinedMatches.length = 0;
        for (const d of snapshot.docs) {
          joinedMatches.push({ ...(d.data() as Omit<Match, "id">), id: d.id });
        }
        emit();
      },
      onError,
    );

    return () => {
      unsubHosted();
      unsubJoined();
    };
  },

  subscribeToMyActivityGames(
    uid: string,
    onChange: (games: MyActivityGame[]) => void,
    onError: (error: Error) => void,
  ): Unsubscribe {
    const hostedQuery = query(
      collection(db, "matches"),
      where("hostUid", "==", uid),
    );
    const joinedQuery = query(
      collection(db, "matches"),
      where("playerUids", "array-contains", uid),
    );

    const hostedMatches: Match[] = [];
    const joinedMatches: Match[] = [];

    const emit = () => {
      const seen = new Set<string>();
      const merged: MyActivityGame[] = [];
      for (const match of [...hostedMatches, ...joinedMatches]) {
        if (!seen.has(match.id)) {
          seen.add(match.id);
          merged.push(matchToMyActivityGame(match));
        }
      }
      onChange(merged);
    };

    const unsubHosted = onSnapshot(
      hostedQuery,
      (snapshot) => {
        hostedMatches.length = 0;
        for (const d of snapshot.docs) {
          hostedMatches.push({ ...(d.data() as Omit<Match, "id">), id: d.id });
        }
        emit();
      },
      onError,
    );

    const unsubJoined = onSnapshot(
      joinedQuery,
      (snapshot) => {
        joinedMatches.length = 0;
        for (const d of snapshot.docs) {
          joinedMatches.push({ ...(d.data() as Omit<Match, "id">), id: d.id });
        }
        emit();
      },
      onError,
    );

    return () => {
      unsubHosted();
      unsubJoined();
    };
  },

  async listMyGames(uid: string): Promise<PlayerGame[]> {
    const [hostedSnap, joinedSnap] = await Promise.all([
      getDocs(
        query(collection(db, "matches"), where("hostUid", "==", uid)),
      ),
      getDocs(
        query(
          collection(db, "matches"),
          where("playerUids", "array-contains", uid),
        ),
      ),
    ]);
    const seen = new Set<string>();
    const games: PlayerGame[] = [];
    for (const snap of [hostedSnap, joinedSnap]) {
      for (const d of snap.docs) {
        if (!seen.has(d.id)) {
          seen.add(d.id);
          const match = { ...(d.data() as Omit<Match, "id">), id: d.id };
          games.push(matchToPlayerGame(match));
        }
      }
    }
    return games;
  },

  subscribeToCourtMatches(
    courtId: string,
    onChange: (matches: Match[]) => void,
    onError: (error: Error) => void,
  ): Unsubscribe {
    return onSnapshot(
      query(collection(db, "matches"), where("courtId", "==", courtId)),
      (snapshot) => {
        onChange(
          snapshot.docs
            .map((match) => ({
              ...(match.data() as Omit<Match, "id">),
              id: match.id,
            }))
            .filter((match) => isValidSkill(match.sport, match.skillLevel)),
        );
      },
      onError,
    );
  },

  async postMatch(
    courtId: string,
    courtName: string,
    sport: Sport,
    hostName: string,
    format: MatchFormat,
    startAt: Date,
    skillLevel: SkillLevel,
  ): Promise<void> {
    if (!isValidSkill(sport, skillLevel)) {
      throw new Error("Choose a valid skill level.");
    }
    const uid = await currentUid();
    const myGames = await MatchService.listMyGames(uid);
    if (findConflict(startAt.getTime(), myGames, Date.now())) {
      throw new Error("You're already in a game at this time.");
    }
    const matchRef = doc(collection(db, "matches"));
    const eventRef = doc(collection(db, "events"));
    const now = Timestamp.now();
    const spotsTotal = SPOTS_BY_FORMAT[format];
    const batch = writeBatch(db);

    batch.set(matchRef, {
      courtId,
      courtName,
      sport,
      hostUid: uid,
      hostName,
      format,
      startAt: Timestamp.fromDate(startAt),
      skillLevel,
      spotsTotal,
      playerUids: [],
      playerNames: [],
      removedUids: [],
      status: "open",
      createdAt: now,
    });
    batch.set(eventRef, {
      eventName: "match_posted",
      uid,
      courtId,
      matchId: matchRef.id,
      sport,
      format,
      skillLevel,
      spotsTotal,
      startAt: Timestamp.fromDate(startAt),
      timestamp: now,
    });

    await batch.commit();
  },

  async joinMatch(
    matchId: string,
    playerName: string,
    joinSource: string = "browsing",
  ): Promise<void> {
    const uid = await currentUid();
    const myGames = await MatchService.listMyGames(uid);
    const matchRef = doc(db, "matches", matchId);
    const eventRef = doc(collection(db, "events"));

    let observedRoster = "";
    const join = () => runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(matchRef);
      if (!snapshot.exists()) {
        throw new Error("This game no longer exists.");
      }

      const match = snapshot.data() as Omit<Match, "id">;
      observedRoster = JSON.stringify(match.playerUids);
      if (findConflict(match.startAt.toMillis(), myGames, Date.now(), matchId)) {
        throw new Error("You're already in a game at this time.");
      }
      if (match.hostUid === uid) {
        throw new Error("You can't join your own game.");
      }
      if (match.playerUids.includes(uid)) {
        throw new Error("You've already joined this game.");
      }
      if ((match.removedUids ?? []).includes(uid)) {
        throw new Error("You were removed from this game.");
      }
      if (match.playerUids.length >= match.spotsTotal) {
        throw new Error("This game is full.");
      }
      if (match.startAt.toMillis() <= Date.now()) {
        throw new Error("This game has already started.");
      }

      const now = Timestamp.now();
      const playerUids = [...match.playerUids, uid];
      const playerNames = [...match.playerNames, playerName];

      transaction.update(matchRef, {
        playerUids,
        playerNames,
        status: playerUids.length >= match.spotsTotal ? "full" : "open",
      });
      transaction.set(eventRef, {
        eventName: "match_joined",
        uid,
        courtId: match.courtId,
        matchId,
        minutesToJoin: Math.max(
          0,
          Math.round((now.toMillis() - match.createdAt.toMillis()) / 60_000),
        ),
        joinSource,
        joinedPlayers: playerUids.length,
        homeScreen: isStandaloneDisplay(),
        startAt: match.startAt,
        timestamp: now,
      });
    });
    for (let attempt = 0; ; attempt++) {
      try {
        await join();
        return;
      } catch (error) {
        if (attempt >= 3 || (error as { code?: string })?.code !== "permission-denied") throw error;
        const latest = await getDocFromServer(matchRef);
        if (!latest.exists() || JSON.stringify(latest.data().playerUids) === observedRoster) throw error;
      }
    }
  },

  async leaveMatch(matchId: string): Promise<void> {
    const uid = await currentUid();
    const matchRef = doc(db, "matches", matchId);
    const eventRef = doc(collection(db, "events"));

    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(matchRef);
      if (!snapshot.exists()) {
        throw new Error("This game no longer exists.");
      }

      const match = snapshot.data() as Omit<Match, "id">;
      const index = match.playerUids.indexOf(uid);
      if (index === -1) {
        throw new Error("You're not in this game.");
      }
      if (match.startAt.toMillis() <= Date.now()) {
        throw new Error("This game has already started.");
      }

      const now = Timestamp.now();
      transaction.update(matchRef, {
        playerUids: match.playerUids.filter(
          (_, position) => position !== index,
        ),
        playerNames: match.playerNames.filter(
          (_, position) => position !== index,
        ),
        status: "open",
      });
      transaction.set(eventRef, {
        eventName: "game_left",
        uid,
        matchId,
        courtId: match.courtId,
        timestamp: now,
      });
    });
  },

  async hostLeaveGame(matchId: string): Promise<void> {
    const uid = await currentUid();
    const matchRef = doc(db, "matches", matchId);
    const eventRef = doc(collection(db, "events"));

    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(matchRef);
      if (!snapshot.exists()) {
        throw new Error("This game no longer exists.");
      }

      const match = snapshot.data() as Omit<Match, "id">;
      if (match.hostUid !== uid) {
        throw new Error("Only the host can do this.");
      }
      if (match.startAt.toMillis() <= Date.now()) {
        throw new Error("This game has already started.");
      }

      const now = Timestamp.now();
      if (match.playerUids.length === 0) {
        transaction.delete(matchRef);
        transaction.set(eventRef, {
          eventName: "game_deleted",
          uid,
          matchId,
          courtId: match.courtId,
          timestamp: now,
        });
      } else {
        const [newHostUid, ...restPlayerUids] = match.playerUids;
        const [newHostName, ...restPlayerNames] = match.playerNames;
        transaction.update(matchRef, {
          hostUid: newHostUid,
          hostName: newHostName,
          playerUids: restPlayerUids,
          playerNames: restPlayerNames,
          status: "open",
        });
        transaction.set(eventRef, {
          eventName: "host_changed",
          uid,
          matchId,
          courtId: match.courtId,
          timestamp: now,
        });
      }
    });
  },

  async removePlayer(matchId: string, targetUid: string): Promise<void> {
    const uid = await currentUid();
    const matchRef = doc(db, "matches", matchId);
    const eventRef = doc(collection(db, "events"));

    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(matchRef);
      if (!snapshot.exists()) {
        throw new Error("This game no longer exists.");
      }

      const match = snapshot.data() as Omit<Match, "id">;
      if (match.hostUid !== uid) {
        throw new Error("Only the host can remove players.");
      }
      if (match.startAt.toMillis() <= Date.now()) {
        throw new Error("This game has already started.");
      }

      const index = match.playerUids.indexOf(targetUid);
      if (index === -1) {
        throw new Error("This player is not in the game.");
      }

      const now = Timestamp.now();
      transaction.update(matchRef, {
        playerUids: match.playerUids.filter((_, i) => i !== index),
        playerNames: match.playerNames.filter((_, i) => i !== index),
        removedUids: [...(match.removedUids ?? []), targetUid],
        status: "open",
      });
      transaction.set(eventRef, {
        eventName: "player_removed",
        uid,
        matchId,
        courtId: match.courtId,
        timestamp: now,
      });
    });
  },

  async deleteGame(matchId: string): Promise<void> {
    const uid = await currentUid();
    const matchRef = doc(db, "matches", matchId);
    const eventRef = doc(collection(db, "events"));

    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(matchRef);
      if (!snapshot.exists()) {
        throw new Error("This game no longer exists.");
      }

      const match = snapshot.data() as Omit<Match, "id">;
      if (match.hostUid !== uid) {
        throw new Error("Only the host can delete this game.");
      }

      const now = Timestamp.now();
      transaction.delete(matchRef);
      transaction.set(eventRef, {
        eventName: "game_deleted",
        uid,
        matchId,
        courtId: match.courtId,
        timestamp: now,
      });
    });
  },
};
