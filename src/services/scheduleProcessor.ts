
const resolveImage = (existingImage: string | undefined, scrapedImage: string | undefined) => {
    if (!scrapedImage || scrapedImage === '/logo.png') return existingImage || scrapedImage;
    if (scrapedImage.includes('usa.png') && existingImage && !existingImage.includes('usa.png') && existingImage !== '/logo.png') {
        return existingImage;
    }
    return scrapedImage || existingImage;
};

import { adminDb } from '../lib/firebase-admin.js';
import { isBeforeThursdaySpreadLock } from '../utils/footballWeek.js';
import { getMatchupStartTime, resolveOddsThresholds } from '../utils/matchupUtils.js';
import { ScraperConfig } from '../types/odds.js';
import { generateAndSavePickemLeaderboard } from './pickemLeaderboardService.js';
import { NOTIFICATION_URLS } from '../utils/notificationUrls.js';

export async function cancelQueuedPicksForPropDoc(adminDb: any, propDoc: any, batch?: any): Promise<number> {
    let localBatch = batch || adminDb.batch();
    let opCount = 0;
    let hasValidPicks = false;

    const pendingPicksSnap = await adminDb.collection('picks')
        .where('matchupId', '==', propDoc.id)
        .where('status', '==', 'PENDING')
        .get();

    for (const pickDoc of pendingPicksSnap.docs) {
        const pickData = pickDoc.data();
        const userPicksSnap = await adminDb.collection('picks')
            .where('userId', '==', pickData.userId)
            .where('status', '==', 'PENDING')
            .orderBy('createdAt', 'asc')
            .get();
        const pickIndex = userPicksSnap.docs.findIndex((doc: any) => doc.id === pickDoc.id);
        if (pickIndex === 0) {
            hasValidPicks = true;
        }
        if (pickIndex > 0) {
            localBatch.delete(pickDoc.ref);
            opCount++;
            const userRef = adminDb.collection('users').doc(pickData.userId);
            const userDoc = await userRef.get();
            if (userDoc.exists && pickData.links > 0) {
                const userData = userDoc.data();
                localBatch.update(userRef, { links: (userData.links || 0) + pickData.links, updatedAt: Date.now() });
                const logRef = adminDb.collection('linkTransactions').doc();
                localBatch.set(logRef, {
                    userId: pickData.userId,
                    username: userData.username || userData.name || 'Unknown User',
                    type: 'PICK_CANCELLED',
                    amount: pickData.links,
                    description: `Wager refunded for cancelled pick on ${propDoc.data()?.title || 'player prop'}`,
                    createdAt: Date.now()
                });
                opCount += 2;
            }
            const notificationsRef = adminDb.collection('notifications').doc();
            localBatch.set(notificationsRef, {
                title: 'Queued Pick Cancelled ⏱️',
                body: `Your queued pick on ${propDoc.data()?.title || 'a player prop'} was cancelled because the game started before it became your active pick. Your wager of ${pickData.links || 0} links was refunded.`,
                audience: 'USER',
                targetUserId: pickData.userId,
                status: 'PENDING',
                data: {
                    url: NOTIFICATION_URLS.MAIN_PICKS,
                    type: 'PICK_CANCELLED',
                },
                scheduledTime: Date.now(),
                createdAt: Date.now()
            });
            opCount++;
        }
    }

    if (!batch && opCount > 0) {
        await localBatch.commit();
    }
    return opCount;
}

export async function processDependentProps(adminDb: any, gameId: string | number): Promise<void> {
    try {
        const gameIdStr = String(gameId);
        const gameIdNum = Number(gameId);
        const gameIds: (string | number)[] = Array.from(new Set([
            gameIdStr,
            ...(!isNaN(gameIdNum) ? [gameIdNum] : [])
        ])).filter(Boolean);

        if (gameIds.length === 0) return;

        // Also check if gameId itself is the ID of a matchup
        const matchupsColl = adminDb.collection('matchups');
        let directPropDoc: any = null;
        if (typeof matchupsColl.doc === 'function') {
            const docRef = matchupsColl.doc(gameIdStr);
            if (docRef && typeof docRef.get === 'function') {
                directPropDoc = await docRef.get().catch(() => null);
            }
        }

        const propsASnap = await matchupsColl
            .where('metadata.optionA.gameId', 'in', gameIds)
            .get();
        const propsBSnap = await matchupsColl
            .where('metadata.optionB.gameId', 'in', gameIds)
            .get();
        
        const propDocs = [...propsASnap.docs, ...propsBSnap.docs];
        if (directPropDoc && directPropDoc.exists) {
            propDocs.push(directPropDoc);
        }
        const uniqueProps = Array.from(new Map(propDocs.map(d => [d.id, d])).values());

        if (uniqueProps.length === 0) return;

        let batch = adminDb.batch();
        let opCount = 0;

        for (const propDoc of uniqueProps) {
            let hasValidPicks = false;

            const pendingPicksSnap = await adminDb.collection('picks')
                .where('matchupId', '==', propDoc.id)
                .where('status', '==', 'PENDING')
                .get();
            
            for (const pickDoc of pendingPicksSnap.docs) {
                const pickData = pickDoc.data();
                const userPicksSnap = await adminDb.collection('picks')
                    .where('userId', '==', pickData.userId)
                    .where('status', '==', 'PENDING')
                    .orderBy('createdAt', 'asc')
                    .get();
                const pickIndex = userPicksSnap.docs.findIndex(doc => doc.id === pickDoc.id);
                if (pickIndex === 0) {
                    hasValidPicks = true;
                }
                if (pickIndex > 0) {
                    batch.delete(pickDoc.ref);
                    opCount++;
                    const userRef = adminDb.collection('users').doc(pickData.userId);
                    const userDoc = await userRef.get();
                    if (userDoc.exists && pickData.links > 0) {
                        const userData = userDoc.data();
                        batch.update(userRef, { links: (userData.links || 0) + pickData.links, updatedAt: Date.now() });
                        const logRef = adminDb.collection('linkTransactions').doc();
                        batch.set(logRef, {
                            userId: pickData.userId,
                            username: userData.username || userData.name || 'Unknown User',
                            type: 'PICK_CANCELLED',
                            amount: pickData.links,
                            description: `Wager refunded for cancelled pick on ${propDoc.data().title || 'player prop'}`,
                            createdAt: Date.now()
                        });
                        opCount += 2;
                    }
                    const notificationsRef = adminDb.collection('notifications').doc();
                    batch.set(notificationsRef, {
                        title: 'Queued Pick Cancelled ⏱️',
                        body: `Your queued pick on ${propDoc.data().title || 'a player prop'} was cancelled because the game started before it became your active pick. Your wager of ${pickData.links || 0} links was refunded.`,
                        audience: 'USER',
                        targetUserId: pickData.userId,
                        status: 'PENDING',
                        data: {
                            url: NOTIFICATION_URLS.MAIN_PICKS,
                            type: 'PICK_CANCELLED',
                        },
                        scheduledTime: Date.now(),
                        createdAt: Date.now()
                    });
                    opCount++;
                }
            }

            // Also check if there are any valid pickem picks for this matchup
            if (!hasValidPicks) {
                const pickemPicksColl = adminDb.collection('pickemPicks');
                if (pickemPicksColl && typeof pickemPicksColl.where === 'function') {
                    const pickemPicksSnap = await pickemPicksColl
                        .where('matchupId', '==', propDoc.id)
                        .limit(1)
                        .get();
                    if (pickemPicksSnap && !pickemPicksSnap.empty) {
                        hasValidPicks = true;
                    }
                }
            }

            const propData = propDoc.data();
            if (propData.adminOverride) {
                continue;
            }

            if (hasValidPicks) {
                batch.update(propDoc.ref, { status: 'STATUS_IN_PROGRESS', statusDesc: 'In Progress', updatedAt: Date.now() });
            } else {
                batch.update(propDoc.ref, { status: 'STATUS_IN_PROGRESS', statusDesc: 'In Progress', abandoned: true, active: false, updatedAt: Date.now() });
            }
            opCount++;

            if (opCount >= 450) {
                    await batch.commit();
                    batch = adminDb.batch();
                    opCount = 0;
            }
        }

        if (opCount > 0) {
            await batch.commit();
        }
    } catch (error) {
        console.error(`Error processing dependent props for gameId ${gameId}:`, error);
    }
}

import { gradeMatchups } from './grader.js';
import { gradePickemMatchups } from './pickemGrader.js';
import { gradeLink4Matchups, processCompletedLink4Segments } from './link4Grader.js';
import { League, LeagueResponse, scrapeLeagueSchedules } from './espnScraper.js';

export { scrapeLeagueSchedules } from './espnScraper.js';
import { gradeBrackets } from './bracketGrader.js';

let cachedScraperConfig: { config: { maxMoneylineOdds?: number, sportOverrides?: Record<string, number> }, timestamp: number } | null = null;
const SCRAPER_CONFIG_TTL_MS = 60 * 60 * 1000;

let cachedPickemCampaigns: { map: Map<string, any>; timestamp: number } | null = null;
const PICKEM_CAMPAIGNS_TTL_MS = 5 * 60 * 1000;

let cachedInternalPickemMatchupIds: { ids: Set<string>; timestamp: number } | null = null;
const PICKEM_MATCHUP_IDS_TTL_MS = 5 * 60 * 1000;

export function invalidatePickemCampaignsCache() {
  cachedPickemCampaigns = null;
  cachedInternalPickemMatchupIds = null;
}

export async function syncLeagueSchedules(
  league: League,
  scoreboardOnly: boolean = false,
  specificDates?: string[],
  preloadedBracketMatchIds?: Set<string>,
  preloadedPickemMatchupIds?: Set<string>,
  preloadedLeagueSettings?: { active?: boolean }
): Promise<LeagueResponse> {
  // Horse racing is powered by Apify / Equibase, not ESPN. Never pass horse racing to ESPN scrapers.
  if (['HORSE_RACING', 'HORSE', 'EQUIBASE'].includes(String(league).toUpperCase())) {
    return {
      scoreMatchupsCreated: 0,
      existingMatchups: 0,
      matchupsUpdated: 0,
      gamesOnSchedule: 0,
      error: '',
      data: []
    };
  }

  let scraperConfig: ScraperConfig | undefined = undefined;
  if (adminDb) {
    const now = Date.now();
    if (cachedScraperConfig && (now - cachedScraperConfig.timestamp) < SCRAPER_CONFIG_TTL_MS) {
      scraperConfig = cachedScraperConfig.config;
    } else {
      try {
        const scraperSnap = await adminDb.collection('systemSettings').doc('scraper').get();
        if (scraperSnap.exists) {
          scraperConfig = scraperSnap.data() as ScraperConfig;
          cachedScraperConfig = { config: scraperConfig, timestamp: now };
        }
      } catch (e) {
        console.error("Error fetching scraper config", e);
      }
    }
  }

  const response = await scrapeLeagueSchedules(league, scoreboardOnly, scraperConfig, specificDates);

  if (response.data && response.data.length > 0 && adminDb) {
    try {
      let defaultActive = true;
      if (preloadedLeagueSettings !== undefined) {
        if (typeof preloadedLeagueSettings.active === 'boolean') {
          defaultActive = preloadedLeagueSettings.active;
        }
      } else {
        const leagueSettingsSnap = await adminDb.collection('leagueSettings').doc(league).get();
        if (leagueSettingsSnap.exists) {
          const settings = leagueSettingsSnap.data();
          if (settings && typeof settings.active === 'boolean') {
            defaultActive = settings.active;
          }
        }
      }

      // Gather bracket match IDs to force activity
      const bracketMatchIds = preloadedBracketMatchIds || new Set<string>();
      if (!preloadedBracketMatchIds) {
          try {
            const bracketsSnap = await adminDb.collection('brackets').where('status', 'in', ['OPEN', 'LOCKED', 'ACTIVE']).get();
            for (const doc of bracketsSnap.docs) {
              const bData = doc.data();
              if (bData.matchIds) {
                Object.values(bData.matchIds).forEach(id => {
                   if (id) bracketMatchIds.add(String(id));
                });
              }
            }
          } catch (err) {
            console.error("Error fetching bracket match IDs", err);
          }
      }

      // Gather pickem match IDs to force activity
      let pickemMatchupIds = preloadedPickemMatchupIds;
      if (!pickemMatchupIds) {
          const nowMs = Date.now();
          if (cachedInternalPickemMatchupIds && (nowMs - cachedInternalPickemMatchupIds.timestamp) < PICKEM_MATCHUP_IDS_TTL_MS) {
              pickemMatchupIds = cachedInternalPickemMatchupIds.ids;
          } else {
              pickemMatchupIds = new Set<string>();
              try {
                  const pickemMatchupsSnap = await adminDb.collection('pickemMatchups').where('status', 'in', ['STATUS_SCHEDULED', 'STATUS_IN_PROGRESS', 'STATUS_POSTPONED']).get();
                  for (const doc of pickemMatchupsSnap.docs) {
                      const gameId = doc.data().gameId;
                      if (gameId) pickemMatchupIds.add(String(gameId));
                  }
                  cachedInternalPickemMatchupIds = { ids: pickemMatchupIds, timestamp: nowMs };
              } catch (err) {
                  console.error("Error fetching pickem match IDs", err);
                  if (cachedInternalPickemMatchupIds) {
                      pickemMatchupIds = cachedInternalPickemMatchupIds.ids;
                  }
              }
          }
      }

      const existingMap = new Map<string, any>();
      const gameIds = response.data.map(m => m.gameId).filter(id => id);

      // Batch fetch existing matchups using primary keys via adminDb.getAll first (falling back to 'in' query)
      if (gameIds.length > 0) {
        const matchupsRef = adminDb.collection('matchups');
        for (let i = 0; i < gameIds.length; i += 30) {
          const chunk = gameIds.slice(i, i + 30);
          const foundChunkGameIds = new Set<string>();

          if (typeof adminDb.getAll === 'function') {
            try {
              const docRefs = chunk.map(id => matchupsRef.doc(id));
              const docSnaps = await adminDb.getAll(...docRefs);
              docSnaps.forEach(d => {
                if (d && (d as any).exists) {
                  const data = d.data();
                  const gId = data?.gameId || d.id;
                  foundChunkGameIds.add(gId);
                  if (!existingMap.has(gId) || data?.league === league) {
                    existingMap.set(gId, d);
                  }
                }
              });
            } catch (getAllErr) {
              console.warn('[scheduleProcessor] adminDb.getAll failed, falling back to query:', getAllErr);
            }
          }

          const remainingChunk = chunk.filter(id => !foundChunkGameIds.has(id));
          if (remainingChunk.length > 0) {
            const chunkSnap = await matchupsRef.where('gameId', 'in', remainingChunk).get();
            chunkSnap.docs.forEach(d => {
              const data = d.data();
              // Match gameId: prefer matching same league, but store any matching gameId so we don't insert duplicate or cross-contaminate
              if (!existingMap.has(data.gameId) || data.league === league) {
                existingMap.set(data.gameId, d);
              }
            });
          }
        }
      } else if (league === 'PGA') {
        // PGA scraped data doesn't have gameIds, so we need to fetch all active PGA matchups recently scheduled
        const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
        const pgaSnap = await adminDb.collection('matchups')
          .where('league', '==', 'PGA')
          .where('active', '==', true)
          .get();

        pgaSnap.docs.forEach(d => {
          const data = d.data();
          if ((data.status === 'STATUS_IN_PROGRESS' || (data.startTime && data.startTime > fourteenDaysAgo)) && !data.abandoned) {
             existingMap.set(data.gameId, d);
          }
        });
      }

      let batch = adminDb.batch();
      let opCount = 0;
      let newCount = 0;
      let updateCount = 0;
      const matchupsToGrade: any[] = [];
      const matchupsToSyncToPickem: any[] = [];
      const scrapedGameIds = new Set<string>();

      let fifaBracketUpdates: Record<string, { oldHome: string, newHome: string, oldAway: string, newAway: string }> = {};

      // OPTIMIZATION: Only pre-fetch deactivation picks for games that are currently active in Firestore
      // but whose scraped state or status might trigger deactivation, rather than every scraped game
      const deactivationGameIds = response.data
        .filter((m: any) => {
          if (m.isRawPGAData || scoreboardOnly) return false;
          const existingDoc = existingMap.get(m.gameId);
          if (!existingDoc) return false;
          const existingData = existingDoc.data();
          // If already inactive or abandoned, no need to check picks for deactivation
          if (!existingData.active || existingData.abandoned) return false;
          // Only check if scrapedMatchup is inactive or status is changing towards final/canceled
          if (!m.active || m.status === 'STATUS_FINAL' || m.status === 'STATUS_POSTPONED') {
            return true;
          }
          return false;
        })
        .map((m: any) => m.gameId)
        .filter(Boolean);

      const deactivationPicksCache = new Map<string, boolean>();
      if (deactivationGameIds.length > 0) {
         const chunk = 20;
         for (let i = 0; i < deactivationGameIds.length; i += chunk) {
             const batchIds = deactivationGameIds.slice(i, i + chunk);
             await Promise.all(batchIds.map(async (gameId) => {
                 const existingDoc = existingMap.get(gameId);
                 const targetIds = Array.from(new Set([gameId, existingDoc?.id])).filter(Boolean);
                 const picksSnap = await adminDb.collection('picks').where('matchupId', 'in', targetIds).limit(1).get();
                 const pickemPicksSnap = await adminDb.collection('pickemPicks').where('matchupId', 'in', targetIds).limit(1).get();
                 const hasPicks = !picksSnap.empty || !pickemPicksSnap.empty;
                 deactivationPicksCache.set(gameId, hasPicks);
                 if (existingDoc?.id) {
                   deactivationPicksCache.set(existingDoc.id, hasPicks);
                 }
             }));
         }
      }

      // OPTIMIZATION: Pre-fetch spread picks concurrently (for existing SPREAD games or games transitioning to SPREAD)
      const spreadUpdateGameIds = response.data.filter((m: any) => {
         const existingDoc = existingMap.get(m.gameId);
         if (!existingDoc) return false;
         const data = existingDoc.data();
         if (data.type === 'SPREAD' && m.metadata?.spread !== undefined && m.metadata.spread !== data.metadata?.spread) {
             return true;
         }
         if (data.type !== 'SPREAD' && m.type === 'SPREAD') {
             return true;
         }
         return false;
      }).map((m: any) => m.gameId);

      const spreadUpdatePicksCache = new Map<string, boolean>();
      if (spreadUpdateGameIds.length > 0) {
         const chunk = 20;
         for (let i = 0; i < spreadUpdateGameIds.length; i += chunk) {
             const batchIds = spreadUpdateGameIds.slice(i, i + chunk);
             await Promise.all(batchIds.map(async (gameId) => {
                 const existingDoc = existingMap.get(gameId);
                 const targetIds = Array.from(new Set([gameId, existingDoc?.id])).filter(Boolean);
                 const picksSnap = await adminDb.collection('picks').where('matchupId', 'in', targetIds).limit(1).get();
                 const pickemPicksSnap = await adminDb.collection('pickemPicks').where('matchupId', 'in', targetIds).limit(1).get();
                 const hasPicks = !picksSnap.empty || !pickemPicksSnap.empty;
                 spreadUpdatePicksCache.set(gameId, hasPicks);
                 if (existingDoc?.id) {
                   spreadUpdatePicksCache.set(existingDoc.id, hasPicks);
                 }
             }));
         }
      }

      // OPTIMIZATION: Pre-fetch STATS summaries concurrently
      const statsCache = new Map<string, any>();
      const statsMatchupsToFetch = response.data.filter((m: any) => {
          if (m.isRawPGAData) return false;
          const gameId = m.gameId;
          const existingDoc = existingMap.get(gameId);
          if (existingDoc && existingDoc.data().type === 'STATS' && (league === 'NFL' || league === 'CFB')) {
              if (['STATUS_FINAL', 'STATUS_IN_PROGRESS'].includes(m.status)) {
                  return true;
              }
          }
          return false;
      });

      if (statsMatchupsToFetch.length > 0) {
         const chunk = 10;
         for (let i = 0; i < statsMatchupsToFetch.length; i += chunk) {
             const batchMatchups = statsMatchupsToFetch.slice(i, i + chunk);
             await Promise.all(batchMatchups.map(async (m: any) => {
                 try {
                     const sportStr = league === 'NFL' ? 'nfl' : 'college-football';
                     const summaryUrl = `https://site.api.espn.com/apis/site/v2/sports/football/${sportStr}/summary?event=${m.gameId}`;
                     const summaryRes = await fetch(summaryUrl, { headers: { 'Accept': 'application/json' }});
                     const summaryData = await summaryRes.json();
                     statsCache.set(m.gameId, summaryData);
                 } catch (e) {
                     console.error('Error prefetching stats', e);
                 }
             }));
         }
      }


      for (const scrapedMatchup of response.data) {
        if (scrapedMatchup.isRawPGAData) {
          const competitors = scrapedMatchup.competition.competitors || [];

          for (const [existingGameId, doc] of existingMap.entries()) {
            const data = doc.data();
            if (data.league !== 'PGA' || data.abandoned) continue;

            const homeGolferId = data.homeTeam?.id;
            const awayGolferId = data.awayTeam?.id;

            const homeComp = competitors.find((c: any) => String(c.id) === homeGolferId);
            const awayComp = competitors.find((c: any) => String(c.id) === awayGolferId);

            if (homeComp && awayComp) {
              const period = data.metadata?.period || 1;
              const holes = data.metadata?.holes || 18;
              const isRoundScore = data.metadata?.matchupType === 'ROUND_SCORE';
              const isThruHolesMatchup = ['THRU_HOLES', 'BIRDIES_THRU_HOLES', 'EAGLES_THRU_HOLES', 'PARS_THRU_HOLES', 'BOGEYS_THRU_HOLES'].includes(data.metadata?.matchupType);
              const matchupType = data.metadata?.matchupType;

              let homeScore = 0;
              let awayScore = 0;

              let homeFinal = false;
              let awayFinal = false;
              let homeStarted = false;
              let awayStarted = false;

              let homeFrozenScore = data.metadata?.homeFinalScore;
              let awayFrozenScore = data.metadata?.awayFinalScore;

              const parseGolfScore = (val: any) => {
                 if (val === null || val === undefined) return 0;
                 const strVal = String(val).toUpperCase();
                 if (strVal === 'E' || strVal === 'EVEN' || strVal === 'WD' || strVal === 'MC') return 0;
                 const parsed = parseFloat(strVal);
                 return isNaN(parsed) ? 0 : parsed;
              };

              const parseGolfStatCount = (lsHoles: any[], targetHoles: number, statType: string) => {
                 if (!lsHoles || lsHoles.length === 0) return 0;
                 let count = 0;
                 let holesProcessed = 0;
                 for (const h of lsHoles) {
                    if (holesProcessed >= targetHoles) break;
                    if (h && h.scoreType && h.scoreType.displayValue) {
                        const val = h.scoreType.displayValue;
                        if (statType === 'BIRDIES_THRU_HOLES') {
                            if (val === '-1' || val === '-2' || val === '-3') count++; // Birdie or better
                        } else if (statType === 'EAGLES_THRU_HOLES') {
                            if (val === '-2' || val === '-3') count++; // Eagle or better
                        } else if (statType === 'PARS_THRU_HOLES') {
                            if (val === 'E') count++; // Pars
                        } else if (statType === 'BOGEYS_THRU_HOLES') {
                            if (val === '+1' || val === '+2' || val === '+3' || val === '+4') count++; // Bogey or worse
                        }
                    }
                    holesProcessed++;
                 }
                 return count;
              };

              const isTournamentPost = scrapedMatchup.competition?.status?.type?.name === 'STATUS_FINAL' || scrapedMatchup.competition?.status?.type?.completed === true;
              const isHomeWD = homeComp?.status?.type?.name === 'STATUS_WITHDRAWN' || homeComp?.status?.type?.name === 'STATUS_CUT' || homeComp?.status?.type?.name === 'STATUS_DQ';
              const isAwayWD = awayComp?.status?.type?.name === 'STATUS_WITHDRAWN' || awayComp?.status?.type?.name === 'STATUS_CUT' || awayComp?.status?.type?.name === 'STATUS_DQ';

              if (isRoundScore || isThruHolesMatchup) {
                 const homeLs = homeComp.linescores?.find((ls: any) => ls.period === period);
                 const awayLs = awayComp.linescores?.find((ls: any) => ls.period === period);

                 if (isThruHolesMatchup && matchupType !== 'THRU_HOLES') {
                     homeScore = homeLs ? parseGolfStatCount(homeLs.holes, holes, matchupType) : 0;
                     awayScore = awayLs ? parseGolfStatCount(awayLs.holes, holes, matchupType) : 0;
                 } else {
                     homeScore = homeLs ? parseGolfScore(homeLs.displayValue || homeLs.value) : 0;
                     awayScore = awayLs ? parseGolfScore(awayLs.displayValue || awayLs.value) : 0;
                 }

                 const now = Date.now();

                 const hasHomeHoles = homeLs?.holes && homeLs.holes.length > 0;
                 const isHomeRoundIn = homeComp.status?.period === period && homeComp.status?.type?.state === 'in';
                 homeStarted = hasHomeHoles || isHomeRoundIn;

                 const hasAwayHoles = awayLs?.holes && awayLs.holes.length > 0;
                 const isAwayRoundIn = awayComp.status?.period === period && awayComp.status?.type?.state === 'in';
                 awayStarted = hasAwayHoles || isAwayRoundIn;

                 // If the whole tournament is post or they have finished their specific round
                 // Note: ESPN doesn't always cleanly mark individual rounds as 'post', so we rely on teeTimes and general status if needed
                 // But typically if they are on a later round, the previous round is final.
                 const currentRound = homeComp.status?.period || 1;
                 const isHomeRoundDone = isTournamentPost || isHomeWD || (currentRound === period && homeComp.status?.type?.state === 'post') || currentRound > period || (currentRound === period && homeComp.status?.type?.completed);

                 const awayCurrentRound = awayComp.status?.period || 1;
                 const isAwayRoundDone = isTournamentPost || isAwayWD || (awayCurrentRound === period && awayComp.status?.type?.state === 'post') || awayCurrentRound > period || (awayCurrentRound === period && awayComp.status?.type?.completed);

                 if (isThruHolesMatchup) {
                    if (isHomeRoundDone || (currentRound === period && (homeComp.status?.thru || 0) >= holes)) {
                        homeFinal = true;
                    }
                    if (isAwayRoundDone || (awayCurrentRound === period && (awayComp.status?.thru || 0) >= holes)) {
                        awayFinal = true;
                    }
                 } else {
                    homeFinal = isHomeRoundDone;
                    awayFinal = isAwayRoundDone;
                 }

              } else {
                 homeScore = parseGolfScore(homeComp.score?.displayValue || homeComp.score?.value || homeComp.score);
                 awayScore = parseGolfScore(awayComp.score?.displayValue || awayComp.score?.value || awayComp.score);

                 if (isTournamentPost || isHomeWD) homeFinal = true;
                 if (isTournamentPost || isAwayWD) awayFinal = true;

                 if (homeComp.status?.type?.state === 'in' || homeFinal) homeStarted = true;
                 if (awayComp.status?.type?.state === 'in' || awayFinal) awayStarted = true;
              }

              if (homeFrozenScore !== undefined) {
                 homeScore = homeFrozenScore;
                 homeFinal = true;
              } else if (isThruHolesMatchup && homeFinal) {
                 homeFrozenScore = homeScore;
              }

              if (awayFrozenScore !== undefined) {
                 awayScore = awayFrozenScore;
                 awayFinal = true;
              } else if (isThruHolesMatchup && awayFinal) {
                 awayFrozenScore = awayScore;
              }

              let newStatus = data.status;
              let newActive = data.active;
              let newAbandoned = data.abandoned;

              if (homeFinal && awayFinal) {
                newStatus = 'STATUS_FINAL';
              } else if (homeStarted || awayStarted) {
                newStatus = 'STATUS_IN_PROGRESS';
              }

              let currentThruDesc = 'In Progress';
              if (newStatus === 'STATUS_IN_PROGRESS') {
                const homeThru = homeComp.status?.thru || 0;
                const awayThru = awayComp.status?.thru || 0;
                let minThru = 0;

                if (homeThru > 0 && awayThru > 0) {
                  minThru = Math.min(homeThru, awayThru);
                } else if (homeThru > 0) {
                  minThru = homeThru;
                } else if (awayThru > 0) {
                  minThru = awayThru;
                }

                if (minThru > 0) {
                  currentThruDesc = `THRU ${minThru}`;
                } else if (data.startTime && Date.now() > data.startTime + 15 * 60 * 1000) {
                  currentThruDesc = 'Delayed';
                }
              }

              let isMetadataChanged = false;
              if (isThruHolesMatchup) {
                  if (homeFrozenScore !== data.metadata?.homeFinalScore || awayFrozenScore !== data.metadata?.awayFinalScore) {
                      isMetadataChanged = true;
                  }
              }

              // FORCE skip update if abandoned
          if (data.abandoned === true && !pickemMatchupIds.has(existingGameId) && !bracketMatchIds.has(existingGameId)) { continue; }
          const isProtected = pickemMatchupIds.has(existingGameId) || bracketMatchIds.has(existingGameId);
          const expectedStatusDesc = newStatus === 'STATUS_FINAL' ? 'Final' : newStatus === 'STATUS_IN_PROGRESS' ? currentThruDesc : 'Upcoming';
          const isGolfClockOnlyChange = data.status === 'STATUS_IN_PROGRESS' &&
                  newStatus === 'STATUS_IN_PROGRESS' &&
                  data.homeTeam?.score === homeScore &&
                  data.awayTeam?.score === awayScore &&
                  data.statusDesc !== expectedStatusDesc &&
                  (Date.now() - (data.updatedAt || 0)) < (10 * 60 * 1000);

          const needsUpdate = (data.abandoned === true && isProtected) || data.status !== newStatus ||
                  (!isGolfClockOnlyChange && data.statusDesc !== expectedStatusDesc) ||
                  data.homeTeam?.score !== homeScore ||
                  data.awayTeam?.score !== awayScore ||
                  data.active !== newActive ||
                  data.abandoned !== newAbandoned ||
                  isMetadataChanged;

              if (needsUpdate) {
                const updateData: any = {
                  ...data,
                  status: newStatus,

                  statusDesc: newStatus === 'STATUS_FINAL' ? 'Final' : newStatus === 'STATUS_IN_PROGRESS' ? currentThruDesc : 'Upcoming',
                  active: data.adminOverride ? data.active : (isProtected ? true : newActive),
                  abandoned: data.adminOverride ? data.abandoned : (isProtected ? false : newAbandoned),
                  homeTeam: {
                      ...data.homeTeam,
                      ...scrapedMatchup.homeTeam,
                      score: homeScore
                  },
                  awayTeam: {
                      ...data.awayTeam,
                      ...scrapedMatchup.awayTeam,
                      score: awayScore
                  },
                  metadata: {
                      ...(data.metadata || {})
                  },
                  updatedAt: Date.now()
                };

                if (isThruHolesMatchup) {
                    if (homeFrozenScore !== undefined) updateData.metadata.homeFinalScore = homeFrozenScore;
                    if (awayFrozenScore !== undefined) updateData.metadata.awayFinalScore = awayFrozenScore;
                }

                const flattenedUpdate: any = {
                  active: updateData.active,
                  status: updateData.status,
                  statusDesc: updateData.statusDesc,
                  'homeTeam.score': updateData.homeTeam.score,
                  'awayTeam.score': updateData.awayTeam.score,
                  updatedAt: updateData.updatedAt
                };
                if (updateData.abandoned !== undefined) {
                    flattenedUpdate.abandoned = updateData.abandoned;
                }

                if (data.status === 'STATUS_SCHEDULED' && (newStatus === 'STATUS_IN_PROGRESS' || newStatus === 'STATUS_FINAL' || newStatus === 'STATUS_POSTPONED')) {
                  await processDependentProps(adminDb, existingGameId);
                  const pendingPicksSnap = await adminDb.collection('picks')
                    .where('matchupId', '==', existingGameId)
                    .where('status', '==', 'PENDING')
                    .get();

                  const pendingPickemPicksSnap = await adminDb.collection('pickemPicks')
                    .where('matchupId', '==', existingGameId)
                    .where('status', '==', 'PENDING')
                    .limit(1)
                    .get();

                  if (!data.adminOverride && pendingPicksSnap.empty && pendingPickemPicksSnap.empty) {
                    updateData.abandoned = true;
                    updateData.active = false;
                    flattenedUpdate.abandoned = true;
                    flattenedUpdate.active = false;
                  }
                }

                if (isThruHolesMatchup) {
                    if (homeFrozenScore !== undefined) flattenedUpdate['metadata.homeFinalScore'] = homeFrozenScore;
                    if (awayFrozenScore !== undefined) flattenedUpdate['metadata.awayFinalScore'] = awayFrozenScore;
                }

                Object.keys(flattenedUpdate).forEach(key => flattenedUpdate[key] === undefined && delete flattenedUpdate[key]);

                batch.update(doc.ref, flattenedUpdate);
                opCount++;
                updateCount++;

                if (newStatus === 'STATUS_FINAL' && data.status !== 'STATUS_FINAL') {
                  matchupsToGrade.push({ ...data, ...updateData, id: existingGameId, gameId: existingGameId });
                }

                matchupsToSyncToPickem.push({ ...data, ...updateData, id: existingGameId, gameId: existingGameId });

                if (opCount >= 500) {
                  await batch.commit();
                  batch = adminDb.batch();
                  opCount = 0;
                }
              } else if (data.status === 'STATUS_FINAL' || data.status === 'STATUS_POSTPONED') {
                matchupsToSyncToPickem.push({ ...data, id: existingGameId, gameId: existingGameId });
              }
            }
          }
          continue;
        }

        const gameId = scrapedMatchup.gameId;
        scrapedGameIds.add(gameId);
        const existingDoc = existingMap.get(gameId);

        if (existingDoc) {
          const existingData = existingDoc.data();

          // Removed continue check for abandoned games so that their scores still update.
          // This is necessary because they might be part of a Pick'em or Link4 campaign.
          // if (existingData.abandoned && scrapedMatchup.scrapedMatchup.league !== 'ATP' && scrapedMatchup.league !== 'WTA' && scrapedMatchup.league !== 'CRICKET' && scrapedMatchup.league !== 'RPL' && scrapedMatchup.league !== 'TUR') {
          //   if (existingData.status !== 'STATUS_SCHEDULED') {
          //     continue;
          //   }
          // }

          const isAdminOverride = Boolean(existingData.adminOverride);
          const hasExistingPicksOnGame = spreadUpdatePicksCache.get(gameId) === true || (existingDoc ? spreadUpdatePicksCache.get(existingDoc.id) === true : false);
          const isOngoingOrFinal = existingData.status === 'STATUS_IN_PROGRESS' || existingData.status === 'STATUS_FINAL';

          const shouldConvertToSpread = !isAdminOverride && !hasExistingPicksOnGame && !isOngoingOrFinal && existingData.type !== 'SPREAD' && scrapedMatchup.type === 'SPREAD';
          const shouldRevertFromSpread = !isAdminOverride && !hasExistingPicksOnGame && !isOngoingOrFinal && existingData.type === 'SPREAD' && scrapedMatchup.type !== 'SPREAD';

          // When transitioning between SPREAD and SCORE, determine title and hasCustomTitle:
          // 1. If switching to SPREAD: append ' - ATS' and flag newlyCustomizedTitle.
          // 2. If switching back to SCORE: remove auto-appended ' - ATS' (or use scrapedMatchup.title) and reset hasCustomTitle.
          // 3. Otherwise: preserve existing title if adminOverride or hasCustomTitle.
          let newTitle = (isAdminOverride || existingData.hasCustomTitle) ? existingData.title : scrapedMatchup.title;
          let newlyCustomizedTitle = false;
          let resetCustomTitle = false;

          if (shouldConvertToSpread) {
              const awayName = scrapedMatchup.awayTeam?.name || 'Away';
              const homeName = scrapedMatchup.homeTeam?.name || 'Home';
              newTitle = `${awayName} @ ${homeName} - ATS`;
              newlyCustomizedTitle = true;
          } else if (shouldRevertFromSpread) {
              newTitle = scrapedMatchup.title || (existingData.title ? existingData.title.replace(/\s*-\s*ATS$/i, '') : '');
              resetCustomTitle = true;
          }

          let homeScore = existingData.type === 'STATS' ? (existingData.homeTeam?.score ?? 0) : (scrapedMatchup.homeTeam?.score ?? existingData.homeTeam?.score ?? 0);
          let awayScore = existingData.type === 'STATS' ? (existingData.awayTeam?.score ?? 0) : (scrapedMatchup.awayTeam?.score ?? existingData.awayTeam?.score ?? 0);
          let newStatus = scrapedMatchup.status;
          let newStatusDesc = scrapedMatchup.statusDesc;

          if (existingData.type === 'STATS' && (league === 'NFL' || league === 'CFB')) {
              try {
                  const statCategory = existingData.metadata?.statCategory;
                  const statKey = existingData.metadata?.statKey;
                  if (statCategory && statKey) {
                      const summaryData = statsCache.get(existingData.gameId);
                      if (!summaryData) {
                          console.log('Skipping stats processing for', existingData.gameId, 'due to failed prefetch');
                          continue;
                      }

                      // We also might want to update status if ESPN says the game is final.
                      const gameInfoStatus = summaryData.header?.competitions?.[0]?.status?.type?.name;
                      if (gameInfoStatus) {
                         // Simplify status mapping for STATS props
                         if (gameInfoStatus.includes('FINAL')) {
                             newStatus = 'STATUS_FINAL';
                             newStatusDesc = summaryData.header?.competitions?.[0]?.status?.type?.shortDetail || 'Final';
                         } else if (gameInfoStatus.includes('IN_PROGRESS') || gameInfoStatus === 'STATUS_HALFTIME') {
                             newStatus = 'STATUS_IN_PROGRESS';
                             newStatusDesc = summaryData.header?.competitions?.[0]?.status?.type?.shortDetail || 'In Progress';
                         }
                      }

                      if (summaryData.header?.competitions?.[0]?.status?.period) {
                          const fetchedPeriod = summaryData.header.competitions[0].status.period;
                          const currentPeriod = existingData.metadata?.period || 0;
                          if (fetchedPeriod > currentPeriod) {
                              existingData.metadata = { ...existingData.metadata, period: fetchedPeriod };
                          }
                      }

                      if (summaryData.boxscore && summaryData.boxscore.players) {

                          const homeId = existingData.homeTeam?.id;
                          const awayId = existingData.awayTeam?.id;

                          for (const p of summaryData.boxscore.players) {
                              const statsList = p.statistics?.find((s: any) => s.name === statCategory);
                              if (statsList) {
                                  const keyIndex = statsList.keys ? statsList.keys.indexOf(statKey) : -1;
                                  if (keyIndex !== -1 && statsList.athletes) {
                                      for (const a of statsList.athletes) {
                                          if (String(a.athlete?.id) === homeId) {
                                              const statVal = parseFloat(a.stats[keyIndex]);
                                              if (!isNaN(statVal)) homeScore = statVal;
                                          }
                                          if (String(a.athlete?.id) === awayId) {
                                              const statVal = parseFloat(a.stats[keyIndex]);
                                              if (!isNaN(statVal)) awayScore = statVal;
                                          }
                                      }
                                  }
                              }
                          }
                      }
                  }
              } catch (e) {
                  console.error('Error fetching/parsing STATS for matchup', existingData.gameId, e);
              }
          }

          let finalActive = existingData.active;
          const hasPicks = deactivationPicksCache.get(gameId) || (existingDoc ? deactivationPicksCache.get(existingDoc.id) : false) || false;

          if (isAdminOverride) {
            // Respect admin override: Maintain the admin's active state
            finalActive = existingData.active;
          } else {
            let scraperActive = scrapedMatchup.active;
            const thirdPartyLeagues = ['ATP', 'WTA', 'RPL', 'TUR', 'ARG', 'BRA', 'LMX'];
            const oddsEnforcedLeagues = ['NFL', 'CFB', 'NBA', 'MBB', 'WBB'];
            const hasValidMlOdds = existingData.metadata?.mlHome !== undefined && existingData.metadata?.mlHome !== null &&
                                   existingData.metadata?.mlAway !== undefined && existingData.metadata?.mlAway !== null;

            if (hasPicks || existingData.manuallyActivated) {
              finalActive = true;
            } else if (thirdPartyLeagues.includes(scrapedMatchup.league)) {
              // For 3rd-party leagues (Tennis & Soccer like RPL, TUR, ARG, BRA, LMX), require valid moneyline odds under threshold to be active
              if (hasValidMlOdds) {
                const thresholds = resolveOddsThresholds(scraperConfig, scrapedMatchup.league);
                const mlH = parseInt(existingData.metadata.mlHome, 10);
                const mlA = parseInt(existingData.metadata.mlAway, 10);
                if (!isNaN(mlH) && !isNaN(mlA) && Math.abs(mlH) < thresholds.maxMoneylineOdds && Math.abs(mlA) < thresholds.maxMoneylineOdds) {
                  finalActive = true;
                } else {
                  finalActive = false;
                }
              } else {
                finalActive = false;
              }
            } else if (oddsEnforcedLeagues.includes(scrapedMatchup.league)) {
              // Strictly enforce odds criteria for Basketball (NBA, MBB, WBB) and Football (NFL, CFB):
              // Follow scraperActive directly (which verifies valid ML within threshold or spread <= 9.5).
              finalActive = scraperActive;
            } else if (!scoreboardOnly) {
              if (existingData.active && !scraperActive) {
                if (hasValidMlOdds) {
                  finalActive = true;
                } else {
                  finalActive = false;
                }
              } else if (!existingData.active && scraperActive) {
                finalActive = true;
              }
            }
          }

          if (!isAdminOverride) {
            if (hasPicks && newStatus !== 'STATUS_FINAL' && newStatus !== 'STATUS_POSTPONED') {
              finalActive = true;
            } else if (newStatus === 'STATUS_FINAL' || newStatus === 'STATUS_POSTPONED') {
              finalActive = false;
            }
          }

          // FORCE skip update if abandoned (unless a scheduled game is now active with valid odds, or is protected by picks/brackets)
          const shouldUnabandon = existingData.abandoned === true && scrapedMatchup.active === true && newStatus === 'STATUS_SCHEDULED';
          if (existingData.abandoned === true && !shouldUnabandon && !pickemMatchupIds.has(gameId) && !bracketMatchIds.has(gameId)) { continue; }
          const isProtected = pickemMatchupIds.has(gameId) || bracketMatchIds.has(gameId);
          const isClockOnlyChange = existingData.status === 'STATUS_IN_PROGRESS' &&
              newStatus === 'STATUS_IN_PROGRESS' &&
              existingData.homeTeam?.score === homeScore &&
              existingData.awayTeam?.score === awayScore &&
              existingData.statusDesc !== newStatusDesc &&
              !['MLB', 'CBASE', 'LLWS'].includes(league) &&
              (Date.now() - (existingData.updatedAt || 0)) < (10 * 60 * 1000);

          const existingStartTimeMs = getMatchupStartTime(existingData.startTime);
          const nowMs = Date.now();
          const isFarScheduledGame = existingData.status === 'STATUS_SCHEDULED' &&
              newStatus === 'STATUS_SCHEDULED' &&
              existingStartTimeMs > (nowMs + 6 * 60 * 60 * 1000);
          const isRecentlyUpdatedWithin120m = (nowMs - (existingData.updatedAt || 0)) < (120 * 60 * 1000);

          const hasCoreChange = (existingData.abandoned === true && (isProtected || shouldUnabandon)) ||
              existingData.status !== newStatus ||
              (!isClockOnlyChange && existingData.statusDesc !== newStatusDesc) ||
              existingData.startTime !== scrapedMatchup.startTime ||
              existingData.homeTeam?.score !== homeScore ||
              existingData.awayTeam?.score !== awayScore ||
              (!isAdminOverride && existingData.title !== newTitle) ||
              (!isAdminOverride && existingData.league !== scrapedMatchup.league) ||
              (existingData.league === 'MLB' && scrapedMatchup.league !== 'MLB') ||
              (existingData.type !== 'STATS' && existingData.homeTeam?.name !== scrapedMatchup.homeTeam?.name) ||
              (existingData.type !== 'STATS' && existingData.homeTeam?.shortName !== scrapedMatchup.homeTeam?.shortName) ||
              (existingData.type !== 'STATS' && existingData.homeTeam?.image !== resolveImage(existingData.homeTeam?.image, scrapedMatchup.homeTeam?.image)) ||
              (existingData.type !== 'STATS' && existingData.homeTeam?.id !== scrapedMatchup.homeTeam?.id) ||
              (existingData.type !== 'STATS' && existingData.awayTeam?.name !== scrapedMatchup.awayTeam?.name) ||
              (existingData.type !== 'STATS' && existingData.awayTeam?.shortName !== scrapedMatchup.awayTeam?.shortName) ||
              (existingData.type !== 'STATS' && existingData.awayTeam?.image !== resolveImage(existingData.awayTeam?.image, scrapedMatchup.awayTeam?.image)) ||
              (existingData.type !== 'STATS' && existingData.awayTeam?.id !== scrapedMatchup.awayTeam?.id) ||
              (!isAdminOverride && existingData.active !== (shouldUnabandon ? true : finalActive)) ||
              Boolean(existingData.abandoned) !== (shouldUnabandon ? false : ((existingData.abandoned === true && !isProtected) ? true : false)) ||
              (!isAdminOverride && !hasExistingPicksOnGame && !isOngoingOrFinal && existingData.type !== scrapedMatchup.type && (scrapedMatchup.type === 'SPREAD' || existingData.type === 'SPREAD'));

          const hasOddsOrMetadataChange = (scrapedMatchup.metadata?.overUnder !== undefined && scrapedMatchup.metadata?.overUnder !== null && existingData.metadata?.overUnder !== scrapedMatchup.metadata?.overUnder) ||
              (scrapedMatchup.metadata?.mlHome !== undefined && scrapedMatchup.metadata?.mlHome !== null && existingData.metadata?.mlHome !== scrapedMatchup.metadata?.mlHome) ||
              (scrapedMatchup.metadata?.mlAway !== undefined && scrapedMatchup.metadata?.mlAway !== null && existingData.metadata?.mlAway !== scrapedMatchup.metadata?.mlAway) ||
              (scrapedMatchup.metadata?.homeLinescores !== undefined && JSON.stringify(existingData.metadata?.homeLinescores) !== JSON.stringify(scrapedMatchup.metadata?.homeLinescores)) ||
              (scrapedMatchup.metadata?.awayLinescores !== undefined && JSON.stringify(existingData.metadata?.awayLinescores) !== JSON.stringify(scrapedMatchup.metadata?.awayLinescores)) ||
              (!isAdminOverride && existingData.type !== 'SPREAD' && scrapedMatchup.metadata?.spread !== undefined && scrapedMatchup.metadata?.spread !== null && existingData.metadata?.spread !== scrapedMatchup.metadata?.spread);

          // If a game is scheduled > 6 hours away and score/status/core details haven't changed,
          // only update odds/metadata if it hasn't been updated in the last 120 minutes.
          const shouldApplyOddsChange = hasOddsOrMetadataChange && (!isFarScheduledGame || !isRecentlyUpdatedWithin120m);

          const needsUpdate = hasCoreChange || shouldApplyOddsChange;

          if (needsUpdate || existingDoc.id !== gameId) {
            // If existingDoc was stuck with a legacy or mismatched league (e.g. MLB for a ScriptLess event),
            // ensure the scraped matchup's league takes precedence.
            const resolvedLeague = isAdminOverride
              ? ((existingData.league === 'MLB' && scrapedMatchup.league !== 'MLB') ? scrapedMatchup.league : (existingData.league || scrapedMatchup.league))
              : scrapedMatchup.league;

            const finalType = isAdminOverride
              ? existingData.type
              : (shouldConvertToSpread ? 'SPREAD' : (shouldRevertFromSpread ? (scrapedMatchup.type || 'SCORE') : existingData.type));
            const finalHasCustomTitle = isAdminOverride
              ? true
              : (resetCustomTitle ? false : (newlyCustomizedTitle ? true : (existingData.hasCustomTitle || false)));

            const updateData: any = {
              ...existingData,
              abandoned: shouldUnabandon ? false : ((existingData.abandoned === true && !isProtected) ? true : false),
              title: isAdminOverride ? existingData.title : newTitle,
              hasCustomTitle: finalHasCustomTitle,
              adminOverride: isAdminOverride ? true : (existingData.adminOverride || false),
              league: resolvedLeague,
              type: finalType,
              active: isAdminOverride ? existingData.active : (shouldUnabandon ? true : ((existingData.abandoned === true && !isProtected) ? false : finalActive)),
              status: newStatus,
              statusDesc: newStatusDesc,
              startTime: scrapedMatchup.startTime,
              homeTeam: {
                  ...(existingData.homeTeam || {}),
                  id: existingData.type === 'STATS' ? existingData.homeTeam?.id : (scrapedMatchup.homeTeam?.id || existingData.homeTeam?.id),
                  name: existingData.type === 'STATS' ? existingData.homeTeam?.name : (scrapedMatchup.homeTeam?.name || existingData.homeTeam?.name),
                  shortName: existingData.type === 'STATS' ? existingData.homeTeam?.shortName : (scrapedMatchup.homeTeam?.shortName || existingData.homeTeam?.shortName),
                  image: existingData.type === 'STATS' ? existingData.homeTeam?.image : resolveImage(existingData.homeTeam?.image, scrapedMatchup.homeTeam?.image),
                  score: homeScore
              },
              awayTeam: {
                  ...(existingData.awayTeam || {}),
                  id: existingData.type === 'STATS' ? existingData.awayTeam?.id : (scrapedMatchup.awayTeam?.id || existingData.awayTeam?.id),
                  name: existingData.type === 'STATS' ? existingData.awayTeam?.name : (scrapedMatchup.awayTeam?.name || existingData.awayTeam?.name),
                  shortName: existingData.type === 'STATS' ? existingData.awayTeam?.shortName : (scrapedMatchup.awayTeam?.shortName || existingData.awayTeam?.shortName),
                  image: existingData.type === 'STATS' ? existingData.awayTeam?.image : resolveImage(existingData.awayTeam?.image, scrapedMatchup.awayTeam?.image),
                  score: awayScore
              },
              metadata: {
                  ...(existingData.metadata || {}),
                  overUnder: (scrapedMatchup.metadata?.overUnder !== undefined && scrapedMatchup.metadata?.overUnder !== null) ? scrapedMatchup.metadata?.overUnder : (existingData.metadata?.overUnder !== undefined ? existingData.metadata?.overUnder : null),
                  mlHome: (scrapedMatchup.metadata?.mlHome !== undefined && scrapedMatchup.metadata?.mlHome !== null) ? scrapedMatchup.metadata?.mlHome : (existingData.metadata?.mlHome || null),
                  mlAway: (scrapedMatchup.metadata?.mlAway !== undefined && scrapedMatchup.metadata?.mlAway !== null) ? scrapedMatchup.metadata?.mlAway : (existingData.metadata?.mlAway || null),
                  spread: isAdminOverride ? (existingData.metadata?.spread !== undefined ? existingData.metadata.spread : null) : (existingData.type === 'SPREAD' ? ((!isProtected && spreadUpdatePicksCache.get(existingData.gameId) === false) ? scrapedMatchup.metadata?.spread : existingData.metadata?.spread) : ((scrapedMatchup.metadata?.spread !== undefined && scrapedMatchup.metadata?.spread !== null) ? scrapedMatchup.metadata?.spread : (existingData.metadata?.spread || null))),
                  previousSpread: isAdminOverride ? (existingData.metadata?.previousSpread !== undefined ? existingData.metadata.previousSpread : null) : existingData.metadata?.spread,
                  homeLinescores: scrapedMatchup.metadata?.homeLinescores !== undefined ? scrapedMatchup.metadata?.homeLinescores : (existingData.metadata?.homeLinescores || null),
                  awayLinescores: scrapedMatchup.metadata?.awayLinescores !== undefined ? scrapedMatchup.metadata?.awayLinescores : (existingData.metadata?.awayLinescores || null),
                  network: scrapedMatchup.metadata?.network !== undefined ? scrapedMatchup.metadata?.network : (existingData.metadata?.network || "N/A")
              },
              updatedAt: Date.now()
            };

            if (updateData.metadata.homeLinescores === undefined) {
                updateData.metadata.homeLinescores = null;
            }
            if (updateData.metadata.awayLinescores === undefined) {
                updateData.metadata.awayLinescores = null;
            }

            // Flatten update properties specifically for batch.update when NOT migrating
            const flattenedUpdate: any = {
              abandoned: updateData.abandoned,
              title: updateData.title,
              hasCustomTitle: updateData.hasCustomTitle,
              league: updateData.league,
              type: updateData.type,
              active: updateData.active,
              status: updateData.status,
              statusDesc: updateData.statusDesc,
              startTime: updateData.startTime,
              'homeTeam.id': updateData.homeTeam.id,
              'homeTeam.name': updateData.homeTeam.name,
              'homeTeam.shortName': updateData.homeTeam.shortName || updateData.homeTeam.name,
              'homeTeam.image': updateData.homeTeam.image,
              'homeTeam.score': updateData.homeTeam.score,
              'awayTeam.id': updateData.awayTeam.id,
              'awayTeam.name': updateData.awayTeam.name,
              'awayTeam.shortName': updateData.awayTeam.shortName || updateData.awayTeam.name,
              'awayTeam.image': updateData.awayTeam.image,
              'awayTeam.score': updateData.awayTeam.score,
              'metadata.overUnder': updateData.metadata.overUnder,
              'metadata.mlHome': updateData.metadata.mlHome,
              'metadata.mlAway': updateData.metadata.mlAway,
              'metadata.spread': updateData.metadata.spread,
              'metadata.previousSpread': updateData.metadata.spread !== existingData.metadata?.spread ? existingData.metadata?.spread : (existingData.metadata?.previousSpread || null),
              'metadata.network': updateData.metadata.network,
              updatedAt: updateData.updatedAt
            };

            if (isAdminOverride) {
              flattenedUpdate.adminOverride = true;
              flattenedUpdate.hasCustomTitle = true;
              if (updateData.active) {
                flattenedUpdate.manuallyActivated = true;
              }
            }

            if (updateData.metadata.homeLinescores !== undefined) {
                flattenedUpdate['metadata.homeLinescores'] = updateData.metadata.homeLinescores;
            } else {
                flattenedUpdate['metadata.homeLinescores'] = null;
            }

            if (updateData.metadata.awayLinescores !== undefined) {
                flattenedUpdate['metadata.awayLinescores'] = updateData.metadata.awayLinescores;
            } else {
                flattenedUpdate['metadata.awayLinescores'] = null;
            }

            if (scrapedMatchup.league === 'FIFA') {
               const oldHomeName = existingData.homeTeam?.name;
               const newHomeName = scrapedMatchup.homeTeam?.name;
               const oldAwayName = existingData.awayTeam?.name;
               const newAwayName = scrapedMatchup.awayTeam?.name;

               if ((oldHomeName && newHomeName && oldHomeName !== newHomeName) ||
                   (oldAwayName && newAwayName && oldAwayName !== newAwayName)) {
                   fifaBracketUpdates[gameId] = {
                       oldHome: oldHomeName,
                       newHome: newHomeName,
                       oldAway: oldAwayName,
                       newAway: newAwayName
                   };
               }
            }

            Object.keys(flattenedUpdate).forEach(key => flattenedUpdate[key] === undefined && delete flattenedUpdate[key]);

            if ((existingData.status === 'STATUS_SCHEDULED' || existingData.status === 'STATUS_DELAYED') &&
                (scrapedMatchup.status === 'STATUS_IN_PROGRESS' || 
                 scrapedMatchup.status === 'STATUS_FINAL' || 
                 scrapedMatchup.status === 'STATUS_POSTPONED')) {
              await processDependentProps(adminDb, gameId);
              const pendingPicksSnap = await adminDb.collection('picks')
                .where('matchupId', '==', gameId)
                .where('status', '==', 'PENDING')
                .get();

              const pendingPickemPicksSnap = await adminDb.collection('pickemPicks')
                .where('matchupId', '==', gameId)
                .where('status', '==', 'PENDING')
                .limit(1)
                .get();

              let hasValidPicks = !pendingPicksSnap.empty || !pendingPickemPicksSnap.empty;

              if (!pendingPicksSnap.empty && (scrapedMatchup.status === 'STATUS_IN_PROGRESS' || scrapedMatchup.status === 'STATUS_FINAL')) {
                hasValidPicks = false; // We will prove there is a valid pick below
                for (const pickDoc of pendingPicksSnap.docs) {
                    const pickData = pickDoc.data();
                    const userPicksSnap = await adminDb.collection('picks').where('userId', '==', pickData.userId).where('status', '==', 'PENDING').orderBy('createdAt', 'asc').get();

                    const pickIndex = userPicksSnap.docs.findIndex(doc => doc.id === pickDoc.id);
                    if (pickIndex > 0) {
                        batch.delete(pickDoc.ref);
                        const userRef = adminDb.collection('users').doc(pickData.userId);
                        const userDoc = await userRef.get();
                        if (userDoc.exists && pickData.links > 0) {
                            const userData = userDoc.data()!;
                            batch.update(userRef, { links: (userData.links || 0) + pickData.links, updatedAt: Date.now() });
                            const logRef = adminDb.collection('linkTransactions').doc();
                            batch.set(logRef, {
                              userId: pickData.userId,
                              username: userData.username || userData.name || 'Unknown User',
                              type: 'PICK_CANCELLED',
                              amount: pickData.links,
                              description: `Wager refunded for cancelled pick on ${updateData.title || (updateData.awayTeam?.name + ' @ ' + updateData.homeTeam?.name)}`,
                              createdAt: Date.now()
                            });
                            opCount++;
                        }
                        opCount += 2;

                        const notificationsRef = adminDb.collection('notifications').doc();
                        const gameTitle = updateData.title || (updateData.awayTeam?.name + ' @ ' + updateData.homeTeam?.name);
                        batch.set(notificationsRef, {
                            title: 'Queued Pick Cancelled ⏱️',
                            body: `Your queued pick on ${gameTitle} was cancelled because the game started before it became your active pick. Your wager of ${pickData.links || 0} links was refunded.`,
                            audience: 'USER',
                            targetUserId: pickData.userId,
                            status: 'PENDING',
                            data: {
                                url: NOTIFICATION_URLS.MAIN_PICKS,
                                type: 'PICK_CANCELLED',
                            },
                            scheduledTime: Date.now(),
                            createdAt: Date.now()
                        });
                        opCount++;
                    } else {
                        hasValidPicks = true;
                    }
                }

                if (!pendingPickemPicksSnap.empty) {
                  hasValidPicks = true;
                }
              }

              if (!isAdminOverride && !hasValidPicks && !bracketMatchIds.has(gameId) && !pickemMatchupIds.has(gameId)) {
                updateData.abandoned = true;
                updateData.active = false;
                flattenedUpdate.abandoned = true;
                flattenedUpdate.active = false;
              }
            }

            if (bracketMatchIds.has(gameId)) {
                updateData.active = true;
                updateData.abandoned = false;
                flattenedUpdate.active = true;
                flattenedUpdate.abandoned = false;
            }

            if (existingDoc.id !== gameId) {
              const newDocRef = adminDb.collection("matchups").doc(gameId);
              batch.set(newDocRef, updateData);
              batch.delete(existingDoc.ref);
              opCount += 2;
              existingMap.set(gameId, { data: () => updateData, ref: newDocRef } as any);
            } else if (needsUpdate) {
              batch.update(existingDoc.ref, flattenedUpdate);
              opCount++;
            }
            updateCount++;

            // Allow grading for abandoned games just in case they are included in Link4 or Pickem campaigns.
            // Grader handles empty picks gracefully.
            if (((newStatus === 'STATUS_FINAL' && existingData.status !== 'STATUS_FINAL') ||
                (newStatus === 'STATUS_POSTPONED' && existingData.status !== 'STATUS_POSTPONED'))) {
              matchupsToGrade.push({ ...existingData, ...updateData, gameId: scrapedMatchup.gameId, id: gameId });
            }
            if ((needsUpdate || existingDoc.id !== gameId || newStatus === 'STATUS_FINAL' || newStatus === 'STATUS_POSTPONED') && pickemMatchupIds.has(gameId)) {
              matchupsToSyncToPickem.push({ ...existingData, ...updateData, gameId: scrapedMatchup.gameId, id: gameId });
            }
          }
        } else {
          const newDocRef = adminDb.collection("matchups").doc(gameId);

          let abandoned = false;
          let active = scrapedMatchup.active && defaultActive;

          if (scrapedMatchup.status === 'STATUS_IN_PROGRESS' ||
              scrapedMatchup.status === 'STATUS_FINAL' ||
              scrapedMatchup.status === 'STATUS_POSTPONED') {
            active = false;
            abandoned = true;
          }

          if ((scrapedMatchup.league === 'MBB' || scrapedMatchup.league === 'WBB') && !scrapedMatchup.active) {
            active = false;
            abandoned = true;
          }

          if (bracketMatchIds.has(gameId) || pickemMatchupIds.has(gameId)) {
            active = true;
            abandoned = false;
          }

          const newMatchupData: any = {
            ...scrapedMatchup,
            active,
            abandoned,
            updatedAt: Date.now(),
            createdAt: Date.now()
          };
          if (scrapedMatchup.league === 'ATP' || scrapedMatchup.league === 'WTA' || scrapedMatchup.league === 'RPL' || scrapedMatchup.league === 'TUR' || scrapedMatchup.league === 'ARG' || scrapedMatchup.league === 'BRA' || scrapedMatchup.league === 'LMX') {
            newMatchupData.link4Excluded = true;
          }

          batch.set(newDocRef, newMatchupData);
          opCount++;
          newCount++;

          existingMap.set(gameId, { data: () => newMatchupData, ref: newDocRef } as any);
          
          if (scrapedMatchup.status === 'STATUS_FINAL') {
              matchupsToGrade.push({ ...newMatchupData, id: gameId, gameId: gameId });
          }
          if (pickemMatchupIds.has(gameId)) {
            matchupsToSyncToPickem.push({ ...newMatchupData, id: gameId, gameId: gameId });
          }
        }

        if (opCount >= 500) {
          await batch.commit();
          batch = adminDb.batch();
          opCount = 0;
        }
      }

      // Check for removed/cancelled games only on full schedule sync
      if (!scoreboardOnly) {
        const gamesToCheck = [];
        for (const [gameId, doc] of existingMap.entries()) {
            const data = doc.data();
            const nonScrapedLeagues = ['PGA', 'PUTTING', 'SCRIPTLESS', 'DARTS', 'FLIPCUP', 'BINGO', 'CBASE', 'CRICKET', 'RPL', 'TUR', 'ARG', 'BRA', 'LMX', 'NWSL'];
            if (data.status === 'STATUS_SCHEDULED' && !data.abandoned && !data.manuallyActivated && !data.adminOverride && !scrapedGameIds.has(gameId) && !nonScrapedLeagues.includes(data.league)) {
                gamesToCheck.push({ gameId, doc, data });
            }
        }
        
        const cancellationPicksCache = new Map<string, boolean>();
        if (gamesToCheck.length > 0) {
            const chunk = 20;
            for (let i = 0; i < gamesToCheck.length; i += chunk) {
                const batchGames = gamesToCheck.slice(i, i + chunk);
                await Promise.all(batchGames.map(async ({ gameId }) => {
                    const picksSnap = await adminDb.collection('picks').where('matchupId', '==', gameId).where('status', '==', 'PENDING').limit(1).get();
                    const pickemPicksSnap = await adminDb.collection('pickemPicks').where('matchupId', '==', gameId).where('status', '==', 'PENDING').limit(1).get();
                    cancellationPicksCache.set(gameId, !picksSnap.empty || !pickemPicksSnap.empty);
                }));
            }
        }

        for (const { gameId, doc, data } of gamesToCheck) {
            const hasPicks = cancellationPicksCache.get(gameId) || false;

            if (!hasPicks) {
              // No picks, safe to hide and let cron purge
              batch.update(doc.ref, { abandoned: true, active: false, updatedAt: Date.now() });
              opCount++;
              updateCount++;
            } else {
              // Has picks, mark as postponed so grader refunds them
              batch.update(doc.ref, { status: 'STATUS_POSTPONED', statusDesc: 'Canceled', updatedAt: Date.now() });
              opCount++;
              updateCount++;
              matchupsToGrade.push({ ...data, status: 'STATUS_POSTPONED', id: gameId, gameId });
              matchupsToSyncToPickem.push({ ...data, status: 'STATUS_POSTPONED', id: gameId, gameId });
            }

            if (opCount >= 500) {
              await batch.commit();
              batch = adminDb.batch();
              opCount = 0;
            }
          }
        }

      if (opCount > 0) {
        await batch.commit();
      }

      if (Object.keys(fifaBracketUpdates).length > 0) {
          try {
              const bracketRef = adminDb.collection('brackets').doc('world-cup-2026');
              const bracketDoc = await bracketRef.get();
              if (bracketDoc.exists) {
                  const bracketData = bracketDoc.data()!;
                  let teamsChanged = false;
                  const newTeams = [...(bracketData.teams || [])];

                  const nameMap: Record<string, string> = {};

                  for (const [gameId, update] of Object.entries(fifaBracketUpdates)) {
                      if (update.oldHome && update.newHome && update.oldHome !== update.newHome) {
                          nameMap[update.oldHome] = update.newHome;
                      }
                      if (update.oldAway && update.newAway && update.oldAway !== update.newAway) {
                          nameMap[update.oldAway] = update.newAway;
                      }
                  }

                  for (let i = 0; i < newTeams.length; i++) {
                      if (nameMap[newTeams[i]]) {
                          newTeams[i] = nameMap[newTeams[i]];
                          teamsChanged = true;
                      }
                  }

                  if (teamsChanged) {
                      await bracketRef.update({ teams: newTeams, updatedAt: Date.now() });

                      const predictionsSnap = await adminDb.collection('bracketGamePredictions')
                          .where('bracketId', '==', 'world-cup-2026')
                          .get();

                      let predBatch = adminDb.batch();
                      let predOpCount = 0;

                      for (const predDoc of predictionsSnap.docs) {
                          const pData = predDoc.data();
                          let selectionsChanged = false;
                          const newSelections = { ...(pData.selections || {}) };

                          for (const [mId, pickedTeam] of Object.entries(newSelections)) {
                              if (typeof pickedTeam === 'string' && nameMap[pickedTeam]) {
                                  newSelections[mId] = nameMap[pickedTeam];
                                  selectionsChanged = true;
                              }
                          }

                          if (selectionsChanged) {
                              predBatch.update(predDoc.ref, { selections: newSelections, updatedAt: Date.now() });
                              predOpCount++;
                              if (predOpCount >= 500) {
                                  await predBatch.commit();
                                  predBatch = adminDb.batch();
                                  predOpCount = 0;
                              }
                          }
                      }
                      if (predOpCount > 0) {
                          await predBatch.commit();
                      }
                  }
              }
          } catch (err) {
              console.error("[Sync] Error updating FIFA bracket placeholder teams:", err);
          }
      }

      if (league === 'PROP' || league === 'SCRIPTLESS') {
        await processActivePlayerProps(adminDb, matchupsToGrade, matchupsToSyncToPickem);
      }

      if (matchupsToGrade.length > 0) {
        await gradeMatchups(matchupsToGrade);
        await gradeBrackets(matchupsToGrade);
        await gradeLink4Matchups(matchupsToGrade);
      }

      if (matchupsToSyncToPickem.length > 0) {
        // Only query pickemMatchups for game IDs that are known to exist in Pick'Em
        const uniqueGameIds = Array.from(new Set(matchupsToSyncToPickem.map(m => m.gameId)))
          .filter(id => id && pickemMatchupIds.has(String(id)));
        const matchupMap = new Map(matchupsToSyncToPickem.map(m => [m.gameId, m]));

        if (uniqueGameIds.length > 0) {
          const pickemMatchupsToGrade: any[] = [];
          let campaignMap = new Map<string, any>();
          const nowMs = Date.now();
          if (cachedPickemCampaigns && (nowMs - cachedPickemCampaigns.timestamp) < PICKEM_CAMPAIGNS_TTL_MS) {
            campaignMap = cachedPickemCampaigns.map;
          } else {
            try {
              const campSnaps = await adminDb.collection('pickemCampaigns').get();
              campSnaps.docs.forEach((cDoc: any) => {
                campaignMap.set(cDoc.id, { id: cDoc.id, ...cDoc.data() });
              });
              cachedPickemCampaigns = { map: campaignMap, timestamp: nowMs };
            } catch (campErr) {
              console.warn('[Sync] Failed to load pickemCampaigns for pickem sync:', campErr);
              if (cachedPickemCampaigns) {
                campaignMap = cachedPickemCampaigns.map;
              }
            }
          }

          let pickemBatch = adminDb.batch();
          let pickemOpCount = 0;
          const pickemCampaignsToRefresh = new Set<string>();

          for (let i = 0; i < uniqueGameIds.length; i += 15) {
          const rawChunk = uniqueGameIds.slice(i, i + 15);
          const chunk = Array.from(new Set([
            ...rawChunk.map(id => String(id)),
            ...rawChunk.map(id => Number(id)).filter(n => !isNaN(n))
          ])).slice(0, 30);
          try {
            const pickemSnaps = await adminDb.collection('pickemMatchups').where('gameId', 'in', chunk).get();
            for (const doc of pickemSnaps.docs) {
              const pData = doc.data();
              const matchup = matchupMap.get(pData.gameId) || matchupMap.get(String(pData.gameId)) || matchupMap.get(Number(pData.gameId));
              if (!matchup) continue;

              const camp = pData.campaignId ? campaignMap.get(pData.campaignId) : null;
              const campName = pData.campaignName || camp?.name || '';
              const docIdStr = String(doc.id || '').toLowerCase();
              const pDataCampIdStr = String(pData.campaignId || '').toLowerCase();
              const pDataMetadataCampIdStr = String(pData.metadata?.campaignId || '').toLowerCase();
              const campNameStr = typeof campName === 'string' ? campName.toLowerCase() : '';

              // Sync standard matchup score and status into the pickem matchup
              const isYesDay = !!(
                pData.isCharity ||
                pData.metadata?.isCharity ||
                camp?.isCharity ||
                pData.campaignId === 'yes_day_2026' ||
                pData.campaignId === 'charity' ||
                pData.campaignId === 'aUqhDhT3vKWfkPgSAVzf' ||
                pDataCampIdStr === 'yes_day_2026' ||
                pDataCampIdStr === 'charity' ||
                pDataCampIdStr === 'auqhdht3vkwfkpgsavzf' ||
                pDataMetadataCampIdStr === 'yes_day_2026' ||
                pDataMetadataCampIdStr === 'charity' ||
                pDataMetadataCampIdStr === 'auqhdht3vkwfkpgsavzf' ||
                campName === 'YES Day Walk for Autism 2026' ||
                campNameStr.includes('yes day') ||
                campNameStr.includes('walk for autism') ||
                docIdStr.startsWith('yes_day') ||
                docIdStr.startsWith('charity') ||
                docIdStr.includes('auqhdht3vkwfkpgsavzf')
              );
              const isManualOverride = !isYesDay && (pData.manualTypeOverride === true || pData.isManualOverride === true);
              const campaignForcesStandard = camp?.defaultMatchType === 'STANDARD';

              const updateData: any = {
                status: matchup.status,
                statusDesc: matchup.statusDesc,
                'homeTeam.score': matchup.homeTeam?.score ?? 0,
                'awayTeam.score': matchup.awayTeam?.score ?? 0,
                updatedAt: Date.now()
              };

              let needsUpdate = false;
              if (matchup.league && pData.league !== matchup.league) {
                updateData.league = matchup.league;
                needsUpdate = true;
              }
              if (pData.status !== updateData.status ||
                  pData.statusDesc !== updateData.statusDesc ||
                  pData.homeTeam?.score !== updateData['homeTeam.score'] ||
                  pData.awayTeam?.score !== updateData['awayTeam.score']) {
                  needsUpdate = true;
              }

              const baseTitle = matchup.title || pData.title || '';

              if (isYesDay) {
                if (pData.type !== 'STANDARD') {
                  updateData.type = 'STANDARD';
                  needsUpdate = true;
                }
                if (pData.manualTypeOverride) {
                  updateData.manualTypeOverride = false;
                  needsUpdate = true;
                }
                const expectedTitle = baseTitle.replace(/ - ATS$/, '');
                if (pData.title !== expectedTitle) {
                  updateData.title = expectedTitle;
                  needsUpdate = true;
                }
              } else if (isManualOverride) {
                // Respect admin manual type setting - DO NOT change type
                const currentType = pData.type || 'STANDARD';
                const expectedTitle = currentType === 'SPREAD'
                  ? (baseTitle.endsWith(' - ATS') ? baseTitle : `${baseTitle} - ATS`)
                  : baseTitle.replace(/ - ATS$/, '');

                if (pData.title !== expectedTitle) {
                  updateData.title = expectedTitle;
                  needsUpdate = true;
                }

                if (currentType === 'SPREAD') {
                  const gameTime = matchup.startTime || pData.startTime;
                  const isBeforeLock = isBeforeThursdaySpreadLock(gameTime);
                  const canUpdateSpread = !pData.metadata?.spreadLocked && isBeforeLock;
                  if (canUpdateSpread && matchup.metadata?.spread !== undefined && matchup.metadata?.spread !== null) {
                    if (pData.metadata?.spread !== matchup.metadata.spread) {
                      updateData['metadata.spread'] = matchup.metadata.spread;
                      needsUpdate = true;
                    }
                  } else if (!isBeforeLock && !pData.metadata?.spreadLocked) {
                    updateData['metadata.spreadLocked'] = true;
                    needsUpdate = true;
                  }
                }
              } else {
                if (pData.type === 'STANDARD' && matchup.type === 'SPREAD' && !campaignForcesStandard) {
                  updateData.type = 'SPREAD';
                  updateData['metadata.spread'] = matchup.metadata?.spread || null;
                  updateData.title = baseTitle.endsWith(' - ATS') ? baseTitle : `${baseTitle} - ATS`;
                  needsUpdate = true;
                } else if (pData.type === 'SPREAD') {
                  const gameTime = matchup.startTime || pData.startTime;
                  const isBeforeLock = isBeforeThursdaySpreadLock(gameTime);
                  const canUpdateSpread = !pData.metadata?.spreadLocked && isBeforeLock;
                  if (canUpdateSpread && matchup.metadata?.spread !== undefined && matchup.metadata?.spread !== null) {
                    if (pData.metadata?.spread !== matchup.metadata.spread) {
                      updateData['metadata.spread'] = matchup.metadata.spread;
                      needsUpdate = true;
                    }
                  } else if (!isBeforeLock && !pData.metadata?.spreadLocked) {
                    updateData['metadata.spreadLocked'] = true;
                    needsUpdate = true;
                  }
                  const expectedTitle = baseTitle.endsWith(' - ATS') ? baseTitle : `${baseTitle} - ATS`;
                  if (pData.title !== expectedTitle) {
                    updateData.title = expectedTitle;
                    needsUpdate = true;
                  }
                } else {
                  const expectedTitle = baseTitle.replace(/ - ATS$/, '');
                  if (pData.title !== expectedTitle) {
                    updateData.title = expectedTitle;
                    needsUpdate = true;
                  }
                }
              }

              if (needsUpdate) {
                pickemBatch.update(doc.ref, updateData);
                pickemOpCount++;

                if (updateData.status === 'STATUS_IN_PROGRESS' || updateData.status === 'IN_PROGRESS') {
                  if (pData.campaignId) pickemCampaignsToRefresh.add(pData.campaignId);
                  if (pData.campaignName) pickemCampaignsToRefresh.add(pData.campaignName);
                }

                if (pickemOpCount >= 500) {
                  await pickemBatch.commit();
                  pickemBatch = adminDb.batch();
                  pickemOpCount = 0;
                }
              }

              if (updateData.status === 'STATUS_FINAL' || updateData.status === 'STATUS_POSTPONED') {
                const effectiveType = updateData.type || pData.type || 'STANDARD';
                const effectiveTitle = updateData.title || pData.title || '';
                const needsGrading =
                  needsUpdate ||
                  !pData.winnerId ||
                  !pData.isGraded ||
                  (isYesDay && pData.type !== 'STANDARD');

                if (needsGrading) {
                  pickemMatchupsToGrade.push({
                    ...pData,
                    type: effectiveType,
                    title: effectiveTitle,
                    status: matchup.status,
                    statusDesc: matchup.statusDesc,
                    homeTeam: { ...(pData.homeTeam || {}), score: matchup.homeTeam?.score ?? 0 },
                    awayTeam: { ...(pData.awayTeam || {}), score: matchup.awayTeam?.score ?? 0 },
                    id: doc.id
                  });
                } else {
                  // If status/score didn't change and matchup already graded, check for pending picks to retry
                  const checkTargetIds = new Set<string>();
                  if (doc.id) checkTargetIds.add(String(doc.id));
                  if (pData.gameId) checkTargetIds.add(String(pData.gameId));
                  if (isYesDay) {
                    const aliases = Array.from(new Set(['yes_day_2026', 'charity', 'aUqhDhT3vKWfkPgSAVzf', 'YES Day Walk for Autism 2026', pData.campaignId, pData.campaignName])).filter(Boolean);
                    aliases.forEach(cid => {
                      if (pData.gameId) checkTargetIds.add(`${cid}_${pData.week || 1}_${pData.gameId}`);
                      if (doc.id) checkTargetIds.add(`${cid}_${doc.id}`);
                    });
                  }
                  const checkList = Array.from(checkTargetIds).slice(0, 30);

                  if (checkList.length > 0) {
                    const pendingPicksSnap = await adminDb.collection('pickemPicks')
                      .where('matchupId', 'in', checkList)
                      .where('status', '==', 'PENDING')
                      .limit(1)
                      .get();

                    if (!pendingPicksSnap.empty) {
                      pickemMatchupsToGrade.push({
                        ...pData,
                        type: effectiveType,
                        title: effectiveTitle,
                        status: matchup.status,
                        statusDesc: matchup.statusDesc,
                        homeTeam: { ...(pData.homeTeam || {}), score: matchup.homeTeam?.score ?? 0 },
                        awayTeam: { ...(pData.awayTeam || {}), score: matchup.awayTeam?.score ?? 0 },
                        id: doc.id
                      });
                    }
                  }
                }
              }
            }
          } catch (err) {
            console.error(`[Sync] Error syncing pickem matchup chunk:`, err);
          }
        }

        if (pickemOpCount > 0) {
          await pickemBatch.commit();
        }

        if (pickemMatchupsToGrade.length > 0) {
          await gradePickemMatchups(pickemMatchupsToGrade);
        }

        if (pickemCampaignsToRefresh.size > 0) {
          for (const cid of pickemCampaignsToRefresh) {
            try {
              await generateAndSavePickemLeaderboard(cid);
            } catch (err) {
              console.warn(`[Sync] Failed to update leaderboard on in-progress transition for ${cid}:`, err);
            }
          }
        }
      }
    }

      response.scoreMatchupsCreated = newCount;
      response.matchupsUpdated = updateCount;

      // Check for Link4 payouts
      await processCompletedLink4Segments();

    } catch (e: any) {
      console.error(`[Sync] Error writing to Firestore for ${league}:`, e);
      response.error = e.message;
    }
  } else if (!adminDb) {
    console.warn(`[Sync] Skipping Firestore write for ${league} because adminDb is not initialized.`);
  }

  return response;
}

async function processActivePlayerProps(adminDb: any, matchupsToGrade: any[], matchupsToSyncToPickem: any[]) {
    try {
        const propsSnap = await adminDb.collection('matchups')
            .where('metadata.isPropMatchup', '==', true)
            .where('status', 'in', ['STATUS_SCHEDULED', 'STATUS_IN_PROGRESS'])
            .get();

        const activeProps = propsSnap.docs.filter((d: any) => !d.data().abandoned);

        if (activeProps.length === 0) return;

        let batch = adminDb.batch();
        let opCount = 0;

        for (const propDoc of activeProps) {
            const data = propDoc.data();
            const optionA = data.metadata?.optionA;
            const optionB = data.metadata?.optionB;
            const isSoloProp = data.metadata?.isSoloProp;
            
            if (!optionA && !isSoloProp) continue;
            if (!isSoloProp && (!optionA || !optionB)) continue;

            let aScore = data.awayTeam?.score || 0;
            let bScore = data.homeTeam?.score || 0;
            let aStatus = data.metadata?.optionAStatus || 'STATUS_SCHEDULED';
            let bStatus = data.metadata?.optionBStatus || 'STATUS_SCHEDULED';

            const fetchStat = async (option: any) => {
                try {
                    let sportStr = '';
                    if (option.league === 'NFL') sportStr = 'football/nfl';
                    else if (option.league === 'CFB') sportStr = 'football/college-football';
                    else if (option.league === 'NBA') sportStr = 'basketball/nba';
                    else if (option.league === 'MLB') sportStr = 'baseball/mlb';
                    else return { score: 0, status: 'STATUS_SCHEDULED' };

                    const url = `https://site.api.espn.com/apis/site/v2/sports/${sportStr}/summary?event=${option.gameId}`;
                    const res = await fetch(url, { headers: { 'Accept': 'application/json' }});
                    const summary = await res.json();
                    
                    let status = summary.header?.competitions?.[0]?.status?.type?.name || 'STATUS_SCHEDULED';
                    const state = summary.header?.competitions?.[0]?.status?.type?.state;
                    if (status.includes('FINAL') || state === 'post') status = 'STATUS_FINAL';
                    else if (status.includes('IN_PROGRESS') || status === 'STATUS_HALFTIME' || state === 'in') status = 'STATUS_IN_PROGRESS';
                    else if (status.includes('POSTPONED') || status.includes('CANCELED')) status = 'STATUS_POSTPONED';
                    else status = 'STATUS_SCHEDULED';

                    let score = 0;
                    if (summary.boxscore && summary.boxscore.players) {
                        for (const team of summary.boxscore.players) {
                            for (const statCat of team.statistics || []) {
                                let keyIndex = -1;
                                if (option.league === 'NFL' || option.league === 'CFB') {
                                    if (option.statType === 'PASSING_YARDS') keyIndex = (statCat.keys || []).indexOf('passingYards');
                                    else if (option.statType === 'RUSHING_YARDS') keyIndex = (statCat.keys || []).indexOf('rushingYards');
                                    else if (option.statType === 'RECEIVING_YARDS') keyIndex = (statCat.keys || []).indexOf('receivingYards');
                                    else if (option.statType === 'INTERCEPTIONS') keyIndex = (statCat.keys || []).indexOf('interceptions');
                                    else if (option.statType === 'PASSING_TOUCHDOWNS') keyIndex = (statCat.keys || []).indexOf('passingTouchdowns');
                                } else if (option.league === 'NBA') {
                                    if (option.statType === 'POINTS') keyIndex = (statCat.keys || []).indexOf('points');
                                    else if (option.statType === 'REBOUNDS') keyIndex = (statCat.keys || []).indexOf('rebounds');
                                    else if (option.statType === 'ASSISTS') keyIndex = (statCat.keys || []).indexOf('assists');
                                    else if (option.statType === 'THREES') keyIndex = (statCat.keys || []).indexOf('threePointFieldGoalsMade-threePointFieldGoalsAttempted');
                                } else if (option.league === 'MLB') {
                                    if (option.statType === 'STRIKEOUTS') keyIndex = (statCat.keys || []).indexOf('strikeouts');
                                    else if (option.statType === 'HITS') keyIndex = (statCat.keys || []).indexOf('hits');
                                    else if (option.statType === 'HOME_RUNS') keyIndex = (statCat.keys || []).indexOf('homeRuns');
                                }

                                if (keyIndex !== -1 && statCat.athletes) {
                                    for (const a of statCat.athletes) {
                                        if (String(a.athlete?.id) === String(option.playerId)) {
                                            const statValStr = a.stats[keyIndex];
                                            let statVal = 0;
                                            if (typeof statValStr === 'string' && statValStr.includes('-')) {
                                                statVal = parseFloat(statValStr.split('-')[0]);
                                            } else {
                                                statVal = parseFloat(statValStr);
                                            }
                                            if (!isNaN(statVal)) score = Math.max(score, statVal);
                                        }
                                    }
                                }

                                if ((option.league === 'NFL' || option.league === 'CFB') && (option.statType === 'TOUCHDOWNS' || option.statType === 'ANYTIME_TD')) {
                                    if (statCat.athletes) {
                                        for (const a of statCat.athletes) {
                                            if (String(a.athlete?.id) === String(option.playerId)) {
                                                const rushTdIdx = (statCat.keys || []).indexOf('rushingTouchdowns');
                                                const recTdIdx = (statCat.keys || []).indexOf('receivingTouchdowns');
                                                
                                                if (rushTdIdx !== -1) score += (parseFloat(a.stats[rushTdIdx]) || 0);
                                                if (recTdIdx !== -1) score += (parseFloat(a.stats[recTdIdx]) || 0);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    return { score, status };
                } catch (e) {
                    console.error('Error fetching stat for prop', option.gameId, e);
                    return { score: 0, status: 'STATUS_SCHEDULED' };
                }
            };

            const aRes = await fetchStat(optionA);
            let bRes = { score: 0, status: 'STATUS_SCHEDULED' };
            
            if (isSoloProp) {
                // For solo props, B is just the static line (do not populate as homeTeam score)
                bRes.score = 0;
                bRes.status = aRes.status;
            } else {
                bRes = await fetchStat(optionB);
            }

            if (aRes.score > aScore) aScore = aRes.score;
            if (bRes.score !== bScore) bScore = bRes.score;
            if (aRes.status !== 'STATUS_SCHEDULED') aStatus = aRes.status;
            if (bRes.status !== 'STATUS_SCHEDULED') bStatus = bRes.status;

            let newStatus = data.status || 'STATUS_SCHEDULED';
            if (aStatus === 'STATUS_FINAL' && bStatus === 'STATUS_FINAL') {
                newStatus = 'STATUS_FINAL';
            } else if (aStatus === 'STATUS_POSTPONED' || bStatus === 'STATUS_POSTPONED') {
                newStatus = 'STATUS_POSTPONED';
            } else if (aStatus === 'STATUS_IN_PROGRESS' || bStatus === 'STATUS_IN_PROGRESS' || (data.startTime && Date.now() >= data.startTime)) {
                newStatus = 'STATUS_IN_PROGRESS';
            } else {
                newStatus = 'STATUS_SCHEDULED';
            }

            if (newStatus !== 'STATUS_SCHEDULED') {
                if (optionA?.gameId) await processDependentProps(adminDb, optionA.gameId);
                if (optionB?.gameId) await processDependentProps(adminDb, optionB.gameId);
                await processDependentProps(adminDb, propDoc.id);
            }

            const newStatusDesc = newStatus === 'STATUS_FINAL' ? 'Final' : (newStatus === 'STATUS_IN_PROGRESS' ? 'In Progress' : (newStatus === 'STATUS_POSTPONED' ? 'Postponed' : (data.statusDesc && data.statusDesc !== 'In Progress' && data.statusDesc !== 'Final' ? data.statusDesc : 'Upcoming')));

            const needsPropUpdate = (
                aStatus !== data.metadata?.optionAStatus ||
                bStatus !== data.metadata?.optionBStatus ||
                aScore !== data.awayTeam?.score ||
                bScore !== data.homeTeam?.score ||
                newStatus !== data.status ||
                newStatusDesc !== data.statusDesc
            );

            const updateData: any = {
                'metadata.optionAStatus': aStatus,
                'metadata.optionBStatus': bStatus,
                'awayTeam.score': aScore,
                'homeTeam.score': bScore,
                status: newStatus,
                statusDesc: newStatusDesc,
                updatedAt: Date.now()
            };

            // Lock out / abandon unpicked props if parent games have started or status is no longer scheduled
            if (newStatus !== 'STATUS_SCHEDULED' && !data.adminOverride) {
                if (data.active !== false || data.abandoned !== true) {
                    const picksSnap = await adminDb.collection('picks')
                        .where('matchupId', '==', propDoc.id)
                        .limit(1)
                        .get();
                    let hasPicks = !picksSnap.empty;
                    if (!hasPicks) {
                        const pickemSnap = await adminDb.collection('pickemPicks')
                            .where('matchupId', '==', propDoc.id)
                            .limit(1)
                            .get();
                        hasPicks = !pickemSnap.empty;
                    }

                    if (!hasPicks) {
                        updateData.abandoned = true;
                        updateData.active = false;
                    }
                }
            }

            const shouldUpdate = needsPropUpdate || (updateData.abandoned !== undefined && updateData.abandoned !== data.abandoned) || (updateData.active !== undefined && updateData.active !== data.active);

            if (shouldUpdate) {
                batch.update(propDoc.ref, updateData);
                opCount++;
            }

            if (newStatus === 'STATUS_FINAL' && data.status !== 'STATUS_FINAL') {
                matchupsToGrade.push({ ...data, ...updateData, id: propDoc.id, gameId: propDoc.id });
                matchupsToSyncToPickem.push({ ...data, ...updateData, id: propDoc.id, gameId: propDoc.id });
            } else if (newStatus !== data.status || aScore !== data.awayTeam?.score || bScore !== data.homeTeam?.score) {
                matchupsToSyncToPickem.push({ ...data, ...updateData, id: propDoc.id, gameId: propDoc.id });
            }

            if (opCount >= 450) {
                await batch.commit();
                batch = adminDb.batch();
                opCount = 0;
            }
        }

        if (opCount > 0) {
            await batch.commit();
        }
    } catch (e) {
        console.error('Error in processActivePlayerProps', e);
    }
}

/**
 * Synchronizes matchup updates into pickemMatchups and invokes gradePickemMatchups for any final games.
 * Exported so other sports ingestion providers (such as Apify Equibase horse racing) can seamlessly sync to Pick'Em.
 */
export async function syncMatchupsToPickemAndGrade(
  adminDb: any,
  matchups: any[],
  preloadedPickemMatchupIds?: Set<string>
): Promise<void> {
  if (!adminDb || !matchups || matchups.length === 0) return;

  let pickemMatchupIds = preloadedPickemMatchupIds;
  if (!pickemMatchupIds) {
    const nowMs = Date.now();
    if (cachedInternalPickemMatchupIds && (nowMs - cachedInternalPickemMatchupIds.timestamp) < PICKEM_MATCHUP_IDS_TTL_MS) {
      pickemMatchupIds = cachedInternalPickemMatchupIds.ids;
    } else {
      pickemMatchupIds = new Set<string>();
      try {
        const pickemMatchupsSnap = await adminDb.collection('pickemMatchups').where('status', 'in', ['STATUS_SCHEDULED', 'STATUS_IN_PROGRESS', 'STATUS_POSTPONED']).get();
        for (const doc of pickemMatchupsSnap.docs) {
          const gameId = doc.data().gameId;
          if (gameId) pickemMatchupIds.add(String(gameId));
        }
        cachedInternalPickemMatchupIds = { ids: pickemMatchupIds, timestamp: nowMs };
      } catch (err) {
        console.error("Error fetching pickem match IDs", err);
      }
    }
  }

  const uniqueGameIds = Array.from(new Set(matchups.map(m => m.gameId)))
    .filter(id => id && pickemMatchupIds?.has(String(id)));
  if (uniqueGameIds.length === 0) return;

  const matchupMap = new Map(matchups.map(m => [m.gameId, m]));
  const pickemMatchupsToGrade: any[] = [];
  let campaignMap = new Map<string, any>();
  const nowMs = Date.now();

  if (cachedPickemCampaigns && (nowMs - cachedPickemCampaigns.timestamp) < PICKEM_CAMPAIGNS_TTL_MS) {
    campaignMap = cachedPickemCampaigns.map;
  } else {
    try {
      const campSnaps = await adminDb.collection('pickemCampaigns').get();
      campSnaps.docs.forEach((cDoc: any) => {
        campaignMap.set(cDoc.id, { id: cDoc.id, ...cDoc.data() });
      });
      cachedPickemCampaigns = { map: campaignMap, timestamp: nowMs };
    } catch (campErr) {
      console.warn('[Sync] Failed to load pickemCampaigns for pickem sync:', campErr);
      if (cachedPickemCampaigns) {
        campaignMap = cachedPickemCampaigns.map;
      }
    }
  }

  let pickemBatch = adminDb.batch();
  let pickemOpCount = 0;

  for (let i = 0; i < uniqueGameIds.length; i += 15) {
    const rawChunk = uniqueGameIds.slice(i, i + 15);
    const chunk = Array.from(new Set([
      ...rawChunk.map(id => String(id)),
      ...rawChunk.map(id => Number(id)).filter(n => !isNaN(n))
    ])).slice(0, 30);

    try {
      const pickemSnaps = await adminDb.collection('pickemMatchups').where('gameId', 'in', chunk).get();
      for (const doc of pickemSnaps.docs) {
        const pData = doc.data();
        const matchup = matchupMap.get(pData.gameId) || matchupMap.get(String(pData.gameId)) || matchupMap.get(Number(pData.gameId));
        if (!matchup) continue;

        const camp = pData.campaignId ? campaignMap.get(pData.campaignId) : null;
        const campName = pData.campaignName || camp?.name || '';
        const docIdStr = String(doc.id || '').toLowerCase();
        const pDataCampIdStr = String(pData.campaignId || '').toLowerCase();
        const pDataMetadataCampIdStr = String(pData.metadata?.campaignId || '').toLowerCase();
        const campNameStr = typeof campName === 'string' ? campName.toLowerCase() : '';

        const isYesDay = !!(
          pData.isCharity ||
          pData.metadata?.isCharity ||
          camp?.isCharity ||
          pData.campaignId === 'yes_day_2026' ||
          pData.campaignId === 'charity' ||
          pData.campaignId === 'aUqhDhT3vKWfkPgSAVzf' ||
          pDataCampIdStr === 'yes_day_2026' ||
          pDataCampIdStr === 'charity' ||
          pDataCampIdStr === 'auqhdht3vkwfkpgsavzf' ||
          pDataMetadataCampIdStr === 'yes_day_2026' ||
          pDataMetadataCampIdStr === 'charity' ||
          pDataMetadataCampIdStr === 'auqhdht3vkwfkpgsavzf' ||
          campName === 'YES Day Walk for Autism 2026' ||
          campNameStr.includes('yes day') ||
          campNameStr.includes('walk for autism') ||
          docIdStr.startsWith('yes_day') ||
          docIdStr.startsWith('charity') ||
          docIdStr.includes('auqhdht3vkwfkpgsavzf')
        );
        const isManualOverride = !isYesDay && (pData.manualTypeOverride === true || pData.isManualOverride === true);
        const campaignForcesStandard = camp?.defaultMatchType === 'STANDARD';

        const updateData: any = {
          status: matchup.status,
          statusDesc: matchup.statusDesc,
          'homeTeam.score': matchup.homeTeam?.score ?? 0,
          'awayTeam.score': matchup.awayTeam?.score ?? 0,
          updatedAt: Date.now()
        };

        let needsUpdate = false;
        if (matchup.league && pData.league !== matchup.league) {
          updateData.league = matchup.league;
          needsUpdate = true;
        }
        if (pData.status !== updateData.status ||
            pData.statusDesc !== updateData.statusDesc ||
            pData.homeTeam?.score !== updateData['homeTeam.score'] ||
            pData.awayTeam?.score !== updateData['awayTeam.score']) {
            needsUpdate = true;
        }

        const baseTitle = matchup.title || pData.title || '';

        if (isYesDay) {
          if (pData.type !== 'STANDARD') {
            updateData.type = 'STANDARD';
            needsUpdate = true;
          }
          if (pData.manualTypeOverride) {
            updateData.manualTypeOverride = false;
            needsUpdate = true;
          }
          const expectedTitle = baseTitle.replace(/ - ATS$/, '');
          if (pData.title !== expectedTitle) {
            updateData.title = expectedTitle;
            needsUpdate = true;
          }
        } else if (isManualOverride) {
          const currentType = pData.type || 'STANDARD';
          const expectedTitle = currentType === 'SPREAD'
            ? (baseTitle.endsWith(' - ATS') ? baseTitle : `${baseTitle} - ATS`)
            : baseTitle.replace(/ - ATS$/, '');

          if (pData.title !== expectedTitle) {
            updateData.title = expectedTitle;
            needsUpdate = true;
          }

          if (currentType === 'SPREAD') {
            const gameTime = matchup.startTime || pData.startTime;
            const canUpdateSpread = !pData.metadata?.spreadLocked && isBeforeThursdaySpreadLock(gameTime);
            if (canUpdateSpread && matchup.metadata?.spread !== undefined && matchup.metadata?.spread !== null) {
              if (pData.metadata?.spread !== matchup.metadata.spread) {
                updateData['metadata.spread'] = matchup.metadata.spread;
                needsUpdate = true;
              }
            }
          }
        } else {
          if (pData.type === 'STANDARD' && matchup.type === 'SPREAD' && !campaignForcesStandard) {
            updateData.type = 'SPREAD';
            updateData['metadata.spread'] = matchup.metadata?.spread || null;
            updateData.title = baseTitle.endsWith(' - ATS') ? baseTitle : `${baseTitle} - ATS`;
            needsUpdate = true;
          } else if (pData.type === 'SPREAD') {
            const gameTime = matchup.startTime || pData.startTime;
            const canUpdateSpread = !pData.metadata?.spreadLocked && isBeforeThursdaySpreadLock(gameTime);
            if (canUpdateSpread && matchup.metadata?.spread !== undefined && matchup.metadata?.spread !== null) {
              if (pData.metadata?.spread !== matchup.metadata.spread) {
                updateData['metadata.spread'] = matchup.metadata.spread;
                needsUpdate = true;
              }
            }
            const expectedTitle = baseTitle.endsWith(' - ATS') ? baseTitle : `${baseTitle} - ATS`;
            if (pData.title !== expectedTitle) {
              updateData.title = expectedTitle;
              needsUpdate = true;
            }
          } else {
            const expectedTitle = baseTitle.replace(/ - ATS$/, '');
            if (pData.title !== expectedTitle) {
              updateData.title = expectedTitle;
              needsUpdate = true;
            }
          }
        }

        if (needsUpdate) {
          pickemBatch.update(doc.ref, updateData);
          pickemOpCount++;

          if (pickemOpCount >= 500) {
            await pickemBatch.commit();
            pickemBatch = adminDb.batch();
            pickemOpCount = 0;
          }
        }

        if (updateData.status === 'STATUS_FINAL' || updateData.status === 'STATUS_POSTPONED') {
          const effectiveType = updateData.type || pData.type || 'STANDARD';
          const effectiveTitle = updateData.title || pData.title || '';
          const needsGrading =
            needsUpdate ||
            !pData.winnerId ||
            !pData.isGraded ||
            (isYesDay && pData.type !== 'STANDARD');

          if (needsGrading) {
            pickemMatchupsToGrade.push({
              ...pData,
              type: effectiveType,
              title: effectiveTitle,
              status: matchup.status,
              statusDesc: matchup.statusDesc,
              homeTeam: { ...(pData.homeTeam || {}), score: matchup.homeTeam?.score ?? 0 },
              awayTeam: { ...(pData.awayTeam || {}), score: matchup.awayTeam?.score ?? 0 },
              id: doc.id
            });
          } else {
            const checkTargetIds = new Set<string>();
            if (doc.id) checkTargetIds.add(String(doc.id));
            if (pData.gameId) checkTargetIds.add(String(pData.gameId));
            if (isYesDay) {
              const aliases = Array.from(new Set(['yes_day_2026', 'charity', 'aUqhDhT3vKWfkPgSAVzf', 'YES Day Walk for Autism 2026', pData.campaignId, pData.campaignName])).filter(Boolean);
              aliases.forEach(cid => {
                if (pData.gameId) checkTargetIds.add(`${cid}_${pData.week || 1}_${pData.gameId}`);
                if (doc.id) checkTargetIds.add(`${cid}_${doc.id}`);
              });
            }
            const checkList = Array.from(checkTargetIds).slice(0, 30);

            if (checkList.length > 0) {
              const pendingPicksSnap = await adminDb.collection('pickemPicks')
                .where('matchupId', 'in', checkList)
                .where('status', '==', 'PENDING')
                .limit(1)
                .get();

              if (!pendingPicksSnap.empty) {
                pickemMatchupsToGrade.push({
                  ...pData,
                  type: effectiveType,
                  title: effectiveTitle,
                  status: matchup.status,
                  statusDesc: matchup.statusDesc,
                  homeTeam: { ...(pData.homeTeam || {}), score: matchup.homeTeam?.score ?? 0 },
                  awayTeam: { ...(pData.awayTeam || {}), score: matchup.awayTeam?.score ?? 0 },
                  id: doc.id
                });
              }
            }
          }
        }
      }
    } catch (err) {
      console.error(`[Sync] Error syncing pickem matchup chunk:`, err);
    }
  }

  if (pickemOpCount > 0) {
    await pickemBatch.commit();
  }

  if (pickemMatchupsToGrade.length > 0) {
    await gradePickemMatchups(pickemMatchupsToGrade);
  }
}

