import { getMatchupStartTime } from '../utils/matchupUtils.js';

export interface PurgeStaleMatchupsOptions {
  now?: number;
  league?: string;
  /** Grace period (ms) after startTime before non-horse-racing matchups are purged. Default: 6 hours. */
  gracePeriodMs?: number;
  /** Grace period (ms) after startTime before horse racing matchups are purged. Default: 0 (immediately at post time). */
  horseGracePeriodMs?: number;
  /** If true, returns candidates that would be deleted without modifying Firestore. */
  dryRun?: boolean;
}

export interface PurgeStaleMatchupsResult {
  purgedCount: number;
  purgedGameIds: string[];
  purgedByLeague: Record<string, number>;
  skippedWithPicksCount: number;
}

const DEFAULT_GRACE_PERIOD_MS = 6 * 60 * 60 * 1000; // 6 hours
const DEFAULT_HORSE_GRACE_PERIOD_MS = 0; // Post time lock

const HORSE_LEAGUES = new Set(['HORSE_RACING', 'HORSE', 'EQUIBASE']);

function isHorseLeague(league: any): boolean {
  return HORSE_LEAGUES.has(String(league || '').toUpperCase());
}

/**
 * Safely checks whether any document exists matching `field in values` (or `field == value` for single value)
 * on the given Firestore collection. Returns false if the collection is not mocked/available.
 */
async function hasMatchingDoc(db: any, collectionName: string, field: string, values: string[]): Promise<boolean> {
  if (!values.length) return false;
  const col = db.collection?.(collectionName);
  if (!col || typeof col.where !== 'function') return false;

  try {
    const query = values.length === 1
      ? col.where(field, '==', values[0])
      : col.where(field, 'in', values.slice(0, 10));
    const snap = await query.limit(1).get();
    return snap ? !snap.empty : false;
  } catch {
    // Fallback to individual equality queries if 'in' is unsupported by a mock or index
    for (const val of values) {
      try {
        const snap = await col.where(field, '==', val).limit(1).get();
        if (snap && !snap.empty) return true;
      } catch {
        // Ignore individual fallback error
      }
    }
    return false;
  }
}

/**
 * Loads all matchup IDs referenced by open/active/locked brackets so they are never purged.
 */
async function loadActiveBracketMatchIds(db: any): Promise<Set<string>> {
  const bracketMatchIds = new Set<string>();
  const col = db.collection?.('brackets');
  if (!col || typeof col.where !== 'function') return bracketMatchIds;

  try {
    const snap = await col.where('status', 'in', ['OPEN', 'LOCKED', 'ACTIVE']).get();
    for (const doc of snap?.docs || []) {
      const bData = doc.data?.() || {};
      if (bData.matchIds && typeof bData.matchIds === 'object') {
        Object.values(bData.matchIds).forEach((id: any) => {
          if (id) bracketMatchIds.add(String(id));
        });
      }
    }
  } catch {
    // Non-fatal if brackets collection is unavailable
  }
  return bracketMatchIds;
}

/**
 * Deletes stale past matchups (still in STATUS_SCHEDULED or marked abandoned) that have
 * zero picks across Main Game (`picks`), Pick'Em (`pickemPicks`), and are not referenced
 * by any Pick'Em campaign (`pickemMatchups`), Link4/Turf segment (`link4Matchups`),
 * or active Bracket (`brackets`).
 */
export async function purgeStaleUnpickedMatchups(
  db: any,
  options: PurgeStaleMatchupsOptions = {}
): Promise<PurgeStaleMatchupsResult> {
  const emptyResult: PurgeStaleMatchupsResult = {
    purgedCount: 0,
    purgedGameIds: [],
    purgedByLeague: {},
    skippedWithPicksCount: 0,
  };

  if (!db) return emptyResult;

  const now = options.now ?? Date.now();
  const gracePeriodMs = options.gracePeriodMs ?? DEFAULT_GRACE_PERIOD_MS;
  const horseGracePeriodMs = options.horseGracePeriodMs ?? DEFAULT_HORSE_GRACE_PERIOD_MS;
  const targetLeague = options.league ? String(options.league).toUpperCase() : null;
  const dryRun = Boolean(options.dryRun);

  try {
    const candidateDocsMap = new Map<string, any>();

    // 1. Fetch all STATUS_SCHEDULED matchups (optionally filtered by league)
    let scheduledQuery = db.collection('matchups').where('status', '==', 'STATUS_SCHEDULED');
    if (targetLeague) {
      scheduledQuery = db.collection('matchups')
        .where('league', '==', targetLeague)
        .where('status', '==', 'STATUS_SCHEDULED');
    }
    const scheduledSnap = await scheduledQuery.get();
    for (const doc of scheduledSnap?.docs || []) {
      candidateDocsMap.set(doc.id, doc);
    }

    // 2. Also fetch abandoned matchups (which may have been soft-abandoned previously without being deleted)
    try {
      let abandonedQuery = db.collection('matchups').where('abandoned', '==', true);
      if (targetLeague) {
        abandonedQuery = db.collection('matchups')
          .where('league', '==', targetLeague)
          .where('abandoned', '==', true);
      }
      const abandonedSnap = await abandonedQuery.get();
      for (const doc of abandonedSnap?.docs || []) {
        if (!candidateDocsMap.has(doc.id)) {
          candidateDocsMap.set(doc.id, doc);
        }
      }
    } catch {
      // Composite index (league, abandoned) might not exist in all environments; scheduled query still handles the primary set
    }

    // 3. Filter candidates down to past matchups eligible for purge
    const eligibleCandidates: Array<{ doc: any; data: any; gameId: string; league: string }> = [];

    for (const doc of candidateDocsMap.values()) {
      const data = doc.data?.() || {};
      const status = data.status || 'STATUS_SCHEDULED';

      // Never purge finalized or live in-progress matchups
      if (status === 'STATUS_FINAL' || status === 'STATUS_IN_PROGRESS' || status === 'STATUS_DELAYED') {
        continue;
      }

      // Respect explicit admin overrides
      if (data.adminOverride === true) {
        continue;
      }

      const league = String(data.league || 'UNKNOWN').toUpperCase();
      if (targetLeague && league !== targetLeague) {
        continue;
      }

      const startTime = getMatchupStartTime(data.startTime);
      if (startTime <= 0) continue;

      const requiredDelay = isHorseLeague(league) ? horseGracePeriodMs : gracePeriodMs;
      if (now < startTime + requiredDelay) {
        continue;
      }

      const gameId = String(data.gameId || doc.id);
      eligibleCandidates.push({ doc, data, gameId, league });
    }

    if (eligibleCandidates.length === 0) {
      return emptyResult;
    }

    const activeBracketMatchIds = await loadActiveBracketMatchIds(db);

    const docsToDelete: Array<{ doc: any; gameId: string; league: string }> = [];
    let skippedWithPicksCount = 0;

    // 4. Check picks and contest references in bounded parallel chunks
    const CHUNK_SIZE = 15;
    for (let i = 0; i < eligibleCandidates.length; i += CHUNK_SIZE) {
      const chunk = eligibleCandidates.slice(i, i + CHUNK_SIZE);
      await Promise.all(
        chunk.map(async ({ doc, gameId, league }) => {
          const idsToCheck = Array.from(new Set([String(doc.id), gameId].filter(Boolean)));

          if (idsToCheck.some(id => activeBracketMatchIds.has(id))) {
            skippedWithPicksCount++;
            return;
          }

          const [hasMainPicks, hasPickemPicks, inPickemMatchups, inLink4Matchups] = await Promise.all([
            hasMatchingDoc(db, 'picks', 'matchupId', idsToCheck),
            hasMatchingDoc(db, 'pickemPicks', 'matchupId', idsToCheck),
            hasMatchingDoc(db, 'pickemMatchups', 'gameId', idsToCheck),
            hasMatchingDoc(db, 'link4Matchups', 'gameId', idsToCheck),
          ]);

          if (hasMainPicks || hasPickemPicks || inPickemMatchups || inLink4Matchups) {
            skippedWithPicksCount++;
            return;
          }

          docsToDelete.push({ doc, gameId, league });
        })
      );
    }

    // 5. Delete eligible unpicked matchups
    const purgedGameIds: string[] = [];
    const purgedByLeague: Record<string, number> = {};

    if (!dryRun && docsToDelete.length > 0) {
      const canBatch = typeof db.batch === 'function';
      if (canBatch) {
        let batch = db.batch();
        let opCount = 0;

        for (const item of docsToDelete) {
          batch.delete(item.doc.ref);
          opCount++;
          purgedGameIds.push(item.gameId);
          purgedByLeague[item.league] = (purgedByLeague[item.league] || 0) + 1;

          if (opCount >= 400) {
            await batch.commit();
            batch = db.batch();
            opCount = 0;
          }
        }
        if (opCount > 0) {
          await batch.commit();
        }
      } else {
        for (const item of docsToDelete) {
          if (typeof item.doc.ref?.delete === 'function') {
            await item.doc.ref.delete();
          }
          purgedGameIds.push(item.gameId);
          purgedByLeague[item.league] = (purgedByLeague[item.league] || 0) + 1;
        }
      }
    } else if (dryRun) {
      for (const item of docsToDelete) {
        purgedGameIds.push(item.gameId);
        purgedByLeague[item.league] = (purgedByLeague[item.league] || 0) + 1;
      }
    }

    if (!dryRun && purgedGameIds.length > 0) {
      console.log(
        `[MatchupCleanup] Purged ${purgedGameIds.length} stale unpicked matchup(s):`,
        purgedByLeague
      );
    }

    return {
      purgedCount: purgedGameIds.length,
      purgedGameIds,
      purgedByLeague,
      skippedWithPicksCount,
    };
  } catch (e) {
    console.error('[MatchupCleanup] Error purging stale unpicked matchups:', e);
    return emptyResult;
  }
}
