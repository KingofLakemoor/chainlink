import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('./grader.js', () => ({
  gradeMatchups: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('./scheduleProcessor.js', () => ({
  syncMatchupsToPickemAndGrade: vi.fn().mockResolvedValue(undefined)
}));

import {
  getApifyToken,
  parseRacePostTime,
  parseMorningLineOdds,
  cleanFirestorePayload,
  calculateImpliedProbability,
  impliedProbToAmericanMoneyline,
  DEFAULT_CURATED_TRACKS,
  parseEquibaseItems,
  generateBalancedHorseRacingMatchups,
  fetchEquibaseScraperData,
  syncEquibaseRacesToMatchups,
  purgeUnpickedHorseMatchups,
  runDailyHorseRacingScheduleSync,
  EQUIBASE_ACTOR_ID
} from './apifyHorseRacingService';

describe('Apify Equibase US Horse Racing Scraper Service', () => {
  beforeEach(() => {
    delete process.env.APIFY_API_TOKEN;
    delete process.env.APIFY_TOKEN;
    vi.restoreAllMocks();
  });

  describe('cleanFirestorePayload', () => {
    it('converts undefined properties to null recursively', () => {
      const input = {
        title: 'Race 1',
        purse: undefined,
        metadata: {
          surface: undefined,
          runners: [
            { horseName: 'Horse A', jockey: undefined, trainer: 'Trainer B' }
          ]
        }
      };

      const cleaned = cleanFirestorePayload(input);
      expect(cleaned.purse).toBeNull();
      expect(cleaned.metadata.surface).toBeNull();
      expect(cleaned.metadata.runners[0].jockey).toBeNull();
      expect(cleaned.metadata.runners[0].trainer).toBe('Trainer B');
    });

    it('handles top-level undefined', () => {
      expect(cleanFirestorePayload(undefined)).toBeNull();
    });
  });

  describe('getApifyToken', () => {
    it('returns empty string when no environment variables are set', () => {
      expect(getApifyToken()).toBe('');
    });

    it('returns APIFY_API_TOKEN when set', () => {
      process.env.APIFY_API_TOKEN = 'test_token_123';
      expect(getApifyToken()).toBe('test_token_123');
    });

    it('falls back to APIFY_TOKEN if APIFY_API_TOKEN is missing', () => {
      process.env.APIFY_TOKEN = 'fallback_token_456';
      expect(getApifyToken()).toBe('fallback_token_456');
    });
  });

  describe('parseRacePostTime', () => {
    it('returns timestamp if passed a valid positive number', () => {
      const ts = 1750000000000;
      expect(parseRacePostTime(ts)).toBe(ts);
    });

    it('parses valid ISO string date', () => {
      const isoStr = '2026-09-10T18:30:00Z';
      const expected = Date.parse(isoStr);
      expect(parseRacePostTime(isoStr)).toBe(expected);
    });

    it('parses time with dateStr', () => {
      const timeStr = '3:45 PM EDT';
      const dateStr = '2026-09-10';
      const parsed = parseRacePostTime(timeStr, dateStr);
      expect(parsed).toBeGreaterThan(0);
      expect(isNaN(parsed)).toBe(false);
    });
  });

  describe('parseMorningLineOdds & calculateImpliedProbability', () => {
    it('parses fractional odds like 3/1, 5/2, 9/5', () => {
      expect(parseMorningLineOdds('3/1')).toBe(3);
      expect(parseMorningLineOdds('5/2')).toBe(2.5);
      expect(parseMorningLineOdds('9/5')).toBe(1.8);
    });

    it('calculates implied probability correctly from fractional morning lines', () => {
      expect(calculateImpliedProbability('1/1')).toBeCloseTo(0.50, 2);
      expect(calculateImpliedProbability('2/1')).toBeCloseTo(0.333, 2);
      expect(calculateImpliedProbability('3/1')).toBeCloseTo(0.25, 2);
      expect(calculateImpliedProbability('5/2')).toBeCloseTo(0.2857, 2);
      expect(calculateImpliedProbability('1/2')).toBeCloseTo(0.667, 2);
    });

    it('converts implied probability to standard American moneyline odds', () => {
      expect(impliedProbToAmericanMoneyline(0.50)).toBe(-100);
      expect(impliedProbToAmericanMoneyline(0.333)).toBe(200);
      expect(impliedProbToAmericanMoneyline(0.25)).toBe(300);
      expect(impliedProbToAmericanMoneyline(0.667)).toBe(-200);
    });
  });

  describe('DEFAULT_CURATED_TRACKS', () => {
    it('contains curated tier-1 tracks including Turf Paradise (TUP)', () => {
      expect(DEFAULT_CURATED_TRACKS).toContain('TUP');
      expect(DEFAULT_CURATED_TRACKS).toContain('AQU');
      expect(DEFAULT_CURATED_TRACKS).toContain('CD');
      expect(DEFAULT_CURATED_TRACKS).toContain('DMR');
      expect(DEFAULT_CURATED_TRACKS).toContain('GP');
      expect(DEFAULT_CURATED_TRACKS).toContain('SA');
      expect(DEFAULT_CURATED_TRACKS.length).toBe(12);
    });
  });

  describe('generateBalancedHorseRacingMatchups', () => {
    it('generates Horse vs Field and Horse vs Horse Better Finish matchups', () => {
      const card = parseEquibaseItems([
        {
          trackName: 'Saratoga',
          trackCode: 'SAR',
          raceNumber: 4,
          date: '2026-09-10',
          winningHorse: 'Fierceness',
          runners: [
            { programNumber: '1', horseName: 'Fierceness', morningLineOdds: '1/1', finishPosition: 1 },
            { programNumber: '2', horseName: 'Sierra Leone', morningLineOdds: '5/2', finishPosition: 2 },
            { programNumber: '3', horseName: 'Muth', morningLineOdds: '8/1', finishPosition: 3 }
          ]
        }
      ])[0];

      const balanced = generateBalancedHorseRacingMatchups(card);
      expect(balanced.length).toBe(2);

      // Horse vs Field
      const hvf = balanced.find(m => m.metadata.matchupType === 'HORSE_VS_FIELD');
      expect(hvf).toBeDefined();
      expect(hvf.title).toContain('Fierceness vs The Field');
      expect(hvf.homeTeam.name).toContain('Fierceness');
      expect(hvf.awayTeam.name).toContain('The Field');
      expect(hvf.winnerId).toBe('horse_1');

      // Horse vs Horse Head-to-Head
      const h2h = balanced.find(m => m.metadata.matchupType === 'HORSE_VS_HORSE');
      expect(h2h).toBeDefined();
      expect(h2h.title).toContain('Sierra Leone vs Muth');
      expect(h2h.winnerId).toBe('horse_2');
    });
  });

  describe('purgeUnpickedHorseMatchups', () => {
    it('deletes both active and inactive unpicked horse racing matchups when post time has passed', async () => {
      const mockHorseDocs = [
        {
          id: 'equibase_SAR_1',
          ref: { delete: vi.fn(), update: vi.fn() },
          data: () => ({
            gameId: 'equibase_SAR_1',
            league: 'HORSE_RACING',
            status: 'STATUS_SCHEDULED',
            active: true,
            startTime: Date.now() - 10 * 60 * 1000 // 10 minutes ago
          })
        },
        {
          id: 'equibase_BEL_1_h2h',
          ref: { delete: vi.fn(), update: vi.fn() },
          data: () => ({
            gameId: 'equibase_BEL_1_h2h',
            league: 'HORSE_RACING',
            status: 'STATUS_SCHEDULED',
            active: false,
            startTime: Date.now() - 24 * 60 * 60 * 1000 // 24 hours ago
          })
        }
      ];

      const mockDb = {
        collection: (colName: string) => {
          if (colName === 'matchups') {
            return {
              where: () => ({
                where: () => ({
                  get: async () => ({ docs: mockHorseDocs })
                }),
                get: async () => ({ docs: mockHorseDocs })
              })
            };
          }
          return {
            where: () => ({
              limit: () => ({
                get: async () => ({ empty: true, docs: [] })
              }),
              get: async () => ({ empty: true, docs: [] })
            })
          };
        }
      };

      const result = await purgeUnpickedHorseMatchups(mockDb);
      expect(result.purgedCount).toBe(2);
      expect(result.purgedGameIds).toEqual(expect.arrayContaining(['equibase_SAR_1', 'equibase_BEL_1_h2h']));
      expect(mockHorseDocs[0].ref.delete).toHaveBeenCalledTimes(1);
      expect(mockHorseDocs[1].ref.delete).toHaveBeenCalledTimes(1);
    });
  });

  describe('parseEquibaseItems', () => {
    it('normalizes pre-grouped race card objects with nested runners', () => {
      const rawInput = [
        {
          trackName: 'Saratoga',
          trackCode: 'SAR',
          raceNumber: 1,
          date: '2026-09-10',
          postTime: '2026-09-10T17:00:00Z',
          distance: '1 Mile',
          surface: 'Dirt',
          purse: '$100,000',
          runners: [
            {
              programNumber: '1',
              horseName: 'Fierceness',
              jockey: 'J. Velazquez',
              trainer: 'T. Pletcher',
              morningLineOdds: '2/1',
              finishPosition: 1,
              status: 'WINNER'
            },
            {
              programNumber: '2',
              horseName: 'Sierra Leone',
              jockey: 'T. Gaffalione',
              trainer: 'C. Brown',
              morningLineOdds: '5/2',
              finishPosition: 2
            }
          ]
        }
      ];

      const cards = parseEquibaseItems(rawInput);
      expect(cards.length).toBe(1);

      const card = cards[0];
      expect(card.raceId).toBe('SAR_20260910_R1');
      expect(card.trackName).toBe('Saratoga');
      expect(card.trackCode).toBe('SAR');
      expect(card.raceNumber).toBe(1);
      expect(card.status).toBe('STATUS_FINAL');
      expect(card.winningHorse).toBe('Fierceness');
      expect(card.runners.length).toBe(2);
      expect(card.runners[0].horseName).toBe('Fierceness');
      expect(card.runners[0].mlOddsNumber).toBe(2);
    });

    it('parses Horseshoe Indianapolis Race 1 card from Apify/Equibase payload', () => {
      const horseshoeIndInput = [
        {
          trackName: 'Horseshoe Indianapolis',
          trackCode: 'IND',
          raceNumber: 1,
          raceDate: '2026-10-19',
          postTime: '2:10 PM ET',
          distance: 'Six Furlongs',
          purse: '$18,500',
          runners: [
            { programNumber: '1', horseName: 'Mountain Mike (IN)', jockey: 'A Burgos', trainer: 'C Ramirez', morningLineOdds: '3/1' },
            { programNumber: '2', horseName: 'Lil Chance (IN)', jockey: 'M Pedroza, Jr.', trainer: 'M L Elliott', morningLineOdds: '2/1' },
            { programNumber: '3', horseName: 'Taneycomo (IN)', jockey: 'J Riquelme', trainer: 'J Paye', morningLineOdds: '25/1' },
            { programNumber: '4', horseName: 'Reachin Out (IN)', jockey: 'V Lara', trainer: 'D Green', morningLineOdds: '20/1' },
            { programNumber: '5', horseName: 'Ooh My Bob (IN)', jockey: 'M Meeks', trainer: 'D Douglass', morningLineOdds: '5/1' },
            { programNumber: 'SCR', horseName: "Leo's Beetle Bomb (IN)", scratched: true, morningLineOdds: '12/1' },
            { programNumber: '7', horseName: 'Eyes On Andy (IN)', jockey: 'A Serpa', trainer: 'J F Hill, Jr.', morningLineOdds: '5/2' }
          ]
        }
      ];

      const cards = parseEquibaseItems(horseshoeIndInput);
      expect(cards.length).toBe(1);

      const card = cards[0];
      expect(card.raceId).toBe('IND_20261019_R1');
      expect(card.trackName).toBe('Horseshoe Indianapolis');
      expect(card.trackCode).toBe('IND');
      expect(card.raceNumber).toBe(1);
      expect(card.runners.length).toBe(7);

      const scratchedRunner = card.runners.find(r => r.horseName.includes('Leo'));
      expect(scratchedRunner?.status).toBe('SCRATCHED');

      const activeRunners = card.runners.filter(r => r.status !== 'SCRATCHED');
      expect(activeRunners.length).toBe(6);

      const matchups = generateBalancedHorseRacingMatchups(card);
      expect(matchups.length).toBe(2);

      const hvf = matchups.find(m => m.metadata.matchupType === 'HORSE_VS_FIELD');
      expect(hvf).toBeDefined();
      expect(hvf.title).toBe('Horseshoe Indianapolis R1: Lil Chance (IN) vs The Field');
    });

    it('parses snake_case, venue, and alternative field keys from raw scraper JSON', () => {
      const snakeCaseInput = [
        {
          venue: 'Del Mar',
          track_code: 'DMR',
          race_number: '3',
          race_date: '2026-09-11',
          post_time: '4:30 PM PDT',
          horses: [
            {
              saddle: '4',
              horse_name: 'Subsanador',
              morning_line_odds: '3/1',
              jockey_name: 'M. Smith'
            },
            {
              cloth: '7',
              runner_name: 'Full Serrano',
              morning_line_odds: '4/1',
              jockey_name: 'J. Hernandez'
            }
          ]
        }
      ];

      const cards = parseEquibaseItems(snakeCaseInput);
      expect(cards.length).toBe(1);

      const card = cards[0];
      expect(card.trackName).toBe('Del Mar');
      expect(card.trackCode).toBe('DMR');
      expect(card.raceNumber).toBe(3);
      expect(card.raceDate).toBe('2026-09-11');
      expect(card.runners.length).toBe(2);
      expect(card.runners[0].horseName).toBe('Subsanador');
      expect(card.runners[0].programNumber).toBe('4');
      expect(card.runners[0].morningLineOdds).toBe('3/1');
      expect(card.runners[1].horseName).toBe('Full Serrano');
      expect(card.runners[1].programNumber).toBe('7');
    });

    it('skips empty runner cards in syncEquibaseRacesToMatchups to avoid generic cards', async () => {
      const emptyCard = parseEquibaseItems([
        {
          trackName: 'Unknown Track',
          raceNumber: 1,
          date: '2026-09-10',
          runners: []
        }
      ]);

      const storedPayloads: any[] = [];
      const mockDb = {
        collection: () => ({
          doc: () => ({
            get: async () => ({ exists: false }),
            set: async (data: any) => { storedPayloads.push(data); }
          })
        })
      };

      const res = await syncEquibaseRacesToMatchups(mockDb, emptyCard);
      expect(res.syncedCount).toBe(0);
      expect(storedPayloads.length).toBe(0);
    });

    it('formats matchup title and team names with horse names and morning line odds', async () => {
      const cards = parseEquibaseItems([
        {
          trackName: 'Keeneland',
          trackCode: 'KEE',
          raceNumber: 5,
          date: '2026-10-02',
          runners: [
            { programNumber: '2', horseName: 'Thorpedo Anna', morningLineOdds: '8/5' },
            { programNumber: '5', horseName: 'Leslie\'s Rose', morningLineOdds: '3/1' }
          ]
        }
      ]);

      const storedMap = new Map<string, any>();
      const mockDb = {
        collection: () => ({
          doc: (id: string) => ({
            get: async () => ({ exists: false }),
            set: async (data: any) => { storedMap.set(id, data); }
          })
        })
      };

      const res = await syncEquibaseRacesToMatchups(mockDb, cards);
      expect(res.syncedCount).toBeGreaterThan(0);

      const mainMatchup = storedMap.get('equibase_KEE_20261002_R5');
      expect(mainMatchup).toBeDefined();
      expect(mainMatchup.title).toBe('Keeneland R5: Thorpedo Anna vs Leslie\'s Rose');
      expect(mainMatchup.homeTeam.name).toBe('Thorpedo Anna (8/5)');
      expect(mainMatchup.awayTeam.name).toBe('Leslie\'s Rose (3/1)');
    });

    it('sets winnerId to homeTeam/awayTeam id and triggers gradeMatchups on final race cards', async () => {
      const cards = parseEquibaseItems([
        {
          trackName: 'Saratoga',
          trackCode: 'SAR',
          raceNumber: 3,
          date: '2026-08-20',
          winningHorse: 'Fierceness',
          status: 'FINAL',
          runners: [
            { programNumber: '4', horseName: 'Fierceness', finishPosition: 1 },
            { programNumber: '6', horseName: 'Sierra Leone', finishPosition: 2 }
          ]
        }
      ]);

      const storedMap = new Map<string, any>();
      const mockDb = {
        collection: () => ({
          doc: (id: string) => ({
            get: async () => ({ exists: false }),
            set: async (data: any) => { storedMap.set(id, data); }
          }),
          get: async () => ({ empty: true, docs: [] })
        }),
        batch: () => ({
          update: () => {},
          commit: async () => {}
        })
      };

      const res = await syncEquibaseRacesToMatchups(mockDb, cards);
      expect(res.syncedCount).toBeGreaterThan(0);

      const mainMatchup = storedMap.get('equibase_SAR_20260820_R3');
      expect(mainMatchup).toBeDefined();
      expect(mainMatchup.winnerId).toBe('program_4');
      expect(mainMatchup.homeTeam.id).toBe('program_4');
    });
  });

  describe('fetchEquibaseScraperData & runDailyHorseRacingScheduleSync', () => {
    it('returns error if APIFY_API_TOKEN is missing', async () => {
      const result = await fetchEquibaseScraperData();
      expect(result.success).toBe(false);
      expect(result.error).toContain('APIFY_API_TOKEN is missing');
    });

    it('fetches dataset items from datasetId ($0.00) when provided', async () => {
      process.env.APIFY_API_TOKEN = 'mock_token_789';

      let calledUrl = '';
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        calledUrl = String(url);
        return {
          ok: true,
          json: async () => [
            {
              trackName: 'Saratoga',
              trackCode: 'SAR',
              raceNumber: 1,
              raceDate: '2026-09-10',
              runners: [
                { programNumber: '1', horseName: 'Fierceness', morningLineOdds: '2/1' },
                { programNumber: '2', horseName: 'Sierra Leone', morningLineOdds: '5/2' }
              ]
            }
          ]
        } as Response;
      });

      const res = await fetchEquibaseScraperData({ datasetId: 'WkzbQMuFYuamGv3YF' });
      expect(res.success).toBe(true);
      expect(res.source).toBe('dataset');
      expect(calledUrl).toContain('/datasets/WkzbQMuFYuamGv3YF/items');
      expect(res.cards.length).toBe(1);
    });

    it('fetches dataset items from last run ($0.00) when useLastRun is true', async () => {
      process.env.APIFY_API_TOKEN = 'mock_token_789';

      let calledUrl = '';
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        calledUrl = String(url);
        return {
          ok: true,
          json: async () => [
            {
              trackName: 'Belmont',
              trackCode: 'BEL',
              raceNumber: 2,
              raceDate: '2026-09-10',
              runners: [
                { programNumber: '1', horseName: 'Arcangelo', morningLineOdds: '3/1' },
                { programNumber: '2', horseName: 'National Treasure', morningLineOdds: '4/1' }
              ]
            }
          ]
        } as Response;
      });

      const res = await fetchEquibaseScraperData({ useLastRun: true });
      expect(res.success).toBe(true);
      expect(res.source).toBe('lastRunDataset');
      expect(calledUrl).toContain('/runs/last/dataset/items');
      expect(res.cards.length).toBe(1);
    });

    it('sends required survey and date parameters in POST body payload to Apify API when forceRun is true', async () => {
      process.env.APIFY_API_TOKEN = 'mock_token_789';

      let capturedBody: any = null;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opts: any) => {
        if (opts?.body) {
          capturedBody = JSON.parse(opts.body);
        }
        return {
          ok: true,
          json: async () => []
        } as Response;
      });

      await fetchEquibaseScraperData({ date: '2026-09-10', tracks: ['SAR', 'DMR'], forceRun: true });
      expect(capturedBody).toBeDefined();
      expect(capturedBody.date).toBe('2026-09-10');
      expect(capturedBody.raceDate).toBe('09/10/2026');
      expect(capturedBody.tracks).toEqual(['SAR', 'DMR']);
      expect(capturedBody.trackCodes).toEqual(['SAR', 'DMR']);
      expect(capturedBody.dataMode).toBe('both');
      expect(capturedBody.sp_intended_usage).toBe('Automated horse racing odds and race cards ingestion for ChainLink sports platform');
      expect(capturedBody.sp_improvement_suggestions).toBe('None');
      expect(capturedBody.sp_contact).toBe('admin@chainlink.club');

      // Test custom parameters override
      await fetchEquibaseScraperData({
        date: '2026-09-10',
        spIntendedUsage: 'SERP',
        spImprovementSuggestions: 'Add more tracks',
        spContact: 'test@example.com',
        forceRun: true
      });
      expect(capturedBody.sp_intended_usage).toBe('SERP');
      expect(capturedBody.sp_improvement_suggestions).toBe('Add more tracks');
      expect(capturedBody.sp_contact).toBe('test@example.com');
    });

    it('executes runDailyHorseRacingScheduleSync when token is configured', async () => {
      process.env.APIFY_API_TOKEN = 'mock_token_789';

      const mockResponseData = [
        {
          trackName: 'Churchill Downs',
          trackCode: 'CD',
          raceNumber: 8,
          date: '2026-09-10',
          runners: [
            { programNumber: '1', horseName: 'Mystik Dan', morningLineOdds: '2/1' },
            { programNumber: '2', horseName: 'Forever Young', morningLineOdds: '5/2' }
          ]
        }
      ];

      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        return {
          ok: true,
          json: async () => mockResponseData
        } as Response;
      });

      const storedDocs = new Map<string, any>();
      const mockDb = {
        collection: (colName: string) => ({
          doc: (docId: string) => ({
            get: async () => ({ exists: storedDocs.has(docId), data: () => storedDocs.get(docId) }),
            set: async (data: any, opts?: any) => {
              storedDocs.set(docId, opts?.merge && storedDocs.has(docId) ? { ...storedDocs.get(docId), ...data } : data);
            }
          }),
          where: () => ({
            where: () => ({
              get: async () => ({ docs: [] })
            })
          })
        })
      };

      const syncResult = await runDailyHorseRacingScheduleSync(mockDb, { date: '2026-09-10' });
      expect(syncResult.success).toBe(true);
      expect(syncResult.syncedCount).toBeGreaterThan(0);
      expect(storedDocs.size).toBeGreaterThan(0);
    });

    it('ensures syncEquibaseRacesToMatchups never passes undefined values to Firestore set', async () => {
      const raceCards = parseEquibaseItems([
        {
          trackName: 'Del Mar',
          trackCode: 'DMR',
          raceNumber: 1,
          date: '2026-09-10',
          postTime: '2:00 PM',
          // purse, distance, surface omitted -> will be undefined/null
          runners: [
            { programNumber: '1', horseName: 'Horse One', morningLineOdds: '2/1' /* jockey & trainer omitted */ },
            { programNumber: '2', horseName: 'Horse Two', morningLineOdds: '3/1' }
          ]
        }
      ]);

      const storedPayloads: any[] = [];
      const mockDb = {
        collection: (colName: string) => ({
          doc: (docId: string) => ({
            get: async () => ({ exists: false }),
            set: async (data: any) => {
              storedPayloads.push(data);
            }
          })
        })
      };

      const syncRes = await syncEquibaseRacesToMatchups(mockDb, raceCards);
      expect(syncRes.syncedCount).toBeGreaterThan(0);
      expect(storedPayloads.length).toBeGreaterThan(0);

      // Helper function to check for undefined in an object
      const containsUndefined = (obj: any): boolean => {
        if (obj === undefined) return true;
        if (obj === null || typeof obj !== 'object') return false;
        for (const k of Object.keys(obj)) {
          if (containsUndefined(obj[k])) return true;
        }
        return false;
      };

      for (const payload of storedPayloads) {
        expect(containsUndefined(payload)).toBe(false);
      }
    });

    it('correctly parses entries_detail and date in MM/DD/YYYY from jungle_synthesizer scraper', () => {
      const equibaseActorItem = {
        race_id: 'AQU_20261128_R1',
        race_date: '11/28/2026',
        track_code: 'AQU',
        track_name: 'Aqueduct',
        race_number: 1,
        post_time: '12:15 PM',
        distance: '6 Furlongs',
        surface: 'Dirt',
        purse_usd: 75000,
        entries_detail: [
          {
            program_number: '1',
            post_position: 1,
            horse: 'Speed Demon',
            jockey: 'Irad Ortiz Jr.',
            trainer: 'Todd Pletcher',
            morning_line: '2/1',
            is_scratched: false
          },
          {
            program_number: '2',
            post_position: 2,
            horse: 'Golden Gate',
            jockey: 'Jose Ortiz',
            trainer: 'Chad Brown',
            morning_line: '3/1',
            is_scratched: false
          }
        ]
      };

      const cards = parseEquibaseItems([equibaseActorItem]);
      expect(cards.length).toBe(1);
      const card = cards[0];
      expect(card.raceDate).toBe('2026-11-28');
      expect(card.trackCode).toBe('AQU');
      expect(card.raceNumber).toBe(1);
      expect(card.purse).toBe(75000);
      expect(card.runners.length).toBe(2);
      expect(card.runners[0].horseName).toBe('Speed Demon');
      expect(card.runners[0].programNumber).toBe('1');
      expect(card.runners[0].morningLineOdds).toBe('2/1');
      expect(card.runners[0].mlOddsNumber).toBe(2);
      expect(card.runners[1].horseName).toBe('Golden Gate');
      expect(card.runners[1].morningLineOdds).toBe('3/1');
      expect(card.runners[1].mlOddsNumber).toBe(3);
    });

    it('correctly parses string pipe-delimited entries fallback from equibase scraper', () => {
      const equibaseActorItem = {
        race_id: 'CD_20261128_R3',
        race_date: '2026-11-28',
        track_code: 'CD',
        track_name: 'Churchill Downs',
        race_number: 3,
        entries: '1, Fast Track, J. Velazquez, B. Baffert, 122, 5/2\n2, Blue Sky, T. Gaffalione, S. Asmussen, 122, 4/1'
      };

      const cards = parseEquibaseItems([equibaseActorItem]);
      expect(cards.length).toBe(1);
      const card = cards[0];
      expect(card.runners.length).toBe(2);
      expect(card.runners[0].horseName).toBe('Fast Track');
      expect(card.runners[0].programNumber).toBe('1');
      expect(card.runners[0].morningLineOdds).toBe('5/2');
      expect(card.runners[0].mlOddsNumber).toBe(2.5);
      expect(card.runners[1].horseName).toBe('Blue Sky');
      expect(card.runners[1].programNumber).toBe('2');
      expect(card.runners[1].morningLineOdds).toBe('4/1');
      expect(card.runners[1].mlOddsNumber).toBe(4);
    });
  });
});
