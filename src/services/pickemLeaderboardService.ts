import * as firebaseAdmin from '../lib/firebase-admin.js';
import { gradeSinglePickemMatchup } from './pickemGrader.js';
import { isTeamMatch } from '../lib/teamUtils.js';
import { isMatchupLocked } from '../utils/matchupUtils.js';

let getAdminDb = () => firebaseAdmin.adminDb;
export function setAdminDbMock(mock: any) { getAdminDb = () => mock; }

interface LeaderboardParticipant {
  uid: string;
  rank: number;
  username: string;
  displayName: string;
  avatar: string;
  points: number;
  remainingPoints?: number;
  possibleTotalPoints?: number;
  wins: number;
  losses: number;
  pushes: number;
  totalPicks: number;
  winPct: string;
  tbValue?: number;
  tbDisplay?: any;
  picks?: any[];
}

interface CampaignLeaderboardDoc {
  campaignId: string;
  campaignName: string;
  currentWeek: number;
  totalParticipants: number;
  updatedAt: number;
  season: LeaderboardParticipant[];
  weeks: Record<number, LeaderboardParticipant[]>;
}

const memoryCache = new Map<string, { doc: CampaignLeaderboardDoc; timestamp: number }>();
const CACHE_TTL_MS = 30 * 1000; // 30 seconds

/**
 * Normalizes all campaign ID aliases (e.g. YES Day walk for autism aliases)
 */
export async function getCampaignAliases(campaignId: string): Promise<{ canonicalId: string; aliases: string[]; campaignData: any }> {
  const adminDb = getAdminDb();
  if (!adminDb) return { canonicalId: campaignId, aliases: [campaignId], campaignData: null };

  const aliases = new Set<string>();
  aliases.add(campaignId);

  let canonicalId = campaignId;
  let campaignData: any = null;

  // Try direct fetch
  try {
    const directDoc = await adminDb.collection('pickemCampaigns').doc(campaignId).get();
    if (directDoc.exists) {
      campaignData = { id: directDoc.id, ...directDoc.data() };
      canonicalId = directDoc.id;
    }
  } catch (e) {
    console.warn(`[LeaderboardService] Error fetching campaign doc ${campaignId}:`, e);
  }

  // If not found or if YES Day, look up by name or known aliases
  const isYesDayInput =
    campaignId === 'charity' ||
    campaignId === 'yes_day_2026' ||
    campaignId === 'aUqhDhT3vKWfkPgSAVzf' ||
    campaignId.toLowerCase().includes('yes day') ||
    campaignData?.name === 'YES Day Walk for Autism 2026' ||
    campaignData?.isCharity;

  try {
    const allCamps = await adminDb.collection('pickemCampaigns').get();
    allCamps.docs.forEach((d: any) => {
      const data = d.data();
      const isYes =
        data.name === 'YES Day Walk for Autism 2026' ||
        data.isCharity ||
        d.id === 'charity' ||
        d.id === 'yes_day_2026' ||
        d.id === 'aUqhDhT3vKWfkPgSAVzf' ||
        (typeof data.name === 'string' && data.name.toLowerCase().includes('yes day'));

      if (isYesDayInput && isYes) {
        if (!campaignData || d.id === campaignId) {
          canonicalId = d.id;
          campaignData = { id: d.id, ...data };
        }
        aliases.add(d.id);
        aliases.add('yes_day_2026');
        aliases.add('charity');
        aliases.add('aUqhDhT3vKWfkPgSAVzf');
        aliases.add('YES Day Walk for Autism 2026');
        if (data.name) aliases.add(data.name);
        if (data.joinCode) aliases.add(data.joinCode.trim());
      } else if (
        d.id === campaignId ||
        data.name === campaignId ||
        (data.joinCode && data.joinCode.trim().toLowerCase() === campaignId.trim().toLowerCase())
      ) {
        if (!campaignData) {
          canonicalId = d.id;
          campaignData = { id: d.id, ...data };
        }
        aliases.add(d.id);
        if (data.name) aliases.add(data.name);
        if (data.joinCode) aliases.add(data.joinCode.trim());
      }
    });
  } catch (e) {
    console.warn('[LeaderboardService] Error scanning all campaigns:', e);
  }

  if (campaignData?.name) {
    aliases.add(campaignData.name);
  }

  return { canonicalId, aliases: Array.from(aliases), campaignData };
}

/**
 * Computes the full static leaderboard and persists it into Firestore `pickemLeaderboards/{id}`
 */
export async function generateAndSavePickemLeaderboard(campaignId: string): Promise<CampaignLeaderboardDoc> {
  const adminDb = getAdminDb();
  if (!adminDb) {
    throw new Error('Firestore admin database is not initialized');
  }

  const { canonicalId, aliases, campaignData } = await getCampaignAliases(campaignId);
  const campName = campaignData?.theme?.title || campaignData?.name || 'Pick\'em Contest';
  const currentWeek = campaignData?.currentWeek ?? 1;
  const isYesDayCampaign = !!(
    campaignData?.isCharity ||
    canonicalId === 'charity' ||
    canonicalId === 'yes_day_2026' ||
    canonicalId === 'aUqhDhT3vKWfkPgSAVzf' ||
    (typeof campaignData?.name === 'string' && campaignData.name.toLowerCase().includes('yes day'))
  );

  // Convert aliases to unique chunks (max 30 per 'in' query)
  const aliasArray = Array.from(aliases).filter(Boolean);
  const aliasChunks: string[][] = [];
  for (let i = 0; i < aliasArray.length; i += 30) {
    aliasChunks.push(aliasArray.slice(i, i + 30));
  }

  // Pre-grade completed matchups across all campaign aliases before calculating standings
  try {
    const allMatchupSnaps = await Promise.all(
      aliasChunks.map(chunk =>
        adminDb.collection('pickemMatchups')
          .where('campaignId', 'in', chunk)
          .get()
          .catch(() => ({ docs: [] } as any))
      )
    );

    const completedMatchupsMap = new Map<string, any>();
    allMatchupSnaps.forEach(snap => {
      snap.docs.forEach((d: any) => {
        const data = d.data();
        const isCompleted = data.status === 'STATUS_FINAL' || data.status === 'FINAL' || data.status === 'STATUS_POSTPONED' || data.winnerId !== undefined || data.manualWinnerId !== undefined;
        if (isCompleted) {
          completedMatchupsMap.set(d.id, { id: d.id, ...data });
        }
      });
    });

    // Optimize: prioritize current week or unfinalized matchups in concurrent batches
    const matchupsToGrade = Array.from(completedMatchupsMap.values()).filter(m => {
      const mWeek = Number(m.week || 1);
      return mWeek >= (currentWeek - 1) || !m.isGraded;
    });

    for (let i = 0; i < matchupsToGrade.length; i += 6) {
      const chunk = matchupsToGrade.slice(i, i + 6);
      await Promise.all(chunk.map(m => gradeSinglePickemMatchup(m).catch(e => console.warn('[LeaderboardService] Error pre-grading matchup:', m.id, e))));
    }
  } catch (gradeErr) {
    console.warn('[LeaderboardService] Error pre-grading completed matchups:', gradeErr);
  }

  // 1. Gather all participants across all aliases in consolidated chunks
  const partSnaps = await Promise.all(
    aliasChunks.map(chunk =>
      adminDb.collection('pickemParticipants')
        .where('campaignId', 'in', chunk)
        .get()
        .catch(() => ({ docs: [] } as any))
    )
  );

  const participantIds = new Set<string>();
  partSnaps.forEach(snap => {
    snap.docs.forEach((d: any) => {
      const data = d.data();
      const uid = data.participantId || data.userId;
      if (uid) participantIds.add(uid);
    });
  });

  // 2. Gather all picks across all aliases in consolidated chunks
  const pickSnaps = await Promise.all(
    aliasChunks.map(chunk =>
      adminDb.collection('pickemPicks')
        .where('campaignId', 'in', chunk)
        .get()
        .catch(() => ({ docs: [] } as any))
    )
  );

  const allPicks: any[] = [];
  const processedPickIds = new Set<string>();
  pickSnaps.forEach(snap => {
    snap.docs.forEach((d: any) => {
      if (processedPickIds.has(d.id)) return;
      processedPickIds.add(d.id);
      const data = d.data();
      const pick = { id: d.id, ...data };
      allPicks.push(pick);

      const uid = data.participantId || data.userId;
      if (uid) participantIds.add(uid);
    });
  });

  // 3. Gather all matchups across all aliases in consolidated chunks
  const matchupSnaps = await Promise.all(
    aliasChunks.map(chunk =>
      adminDb.collection('pickemMatchups')
        .where('campaignId', 'in', chunk)
        .get()
        .catch(() => ({ docs: [] } as any))
    )
  );
  const matchupsMap = new Map<string, any>();
  matchupSnaps.forEach(snap => {
    snap.docs.forEach((d: any) => {
      const data = d.data();
      const mObj = { id: d.id, ...data };
      const weekNum = data.week !== undefined && data.week !== null ? Number(data.week) : 1;
      const gameId = data.gameId ? String(data.gameId) : '';
      const rawId = d.id.includes('_') ? String(d.id.split('_').pop()) : String(d.id);

      matchupsMap.set(d.id, mObj);
      if (gameId) matchupsMap.set(gameId, mObj);

      matchupsMap.set(`w${weekNum}_${d.id}`, mObj);
      if (gameId) matchupsMap.set(`w${weekNum}_${gameId}`, mObj);
      if (rawId) matchupsMap.set(`w${weekNum}_${rawId}`, mObj);

      aliases.forEach(cid => {
        if (gameId) matchupsMap.set(`${cid}_${weekNum}_${gameId}`, mObj);
        if (rawId) matchupsMap.set(`${cid}_${weekNum}_${rawId}`, mObj);
        if (gameId) matchupsMap.set(`${cid}_${gameId}`, mObj);
        if (rawId) matchupsMap.set(`${cid}_${rawId}`, mObj);
        matchupsMap.set(`${cid}_${d.id}`, mObj);
      });
    });
  });

  const uids = Array.from(participantIds);

  // 4. Batch fetch user profiles for display names and avatars
  const usersMap: Record<string, any> = {};
  for (let i = 0; i < uids.length; i += 50) {
    const chunk = uids.slice(i, i + 50);
    const refs = chunk.map(uid => adminDb.collection('users').doc(uid));
    try {
      if (typeof adminDb.getAll === 'function') {
        const snaps = await adminDb.getAll(...refs);
        snaps.forEach((d: any) => {
          if (d.exists) {
            usersMap[d.id] = d.data();
          }
        });
      } else {
        const snaps = await Promise.all(refs.map(r => r.get()));
        snaps.forEach((d: any) => {
          if (d.exists) {
            usersMap[d.id] = d.data();
          }
        });
      }
    } catch (e) {
      console.warn('[LeaderboardService] Error batch fetching user profiles:', e);
    }
  }

  // 5. Build user aggregations
  const stats: Record<string, {
    uid: string;
    username: string;
    displayName: string;
    avatar: string;
    points: number;
    wins: number;
    losses: number;
    pushes: number;
    totalPicks: number;
    tbValue: number;
    weekly: Record<number, {
      points: number;
      wins: number;
      losses: number;
      pushes: number;
      totalPicks: number;
      tbValue: number;
      tbDisplay: any;
      picks: any[];
    }>;
  }> = {};

  uids.forEach(uid => {
    const u = usersMap[uid];
    const username = u?.username || u?.displayName || u?.name || `Player_${uid.slice(0, 5)}`;
    const displayName = u?.displayName || u?.username || u?.name || `Player_${uid.slice(0, 5)}`;
    const avatar = u?.image || u?.avatarUrl || u?.photoURL || `https://api.dicebear.com/7.x/avataaars/svg?seed=${uid}`;

    stats[uid] = {
      uid,
      username,
      displayName,
      avatar,
      points: 0,
      wins: 0,
      losses: 0,
      pushes: 0,
      totalPicks: 0,
      tbValue: 0,
      weekly: {}
    };
  });

  // Aggregate picks
  allPicks.forEach(p => {
    const uid = p.participantId || p.userId;
    if (!uid || !stats[uid]) return;

    const rawId = p.matchupId && typeof p.matchupId === 'string' && p.matchupId.includes('_')
      ? p.matchupId.split('_').pop()
      : p.matchupId;

    let m = matchupsMap.get(p.matchupId);
    const pWeek = p.week !== undefined && p.week !== null ? Number(p.week) : null;

    if (!m && pWeek !== null) {
      if (p.matchupId) m = matchupsMap.get(`w${pWeek}_${p.matchupId}`);
      if (!m && rawId) m = matchupsMap.get(`w${pWeek}_${rawId}`);
    }
    if (!m && p.gameId) {
      m = matchupsMap.get(String(p.gameId));
    }
    if (!m && rawId) {
      m = matchupsMap.get(rawId);
    }

    const teamId = p.pick?.teamId || p.pick?.id || p.pick?.name || (typeof p.pick === 'string' ? p.pick : p.pick?.team) || p.teamId || '';

    // Fallback: If not matched by ID, try matching matchup in the same week by teamId/name
    if (!m) {
      for (const [key, cand] of matchupsMap.entries()) {
        const cWeek = cand.week !== undefined && cand.week !== null ? Number(cand.week) : null;
        if (pWeek !== null && cWeek !== null && cWeek !== pWeek) continue;
        if (cand.type === 'OVER_UNDER') continue;
        if (isTeamMatch(teamId, cand.homeTeam) || isTeamMatch(teamId, cand.awayTeam)) {
          m = cand;
          break;
        }
      }
    }

    const week = p.week !== undefined && p.week !== null
      ? Number(p.week)
      : (m?.week !== undefined && m?.week !== null ? Number(m.week) : 1);

    if (!stats[uid].weekly[week]) {
      stats[uid].weekly[week] = {
        points: 0,
        wins: 0,
        losses: 0,
        pushes: 0,
        totalPicks: 0,
        tbValue: 0,
        tbDisplay: '-',
        picks: []
      };
    }

    stats[uid].totalPicks += 1;
    stats[uid].weekly[week].totalPicks += 1;

    const pointsEarned = p.pointsEarned !== undefined && p.pointsEarned !== null ? Number(p.pointsEarned) : (p.status === 'WIN' ? 1 : 0);

    let teamImage = '';
    let teamName = '';
    const isLocked = m ? isMatchupLocked(m) : false;

    if (m) {
      if (m.type === 'OVER_UNDER') {
        teamImage = teamId === 'OVER' ? '/images/over.png' : '/images/under.png';
        teamName = teamId;
      } else {
        const homeId = m.homeTeam?.id !== undefined && m.homeTeam?.id !== null ? String(m.homeTeam.id) : '';
        const awayId = m.awayTeam?.id !== undefined && m.awayTeam?.id !== null ? String(m.awayTeam.id) : '';
        const isExactHomeId = homeId && String(teamId) === homeId;
        const isExactAwayId = awayId && String(teamId) === awayId;

        if (isExactHomeId && !isExactAwayId) {
          teamImage = m.homeTeam?.image || '';
          teamName = m.homeTeam?.name || m.homeTeam?.shortName || teamId;
        } else if (isExactAwayId && !isExactHomeId) {
          teamImage = m.awayTeam?.image || '';
          teamName = m.awayTeam?.name || m.awayTeam?.shortName || teamId;
        } else {
          const isHome = isTeamMatch(teamId, m.homeTeam);
          const isAway = isTeamMatch(teamId, m.awayTeam);
          if (isHome && !isAway) {
            teamImage = m.homeTeam?.image || '';
            teamName = m.homeTeam?.name || m.homeTeam?.shortName || teamId;
          } else if (isAway && !isHome) {
            teamImage = m.awayTeam?.image || '';
            teamName = m.awayTeam?.name || m.awayTeam?.shortName || teamId;
          } else if (isHome) {
            teamImage = m.homeTeam?.image || '';
            teamName = m.homeTeam?.name || m.homeTeam?.shortName || teamId;
          } else if (isAway) {
            teamImage = m.awayTeam?.image || '';
            teamName = m.awayTeam?.name || m.awayTeam?.shortName || teamId;
          } else {
            teamImage = '';
            teamName = teamId;
          }
        }
      }
    }

    const pickInfo: any = {
      id: p.id,
      matchupId: p.matchupId,
      teamId,
      teamName,
      matchupType: isYesDayCampaign ? 'STANDARD' : (m?.type || 'STANDARD'),
      isRevealed: isLocked,
      week,
      status: p.status || 'PENDING',
      pointsEarned,
      startTime: m?.startTime || p.startTime || 0,
      gameStatus: m?.status || p.gameStatus || undefined
    };
    if (teamImage) pickInfo.teamImage = teamImage;
    if (p.confidence !== undefined && p.confidence !== null) pickInfo.confidence = p.confidence;
    if (p.tiebreakerTotal !== undefined && p.tiebreakerTotal !== null) pickInfo.tiebreakerTotal = p.tiebreakerTotal;
    if (p.pick && typeof p.pick === 'object' && p.pick.teamId && p.pick.teamId !== teamId) {
      pickInfo.pick = p.pick;
    }

    stats[uid].weekly[week].picks.push(pickInfo);

    if (p.status === 'WIN') {
      stats[uid].wins += 1;
      stats[uid].points += pointsEarned;
      stats[uid].weekly[week].wins += 1;
      stats[uid].weekly[week].points += pointsEarned;
    } else if (p.status === 'LOSS') {
      stats[uid].losses += 1;
      stats[uid].weekly[week].losses += 1;
    } else if (p.status === 'PUSH') {
      stats[uid].pushes += 1;
      stats[uid].weekly[week].pushes += 1;
    }
  });

  // Format Season Standings
  const sortedSeason = Object.values(stats)
    .sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (a.losses !== b.losses) return a.losses - b.losses;
      return a.username.localeCompare(b.username);
    })
    .map((s, idx) => {
      const totalDecided = s.wins + s.losses;
      const winPct = totalDecided > 0 ? ((s.wins / totalDecided) * 100).toFixed(1) + '%' : '0.0%';
      // In season standings, attach currentWeek picks to participant.picks
      // (Full weekly breakdown for each week is indexed in weeklyRecord[w] without massive duplicate payload)
      const currentWeekPicks = s.weekly[currentWeek]?.picks || [];

      // Calculate remaining potential points and possible total across all participant's picks
      let remainingPoints = 0;
      Object.values(s.weekly).forEach(wObj => {
        wObj.picks.forEach((pk: any) => {
          if (!pk.status || pk.status === 'PENDING') {
            remainingPoints += (pk.confidence !== undefined && pk.confidence !== null ? Number(pk.confidence) : 1);
          }
        });
      });
      const possibleTotalPoints = s.points + remainingPoints;

      return {
        id: s.uid,
        uid: s.uid,
        rank: idx + 1,
        name: s.displayName || s.username,
        username: s.username,
        displayName: s.displayName,
        avatar: s.avatar,
        points: s.points,
        remainingPoints,
        possibleTotalPoints,
        wins: s.wins,
        losses: s.losses,
        pushes: s.pushes,
        totalPicks: s.totalPicks,
        winPct,
        picks: currentWeekPicks
      };
    });

  // Format Weekly Standings
  const allWeeks = new Set<number>();
  allWeeks.add(currentWeek);
  matchupsMap.forEach(m => {
    if (m.week !== undefined && m.week !== null) allWeeks.add(m.week);
  });
  allPicks.forEach(p => {
    if (p.week !== undefined && p.week !== null) allWeeks.add(p.week);
  });

  const weeklyRecord: Record<number, LeaderboardParticipant[]> = {};

  Array.from(allWeeks).sort((a, b) => a - b).forEach(w => {
    const weekSorted = Object.values(stats)
      .map(s => {
        const wStat = s.weekly[w] || {
          points: 0,
          wins: 0,
          losses: 0,
          pushes: 0,
          totalPicks: 0,
          tbValue: 0,
          tbDisplay: '-',
          picks: []
        };
        const totalDecided = wStat.wins + wStat.losses;
        const winPct = totalDecided > 0 ? ((wStat.wins / totalDecided) * 100).toFixed(1) + '%' : '0.0%';

        let remainingPoints = 0;
        wStat.picks.forEach((pk: any) => {
          if (!pk.status || pk.status === 'PENDING') {
            remainingPoints += (pk.confidence !== undefined && pk.confidence !== null ? Number(pk.confidence) : 1);
          }
        });
        const possibleTotalPoints = wStat.points + remainingPoints;

        return {
          id: s.uid,
          uid: s.uid,
          rank: 1,
          name: s.displayName || s.username,
          username: s.username,
          displayName: s.displayName,
          avatar: s.avatar,
          points: wStat.points,
          remainingPoints,
          possibleTotalPoints,
          wins: wStat.wins,
          losses: wStat.losses,
          pushes: wStat.pushes,
          totalPicks: wStat.totalPicks,
          winPct,
          picks: wStat.picks
        };
      })
      .sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        if (b.wins !== a.wins) return b.wins - a.wins;
        if (a.losses !== b.losses) return a.losses - b.losses;
        return a.username.localeCompare(b.username);
      })
      .map((item, idx) => ({ ...item, rank: idx + 1 }));

    weeklyRecord[w] = weekSorted;
  });

  const leaderboardDoc: CampaignLeaderboardDoc = {
    campaignId: canonicalId,
    campaignName: campName,
    currentWeek,
    totalParticipants: uids.length,
    updatedAt: Date.now(),
    season: sortedSeason,
    weeks: weeklyRecord
  };

  // Strip undefined values before persisting to Firestore
  let cleanDoc = JSON.parse(JSON.stringify(leaderboardDoc));

  // Write static document to Firestore pickemLeaderboards collection for canonical ID and clean slug aliases
  try {
    const validSlugs = new Set<string>();
    validSlugs.add(canonicalId);
    aliases.forEach(a => {
      // Only persist clean alphanumeric slug identifiers, never raw strings with spaces or test
      if (!a.includes(' ') && a.length > 0 && a !== 'test') {
        validSlugs.add(a);
      }
    });

    const allWeekKeys = Object.keys(weeklyRecord).map(Number);

    // Write individual weekly documents for every week: pickemLeaderboards/${canonicalId}_w${w}
    // Only write weekly documents for canonicalId (and direct campaign aliases like 'yes_day_2026') to avoid N*M doc write multiplication
    const weeklyDocTargets = new Set<string>();
    weeklyDocTargets.add(canonicalId);
    if (validSlugs.has('yes_day_2026')) weeklyDocTargets.add('yes_day_2026');
    if (validSlugs.has('charity')) weeklyDocTargets.add('charity');

    for (const targetId of weeklyDocTargets) {
      await Promise.all(
        allWeekKeys.map(wNum =>
          adminDb.collection('pickemLeaderboards').doc(`${targetId}_w${wNum}`).set({
            campaignId: targetId,
            week: wNum,
            updatedAt: Date.now(),
            participants: weeklyRecord[wNum] || []
          }).catch(e => console.warn(`[LeaderboardService] Error writing week ${wNum} doc for ${targetId}:`, e))
        )
      );
    }

    // Safety guard: Ensure cleanDoc strictly stays under 800,000 bytes (Firestore hard limit is 1,048,576 bytes)
    let docSize = Buffer.byteLength(JSON.stringify(cleanDoc));
    if (docSize > 800000) {
      console.warn(`[LeaderboardService] Leaderboard doc size ${docSize} bytes exceeds 800KB. Trimming older weeks from root document (weeks are safely persisted in ${canonicalId}_w* subdocs).`);
      const trimmedWeeks: Record<number, LeaderboardParticipant[]> = {};
      const keepMinWeek = Math.max(1, currentWeek - 4);
      allWeekKeys.forEach(w => {
        if (w >= keepMinWeek) {
          trimmedWeeks[w] = weeklyRecord[w];
        }
      });
      cleanDoc.weeks = trimmedWeeks;
      docSize = Buffer.byteLength(JSON.stringify(cleanDoc));
      console.log(`[LeaderboardService] Trimmed root doc size to ${docSize} bytes.`);
    }

    await Promise.all(
      Array.from(validSlugs).map(targetId =>
        adminDb.collection('pickemLeaderboards').doc(targetId).set(cleanDoc)
      )
    );
    console.log(`[LeaderboardService] Successfully persisted static leaderboard for ${canonicalId} (${docSize} bytes)`);
  } catch (e) {
    console.error('[LeaderboardService] Failed to persist static leaderboard to Firestore:', e);
  }

  // Update memory cache
  aliases.forEach(alias => {
    memoryCache.set(alias, { doc: leaderboardDoc, timestamp: Date.now() });
  });
  memoryCache.set(canonicalId, { doc: leaderboardDoc, timestamp: Date.now() });

  return leaderboardDoc;
}

/**
 * Ensures picks whose game start time has passed or whose game is in-progress/final are marked isRevealed: true
 */
function dynamicallyRevealStartedPicks(doc: CampaignLeaderboardDoc): CampaignLeaderboardDoc {
  if (!doc) return doc;
  const now = Date.now();

  const updatePicksList = (picks?: any[]) => {
    if (!Array.isArray(picks)) return;
    for (const p of picks) {
      if (p.isRevealed === true) continue;
      if (p.status && p.status !== 'PENDING') {
        p.isRevealed = true;
        continue;
      }
      if (p.gameStatus && p.gameStatus !== 'STATUS_SCHEDULED') {
        p.isRevealed = true;
        continue;
      }
      if (p.startTime && typeof p.startTime === 'number' && p.startTime > 0 && now >= p.startTime) {
        p.isRevealed = true;
        continue;
      }
    }
  };

  if (Array.isArray(doc.season)) {
    for (const participant of doc.season) {
      updatePicksList(participant.picks);
    }
  }

  if (doc.weeks && typeof doc.weeks === 'object') {
    for (const weekKey of Object.keys(doc.weeks)) {
      const weekParticipants = doc.weeks[Number(weekKey)];
      if (Array.isArray(weekParticipants)) {
        for (const participant of weekParticipants) {
          updatePicksList(participant.picks);
        }
      }
    }
  }

  return doc;
}

/**
 * Retrieves the static leaderboard document with fast memory cache and Firestore fallback
 */
export async function getStaticPickemLeaderboard(campaignId: string, forceRefresh = false): Promise<CampaignLeaderboardDoc> {
  const adminDb = getAdminDb();
  const { canonicalId } = await getCampaignAliases(campaignId);

  // Check in-memory cache
  if (!forceRefresh) {
    const cached = memoryCache.get(canonicalId) || memoryCache.get(campaignId);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return dynamicallyRevealStartedPicks(cached.doc);
    }
  }

  // Check Firestore static document
  if (!forceRefresh && adminDb) {
    try {
      const docSnap = await adminDb.collection('pickemLeaderboards').doc(canonicalId).get();
      if (docSnap.exists) {
        const data = docSnap.data() as CampaignLeaderboardDoc;
        memoryCache.set(canonicalId, { doc: data, timestamp: Date.now() });
        memoryCache.set(campaignId, { doc: data, timestamp: Date.now() });
        return dynamicallyRevealStartedPicks(data);
      }
    } catch (e) {
      console.warn(`[LeaderboardService] Error reading static leaderboard for ${canonicalId}:`, e);
    }
  }

  // Generate fresh, save, and return
  const fresh = await generateAndSavePickemLeaderboard(canonicalId);
  return dynamicallyRevealStartedPicks(fresh);
}
