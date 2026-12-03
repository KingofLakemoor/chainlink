import { describe, it, expect, vi } from 'vitest';
import { purgeStaleUnpickedMatchups } from './matchupCleanupService.js';

interface MockDoc {
  id: string;
  data: Record<string, any>;
}

function createMockDb(collections: Record<string, MockDoc[]>) {
  const deletedIds: string[] = [];

  const filterDocs = (docs: MockDoc[], filters: Array<{ field: string; op: string; value: any }>) => {
    return docs.filter((d) =>
      filters.every(({ field, op, value }) => {
        const fieldVal = d.data[field];
        if (op === '==') return fieldVal === value;
        if (op === 'in') return Array.isArray(value) && value.includes(fieldVal);
        return true;
      })
    );
  };

  const makeQuery = (colName: string, filters: Array<{ field: string; op: string; value: any }> = []) => ({
    where: (field: string, op: string, value: any) =>
      makeQuery(colName, [...filters, { field, op, value }]),
    limit: (n: number) => ({
      get: async () => {
        const matched = filterDocs(collections[colName] || [], filters).slice(0, n);
        return {
          empty: matched.length === 0,
          docs: matched.map((d) => ({
            id: d.id,
            ref: { id: d.id, delete: vi.fn(async () => { deletedIds.push(d.id); }) },
            data: () => d.data,
          })),
        };
      },
    }),
    get: async () => {
      const matched = filterDocs(collections[colName] || [], filters);
      return {
        empty: matched.length === 0,
        docs: matched.map((d) => ({
          id: d.id,
          ref: { id: d.id, delete: vi.fn(async () => { deletedIds.push(d.id); }) },
          data: () => d.data,
        })),
      };
    },
  });

  const batchCommit = vi.fn(async () => {});
  const batchDelete = vi.fn((ref: any) => {
    deletedIds.push(ref.id);
  });

  const db = {
    collection: (colName: string) => makeQuery(colName),
    batch: () => ({
      delete: batchDelete,
      commit: batchCommit,
    }),
  };

  return { db, deletedIds, batchDelete, batchCommit };
}

describe('purgeStaleUnpickedMatchups', () => {
  const NOW = new Date('2026-12-03T12:00:00Z').getTime();
  const HOUR = 60 * 60 * 1000;

  it('deletes past inactive HORSE_RACING and past LMX matchups with zero picks while preserving recent/future/override/final ones', async () => {
    const { db, deletedIds, batchCommit } = createMockDb({
      matchups: [
        // Past inactive horse racing (5 days ago) -> SHOULD DELETE
        {
          id: 'equibase_BEL_R1',
          data: { gameId: 'equibase_BEL_R1', league: 'HORSE_RACING', status: 'STATUS_SCHEDULED', active: false, startTime: NOW - 120 * HOUR },
        },
        // Past horse racing just 5 mins ago -> SHOULD DELETE (horse grace period is 0)
        {
          id: 'equibase_LRL_R1',
          data: { gameId: 'equibase_LRL_R1', league: 'HORSE_RACING', status: 'STATUS_SCHEDULED', active: false, startTime: NOW - 5 * 60 * 1000 },
        },
        // Past LMX game (7 days ago) -> SHOULD DELETE
        {
          id: 'lmx_1',
          data: { gameId: 'lmx_1', league: 'LMX', status: 'STATUS_SCHEDULED', active: false, startTime: NOW - 168 * HOUR },
        },
        // Previously soft-abandoned past matchup -> SHOULD DELETE
        {
          id: 'atp_abandoned',
          data: { gameId: 'atp_abandoned', league: 'ATP', status: 'STATUS_SCHEDULED', active: false, abandoned: true, startTime: NOW - 48 * HOUR },
        },
        // Non-horse game started 2 hours ago (within 6h grace period) -> KEEP
        {
          id: 'nba_recent',
          data: { gameId: 'nba_recent', league: 'NBA', status: 'STATUS_SCHEDULED', active: true, startTime: NOW - 2 * HOUR },
        },
        // Future horse race -> KEEP
        {
          id: 'equibase_FUTURE',
          data: { gameId: 'equibase_FUTURE', league: 'HORSE_RACING', status: 'STATUS_SCHEDULED', active: false, startTime: NOW + 2 * HOUR },
        },
        // Admin override matchup -> KEEP
        {
          id: 'custom_override',
          data: { gameId: 'custom_override', league: 'LMX', status: 'STATUS_SCHEDULED', active: false, adminOverride: true, startTime: NOW - 100 * HOUR },
        },
        // Final matchup marked abandoned -> KEEP (never delete STATUS_FINAL)
        {
          id: 'final_match',
          data: { gameId: 'final_match', league: 'NFL', status: 'STATUS_FINAL', active: false, abandoned: true, startTime: NOW - 100 * HOUR },
        },
      ],
      picks: [],
      pickemPicks: [],
      pickemMatchups: [],
      link4Matchups: [],
      brackets: [],
    });

    const result = await purgeStaleUnpickedMatchups(db, { now: NOW });

    expect(result.purgedCount).toBe(4);
    expect(result.purgedGameIds).toEqual(
      expect.arrayContaining(['equibase_BEL_R1', 'equibase_LRL_R1', 'lmx_1', 'atp_abandoned'])
    );
    expect(deletedIds).toEqual(
      expect.arrayContaining(['equibase_BEL_R1', 'equibase_LRL_R1', 'lmx_1', 'atp_abandoned'])
    );
    expect(result.purgedByLeague).toEqual({
      HORSE_RACING: 2,
      LMX: 1,
      ATP: 1,
    });
    expect(batchCommit).toHaveBeenCalledTimes(1);
  });

  it('preserves past matchups that have picks in picks, pickemPicks, pickemMatchups, link4Matchups, or active brackets', async () => {
    const { db, deletedIds } = createMockDb({
      matchups: [
        { id: 'has_main_pick', data: { gameId: 'has_main_pick', league: 'HORSE_RACING', status: 'STATUS_SCHEDULED', active: false, startTime: NOW - 48 * HOUR } },
        { id: 'has_pickem_pick', data: { gameId: 'has_pickem_pick', league: 'LMX', status: 'STATUS_SCHEDULED', active: false, startTime: NOW - 48 * HOUR } },
        { id: 'in_pickem_campaign', data: { gameId: 'in_pickem_campaign', league: 'LMX', status: 'STATUS_SCHEDULED', active: false, startTime: NOW - 48 * HOUR } },
        { id: 'in_turf_segment', data: { gameId: 'in_turf_segment', league: 'HORSE_RACING', status: 'STATUS_SCHEDULED', active: false, startTime: NOW - 48 * HOUR } },
        { id: 'in_active_bracket', data: { gameId: 'in_active_bracket', league: 'MBB', status: 'STATUS_SCHEDULED', active: false, startTime: NOW - 48 * HOUR } },
        { id: 'truly_orphaned', data: { gameId: 'truly_orphaned', league: 'HORSE_RACING', status: 'STATUS_SCHEDULED', active: false, startTime: NOW - 48 * HOUR } },
      ],
      picks: [{ id: 'p1', data: { matchupId: 'has_main_pick', userId: 'u1' } }],
      pickemPicks: [{ id: 'pp1', data: { matchupId: 'has_pickem_pick', userId: 'u1' } }],
      pickemMatchups: [{ id: 'pm1', data: { gameId: 'in_pickem_campaign' } }],
      link4Matchups: [{ id: 'seg1_in_turf_segment', data: { gameId: 'in_turf_segment', segmentId: 'seg1' } }],
      brackets: [{ id: 'b1', data: { status: 'ACTIVE', matchIds: { r1m1: 'in_active_bracket' } } }],
    });

    const result = await purgeStaleUnpickedMatchups(db, { now: NOW });

    expect(result.purgedCount).toBe(1);
    expect(result.purgedGameIds).toEqual(['truly_orphaned']);
    expect(result.skippedWithPicksCount).toBe(5);
    expect(deletedIds).toEqual(['truly_orphaned']);
  });

  it('supports dryRun mode without deleting any documents', async () => {
    const { db, deletedIds, batchCommit } = createMockDb({
      matchups: [
        { id: 'equibase_DRY', data: { gameId: 'equibase_DRY', league: 'HORSE_RACING', status: 'STATUS_SCHEDULED', active: false, startTime: NOW - 48 * HOUR } },
      ],
      picks: [],
      pickemPicks: [],
      pickemMatchups: [],
      link4Matchups: [],
      brackets: [],
    });

    const result = await purgeStaleUnpickedMatchups(db, { now: NOW, dryRun: true });

    expect(result.purgedCount).toBe(1);
    expect(result.purgedGameIds).toEqual(['equibase_DRY']);
    expect(deletedIds).toEqual([]);
    expect(batchCommit).not.toHaveBeenCalled();
  });
});
