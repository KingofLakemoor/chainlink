import { describe, it, expect } from 'vitest';
import {
  executeRollover,
  compareBestChain,
  compareCurrentChain,
  compareMostWins,
  compareWinRate,
  compareLeaderboardStanding,
  getOrBuildMonthlySnapshot,
  ParticipantRecord,
} from './monthlyRollover';

describe('Monthly Rollover Logic & Cemented Snapshots', () => {
  it('resets monthly stats, archives historicalStats, and cements permanent snapshot with tiebreakers', async () => {
    const userUpdates: Array<{ id: string; data: any }> = [];
    const chainUpdates: Array<{ id: string; data: any }> = [];
    let notificationCreated: any = null;
    let savedSnapshotDoc: any = null;

    const mockUserData1 = {
      id: 'user1',
      username: 'Alice',
      stats: { wins: 15, losses: 5, pushes: 1 },
      allTimeStats: { wins: 50, losses: 20, pushes: 5 },
      allTimeBest: 8,
      historicalStats: {},
    };

    const mockUserData2 = {
      id: 'user2',
      username: 'Bob',
      stats: { wins: 10, losses: 5, pushes: 0 },
      allTimeStats: { wins: 30, losses: 15, pushes: 2 },
      allTimeBest: 8,
      historicalStats: {},
    };

    const chainsMap: Record<string, any> = {
      user1: {
        id: 'user1_current',
        userId: 'user1',
        chain: 4,
        best: 8,
        allTimeBest: 8,
      },
      user2: {
        id: 'user2_current',
        userId: 'user2',
        chain: 2,
        best: 8,
        allTimeBest: 8,
      },
    };

    const createQueryMock = () => ({
      limit: () => createQueryMock(),
      startAfter: () => createQueryMock(),
      get: async () => ({
        empty: false,
        docs: [
          {
            id: mockUserData1.id,
            ref: { id: mockUserData1.id },
            data: () => mockUserData1,
          },
          {
            id: mockUserData2.id,
            ref: { id: mockUserData2.id },
            data: () => mockUserData2,
          },
        ],
      }),
    });

    const mockAdminDb: any = {
      collection: (collName: string) => {
        if (collName === 'users') {
          return {
            orderBy: () => createQueryMock(),
            doc: (id: string) => ({ id }),
          };
        }
        if (collName === 'chains') {
          return {
            where: (_field: string, op: string, val: any) => ({
              get: async () => {
                if (op === 'in' && Array.isArray(val)) {
                  const docs = val
                    .map(uid => chainsMap[uid])
                    .filter(Boolean)
                    .map(chain => ({ id: chain.id, ref: { id: chain.id }, data: () => chain }));
                  return { docs };
                }
                const chain = chainsMap[val];
                return {
                  docs: chain ? [{ id: chain.id, ref: { id: chain.id }, data: () => chain }] : [],
                };
              },
            }),
            doc: (id: string) => ({ id }),
          };
        }
        if (collName === 'notifications') {
          return {
            doc: () => ({
              set: async (data: any) => {
                notificationCreated = data;
              },
            }),
          };
        }
        if (collName === 'monthlyResults') {
          return {
            doc: (id: string) => ({
              id,
              set: async (data: any) => {
                savedSnapshotDoc = { id, data };
              },
              get: async () => ({
                exists: !!savedSnapshotDoc,
                data: () => savedSnapshotDoc?.data,
              }),
            }),
          };
        }
        return {};
      },
      batch: () => ({
        update: (ref: any, data: any) => {
          if (ref.id === 'user1' || ref.id === 'user2') {
            userUpdates.push({ id: ref.id, data });
          } else if (ref.id === 'user1_current' || ref.id === 'user2_current') {
            chainUpdates.push({ id: ref.id, data });
          }
        },
        commit: async () => {},
      }),
    };

    const result = await executeRollover(mockAdminDb, '2026-08');

    expect(result).toBeDefined();
    expect(result.monthKey).toBe('2026-08');
    expect(result.totalParticipants).toBe(2);

    // Verify snapshot was created in monthlyResults
    expect(savedSnapshotDoc).not.toBeNull();
    expect(savedSnapshotDoc.id).toBe('2026-08');
    const snapshot = savedSnapshotDoc.data;
    expect(snapshot.monthKey).toBe('2026-08');
    expect(snapshot.monthLabel).toBe('August 2026');
    expect(snapshot.totalParticipants).toBe(2);
    expect(snapshot.totalWins).toBe(25);
    expect(snapshot.totalLosses).toBe(10);
    expect(snapshot.globalWinRate).toBeCloseTo((25 / 35) * 100, 1);

    // Longest Chain Tiebreaker: both bestChain = 8.
    // Alice has 15 wins vs Bob with 10 wins.
    // Therefore Alice should win topBestChain on tiebreaker!
    expect(snapshot.winners.topBestChain).not.toBeNull();
    expect(snapshot.winners.topBestChain.userId).toBe('user1');
    expect(snapshot.winners.topBestChain.displayName).toBe('Alice');
    expect(snapshot.winners.topBestChain.bestChain).toBe(8);
    expect(snapshot.winners.topBestChain.tiebreakerNote).toContain('15 Wins');

    // Standings should place Alice first, Bob second
    expect(snapshot.rankings.length).toBe(2);
    expect(snapshot.rankings[0].userId).toBe('user1');
    expect(snapshot.rankings[0].rank).toBe(1);
    expect(snapshot.rankings[1].userId).toBe('user2');
    expect(snapshot.rankings[1].rank).toBe(2);

    // Verify user historicalStats has cemented rank and chain
    const aliceUpdate = userUpdates.find(u => u.id === 'user1')?.data;
    expect(aliceUpdate.historicalStats['2026-08'].rank).toBe(1);
    expect(aliceUpdate.historicalStats['2026-08'].longestWinChain).toBe(8);
    expect(aliceUpdate.historicalStats['2026-08'].endOfMonthChain).toBe(4);

    // Chains reset to 0
    expect(chainUpdates.length).toBe(2);
    expect(chainUpdates[0].data.chain).toBe(0);
    expect(chainUpdates[0].data.best).toBe(0);

    // Notification created
    expect(notificationCreated).not.toBeNull();
    expect(notificationCreated.title).toBe('Monthly Winners! 🏅');

    // Test getOrBuildMonthlySnapshot retrieves the cemented snapshot
    const fetched = await getOrBuildMonthlySnapshot(mockAdminDb, '2026-08');
    expect(fetched).not.toBeNull();
    expect(fetched?.winners.topBestChain.userId).toBe('user1');
  });

  describe('Tiebreaker Comparators', () => {
    it('breaks best chain tie by wins, winRate, currentChain, and fewer losses', () => {
      const p1: ParticipantRecord = {
        userId: 'p1',
        displayName: 'P1',
        bestChain: 10,
        currentChain: 5,
        wins: 20,
        losses: 5,
        pushes: 0,
        stats: { wins: 20, losses: 5, pushes: 0 },
        winRate: 80,
        totalDecisions: 25,
      };

      const p2: ParticipantRecord = {
        userId: 'p2',
        displayName: 'P2',
        bestChain: 10,
        currentChain: 6,
        wins: 18,
        losses: 2,
        pushes: 0,
        stats: { wins: 18, losses: 2, pushes: 0 },
        winRate: 90,
        totalDecisions: 20,
      };

      // p1 has more wins (20 vs 18) -> p1 sorts before p2 (negative diff)
      const diff1 = compareBestChain(p1, p2);
      expect(diff1).toBeLessThan(0);

      // If wins are equal, higher winRate wins
      const p3: ParticipantRecord = {
        ...p2,
        wins: 20,
        stats: { wins: 20, losses: 2, pushes: 0 },
        winRate: 90.9,
        totalDecisions: 22,
      };
      const diff2 = compareBestChain(p1, p3);
      expect(diff2).toBeGreaterThan(0); // p3 (90.9%) sorts before p1 (80%)
    });

    it('breaks current chain tie by bestChain and wins', () => {
      const p1: ParticipantRecord = {
        userId: 'p1',
        displayName: 'P1',
        bestChain: 12,
        currentChain: 7,
        wins: 15,
        losses: 5,
        pushes: 0,
        stats: { wins: 15, losses: 5, pushes: 0 },
        winRate: 75,
        totalDecisions: 20,
      };

      const p2: ParticipantRecord = {
        userId: 'p2',
        displayName: 'P2',
        bestChain: 9,
        currentChain: 7,
        wins: 15,
        losses: 5,
        pushes: 0,
        stats: { wins: 15, losses: 5, pushes: 0 },
        winRate: 75,
        totalDecisions: 20,
      };

      const diff = compareCurrentChain(p1, p2);
      expect(diff).toBeLessThan(0); // p1 has better bestChain (12 vs 9)
    });

    it('breaks most wins tie by winRate and longest chain', () => {
      const p1: ParticipantRecord = {
        userId: 'p1',
        displayName: 'P1',
        bestChain: 8,
        currentChain: 4,
        wins: 25,
        losses: 3,
        pushes: 0,
        stats: { wins: 25, losses: 3, pushes: 0 },
        winRate: 89.3,
        totalDecisions: 28,
      };

      const p2: ParticipantRecord = {
        userId: 'p2',
        displayName: 'P2',
        bestChain: 10,
        currentChain: 2,
        wins: 25,
        losses: 7,
        pushes: 0,
        stats: { wins: 25, losses: 7, pushes: 0 },
        winRate: 78.1,
        totalDecisions: 32,
      };

      const diff = compareMostWins(p1, p2);
      expect(diff).toBeLessThan(0); // p1 has higher winRate (89.3% vs 78.1%)
    });

    it('sorts standings correctly via compareLeaderboardStanding', () => {
      const p1: ParticipantRecord = {
        userId: 'p1',
        displayName: 'P1',
        bestChain: 8,
        currentChain: 4,
        wins: 20,
        losses: 5,
        pushes: 0,
        stats: { wins: 20, losses: 5, pushes: 0 },
        winRate: 80,
        totalDecisions: 25,
      };

      const p2: ParticipantRecord = {
        userId: 'p2',
        displayName: 'P2',
        bestChain: 10,
        currentChain: 4,
        wins: 20,
        losses: 5,
        pushes: 0,
        stats: { wins: 20, losses: 5, pushes: 0 },
        winRate: 80,
        totalDecisions: 25,
      };

      const sortResult = compareLeaderboardStanding(p1, p2);
      expect(sortResult).toBeGreaterThan(0); // p2 (bestChain 10) comes before p1 (bestChain 8)
    });
  });

  describe('End-of-Month Current Chain Capture & Recovery', () => {
    it('handles >30 users without hitting Firestore 30-item in-query limit and matches <uid>_current docs without userId field', async () => {
      const users = Array.from({ length: 35 }, (_, i) => ({
        id: `u${i + 1}`,
        username: `Player${i + 1}`,
        stats: { wins: i + 1, losses: 1, pushes: 0 },
        allTimeStats: { wins: i + 1, losses: 1, pushes: 0 },
        allTimeBest: 5,
        historicalStats: {},
      }));

      // Chain docs intentionally omit `userId` on some entries and include negative chains
      const chainDocs = users.map((u, i) => ({
        id: `${u.id}_current`,
        ref: { id: `${u.id}_current` },
        data: () => ({
          chain: i === 0 ? -3 : (i % 5) + 1,
          best: 5,
          allTimeBest: 5,
        }),
      }));

      let savedSnapshot: any = null;
      const mockAdminDb: any = {
        collection: (collName: string) => {
          if (collName === 'users') {
            return {
              orderBy: () => ({
                limit: () => ({
                  get: async () => ({
                    empty: false,
                    docs: users.map(u => ({ id: u.id, ref: { id: u.id }, data: () => u })),
                  }),
                }),
              }),
            };
          }
          if (collName === 'chains') {
            return {
              get: async () => ({ docs: chainDocs }),
              where: (_field: string, _op: string, val: any[]) => {
                if (Array.isArray(val) && val.length > 30) {
                  throw new Error("INVALID_ARGUMENT: 'IN' supports up to 30 comparison values.");
                }
                return { get: async () => ({ docs: [] }) };
              },
            };
          }
          if (collName === 'monthlyResults') {
            return {
              doc: () => ({
                set: async (data: any) => { savedSnapshot = data; },
              }),
            };
          }
          if (collName === 'notifications') {
            return { doc: () => ({ set: async () => {} }) };
          }
          return {};
        },
        batch: () => ({
          update: () => {},
          commit: async () => {},
        }),
      };

      const result = await executeRollover(mockAdminDb, '2026-11');
      expect(savedSnapshot).not.toBeNull();
      expect(result.rankings.length).toBe(35);

      const u1 = result.rankings.find((r: any) => r.userId === 'u1');
      const u5 = result.rankings.find((r: any) => r.userId === 'u5');
      expect(u1?.currentChain).toBe(-3);
      expect(u5?.currentChain).toBe(5);
      expect(result.winners.topCurrentChain?.currentChain).toBe(5);
    });

    it('repairs an existing cemented snapshot where all active users have currentChain === 0 using resolved picks', async () => {
      // November 2026 in America/Los_Angeles
      const nov10 = Date.UTC(2026, 10, 10, 18, 0, 0);
      const nov15 = Date.UTC(2026, 10, 15, 18, 0, 0);
      const nov20 = Date.UTC(2026, 10, 20, 18, 0, 0);
      const nov28 = Date.UTC(2026, 10, 28, 18, 0, 0);
      const nov29 = Date.UTC(2026, 10, 29, 18, 0, 0);
      const dec02 = Date.UTC(2026, 11, 2, 18, 0, 0); // Outside Nov 2026, must be ignored

      const brokenSnapshot = {
        monthKey: '2026-11',
        monthLabel: 'November 2026',
        completedAt: Date.UTC(2026, 11, 1, 8, 0, 0),
        totalParticipants: 2,
        totalWins: 5,
        totalLosses: 3,
        totalPushes: 0,
        globalWinRate: 62.5,
        winners: {
          topCurrentChain: { userId: 'alice', username: 'Alice', currentChain: 0, bestChain: 3 },
          topBestChain: { userId: 'alice', username: 'Alice', currentChain: 0, bestChain: 3 },
          topWins: { userId: 'alice', username: 'Alice', wins: 3, currentChain: 0 },
          topWinRate: null,
        },
        rankings: [
          {
            rank: 1,
            id: 'alice',
            userId: 'alice',
            username: 'Alice',
            name: 'Alice',
            displayName: 'Alice',
            image: '',
            stats: { wins: 3, losses: 2, pushes: 0 },
            currentChain: 0,
            bestChain: 3,
            winRate: 60,
            totalDecisions: 5,
          },
          {
            rank: 2,
            id: 'bob',
            userId: 'bob',
            username: 'Bob',
            name: 'Bob',
            displayName: 'Bob',
            image: '',
            stats: { wins: 2, losses: 1, pushes: 0 },
            currentChain: 0,
            bestChain: 2,
            winRate: 66.7,
            totalDecisions: 3,
          },
        ],
      };

      // Alice ended Nov on L2 (W, W, W, L, L). Bob ended Nov on W2 (L, W, W) and had a Dec loss that shouldn't affect Nov.
      const mockPicks = [
        { userId: 'alice', status: 'WIN', updatedAt: nov10, createdAt: nov10 },
        { userId: 'alice', status: 'WIN', updatedAt: nov15, createdAt: nov15 },
        { userId: 'alice', status: 'WIN', updatedAt: nov20, createdAt: nov20 },
        { userId: 'alice', status: 'LOSS', updatedAt: nov28, createdAt: nov28 },
        { userId: 'alice', status: 'LOSS', updatedAt: nov29, createdAt: nov29 },
        { userId: 'bob', status: 'LOSS', updatedAt: nov10, createdAt: nov10 },
        { userId: 'bob', status: 'WIN', updatedAt: nov28, createdAt: nov28 },
        { userId: 'bob', status: 'WIN', updatedAt: nov29, createdAt: nov29 },
        { userId: 'bob', status: 'LOSS', updatedAt: dec02, createdAt: dec02 },
      ];

      let persistedSnapshot: any = null;
      const mockAdminDb: any = {
        collection: (collName: string) => {
          if (collName === 'monthlyResults') {
            return {
              doc: () => ({
                get: async () => ({
                  exists: true,
                  data: () => persistedSnapshot || brokenSnapshot,
                }),
                set: async (data: any) => {
                  persistedSnapshot = data;
                },
              }),
            };
          }
          if (collName === 'picks') {
            const filters: Array<{ field: string; op: string; val: number }> = [];
            const queryObj: any = {
              where: (field: string, op: string, val: number) => {
                filters.push({ field, op, val });
                return queryObj;
              },
              get: async () => {
                const matched = mockPicks.filter(p =>
                  filters.every(f => {
                    const v = (p as any)[f.field];
                    if (f.op === '>=') return v >= f.val;
                    if (f.op === '<') return v < f.val;
                    return true;
                  })
                );
                return { docs: matched.map((p, idx) => ({ id: `p${idx}`, data: () => p })) };
              },
            };
            return queryObj;
          }
          return {};
        },
      };

      const repaired = await getOrBuildMonthlySnapshot(mockAdminDb, '2026-11');
      expect(repaired).not.toBeNull();
      expect(persistedSnapshot).not.toBeNull();

      // Bob (W2) should now rank above Alice (L2)
      expect(repaired.rankings[0].userId).toBe('bob');
      expect(repaired.rankings[0].currentChain).toBe(2);
      expect(repaired.rankings[0].rank).toBe(1);

      expect(repaired.rankings[1].userId).toBe('alice');
      expect(repaired.rankings[1].currentChain).toBe(-2);
      expect(repaired.rankings[1].rank).toBe(2);

      // topCurrentChain winner should be Bob with W2
      expect(repaired.winners.topCurrentChain.userId).toBe('bob');
      expect(repaired.winners.topCurrentChain.currentChain).toBe(2);
    });

    it('backfills missing endOfMonthChain from resolved picks when reconstructing from historicalStats', async () => {
      const oct25 = Date.UTC(2026, 9, 25, 18, 0, 0);
      const oct26 = Date.UTC(2026, 9, 26, 18, 0, 0);
      const oct27 = Date.UTC(2026, 9, 27, 18, 0, 0);

      const mockUsers = [
        {
          id: 'u1',
          username: 'Champ',
          historicalStats: {
            '2026-10': {
              monthKey: '2026-10',
              monthLabel: 'October 2026',
              wins: 3,
              losses: 0,
              pushes: 0,
              longestWinChain: 3,
              // endOfMonthChain intentionally omitted (legacy rollover)
            },
          },
        },
      ];

      const mockPicks = [
        { userId: 'u1', status: 'WIN', updatedAt: oct25, createdAt: oct25 },
        { userId: 'u1', status: 'WIN', updatedAt: oct26, createdAt: oct26 },
        { userId: 'u1', status: 'WIN', updatedAt: oct27, createdAt: oct27 },
      ];

      let cachedSnapshot: any = null;
      const mockAdminDb: any = {
        collection: (collName: string) => {
          if (collName === 'monthlyResults') {
            return {
              doc: () => ({
                get: async () => ({ exists: false, data: () => null }),
                set: async (data: any) => { cachedSnapshot = data; },
              }),
            };
          }
          if (collName === 'users') {
            return {
              get: async () => ({
                docs: mockUsers.map(u => ({ id: u.id, data: () => u })),
              }),
            };
          }
          if (collName === 'picks') {
            const filters: Array<{ field: string; op: string; val: number }> = [];
            const queryObj: any = {
              where: (field: string, op: string, val: number) => {
                filters.push({ field, op, val });
                return queryObj;
              },
              get: async () => {
                const matched = mockPicks.filter(p =>
                  filters.every(f => {
                    const v = (p as any)[f.field];
                    if (f.op === '>=') return v >= f.val;
                    if (f.op === '<') return v < f.val;
                    return true;
                  })
                );
                return { docs: matched.map((p, idx) => ({ id: `p${idx}`, data: () => p })) };
              },
            };
            return queryObj;
          }
          return {};
        },
      };

      const snapshot = await getOrBuildMonthlySnapshot(mockAdminDb, '2026-10');
      expect(snapshot).not.toBeNull();
      expect(cachedSnapshot).not.toBeNull();
      expect(snapshot.rankings[0].currentChain).toBe(3);
      expect(snapshot.winners.topCurrentChain.currentChain).toBe(3);
    });
  });
});
