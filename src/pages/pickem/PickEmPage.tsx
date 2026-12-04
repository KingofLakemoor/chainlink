import { CharityBanner } from '../../components/pickem/CharityBanner';
import { CharityProgressTracker } from '../../components/pickem/CharityProgressTracker';
import { CampaignPrizeTeaser } from '../../components/pickem/CampaignPrizeTeaser';
import { ParticipantBallotModal } from '../../components/pickem/ParticipantBallotModal';
import { ConfidenceBoard } from '../../components/pickem/ConfidenceBoard';
import { FirebaseImage } from '../../components/ui/FirebaseImage';
import { getTeamShortName, isTeamMatch } from '../../lib/teamUtils';
import { isMatchupLocked, getMatchupStartTime, getPropScoringCategory, getPropPlayerOrSubject, getPropTargetLine } from '../../utils/matchupUtils';
import { isBeforeThursdaySpreadLock } from '../../utils/footballWeek';
import React, { useState, useEffect, useRef } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { collection, getDocs, limit, doc, query, where, setDoc, getDoc, deleteDoc, documentId, updateDoc } from 'firebase/firestore';
import { db, auth } from '../../lib/firebase';
import { useAuth } from '../../lib/auth-context';
import { Button } from '../../components/ui/button';
import { Layers, CheckCircle, Trophy, Lock, XCircle, Star, HelpCircle, AlertTriangle, ChevronRight, ExternalLink, RefreshCw, Sparkles, ChevronUp, ChevronDown, Eye, ListOrdered, LayoutGrid } from 'lucide-react';
import { MATCHUP_FINAL_STATUSES } from '../../services/espnScraper';

export const getCampaignIds = (campaign: any, allCampaigns: any[] = []): string[] => {
  if (!campaign) return [];
  const ids = new Set<string>();
  if (campaign.id) ids.add(campaign.id);
  if (campaign.name) ids.add(campaign.name);
  if (campaign.joinCode) ids.add(campaign.joinCode.trim());

  const isYesDay = campaign.isCharity ||
    campaign.name === 'YES Day Walk for Autism 2026' ||
    campaign.id === 'charity' ||
    campaign.id === 'yes_day_2026' ||
    (typeof campaign.name === 'string' && campaign.name.toLowerCase().includes('yes day'));

  if (isYesDay) {
    ids.add('yes_day_2026');
    ids.add('charity');
    ids.add('YES Day Walk for Autism 2026');
  }

  if (allCampaigns && allCampaigns.length > 0) {
    allCampaigns.forEach((c: any) => {
      const isCharityMatch = isYesDay && (
        c.isCharity ||
        c.name === 'YES Day Walk for Autism 2026' ||
        c.id === 'charity' ||
        c.id === 'yes_day_2026' ||
        (typeof c.name === 'string' && c.name.toLowerCase().includes('yes day'))
      );
      const isDirectMatch = (
        (campaign.id && c.id === campaign.id) ||
        (campaign.name && c.name === campaign.name) ||
        (campaign.joinCode && c.joinCode && c.joinCode.trim().toLowerCase() === campaign.joinCode.trim().toLowerCase())
      );
      if (isCharityMatch || isDirectMatch) {
        if (c.id) ids.add(c.id);
        if (c.name) ids.add(c.name);
        if (c.joinCode) ids.add(c.joinCode.trim());
      }
    });
  }
  return Array.from(ids);
};

export const isTiebreakerEnabledForCampaign = (campaign: any): boolean => {
  if (!campaign) return false;
  // Tiebreakers are disabled for YES Day campaign and for the current season
  return false;
};

export const getWeekTiebreakerMatchup = (campaign: any, weekMatchups: any[]): any | null => {
  if (!weekMatchups || weekMatchups.length === 0) return null;
  if (!isTiebreakerEnabledForCampaign(campaign)) return null;
  const explicit = weekMatchups.find((m: any) => m.isTiebreaker === true || m.isTiebreaker === 'true');
  if (explicit) return explicit;
  const sorted = [...weekMatchups].sort((a: any, b: any) => {
    const timeA = getMatchupStartTime(a.startTime);
    const timeB = getMatchupStartTime(b.startTime);
    return timeA - timeB;
  });
  return sorted[sorted.length - 1] || null;
};

export const getPointsStyle = (isYesDay: boolean, color: string): React.CSSProperties => {
  if (isYesDay) {
    return {
      color: '#ffffff',
    };
  }

  return {
    color,
    textShadow: '0 1px 2px rgba(0, 0, 0, 0.9), 0 0 1px rgba(0, 0, 0, 1)',
  };
};

export default function PickEmPage() {
  const getPickStyle = (pick: any, isLocked: boolean) => {
    if (!pick) return null;

    if (pick.status === 'WIN') {
      return { borderColor: '#22c55e', backgroundColor: '#22c55e1A', color: '#22c55e', icon: 'CheckCircle' };
    }
    if (pick.status === 'LOSS') {
      return { borderColor: '#ef4444', backgroundColor: '#ef44441A', color: '#ef4444', icon: 'XCircle' };
    }

    if (isLocked) {
      return { borderColor: '#71717a', backgroundColor: '#71717a1A', color: '#71717a', icon: 'Lock' };
    }

    return { borderColor: '#ffffff', backgroundColor: '#ffffff1A', color: '#ffffff', icon: 'CheckCircle' };
  };


  const { campaignId } = useParams<{ campaignId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [selectedCampaign, setSelectedCampaign] = useState<any>(null);
  const [selectedWeek, setSelectedWeek] = useState<number>(1);
  const [matchups, setMatchups] = useState<any[]>([]);
  const [userPicks, setUserPicks] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [matchupsLoading, setMatchupsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'matchups' | 'leaderboard'>(
    searchParams.get('tab') === 'leaderboard' ? 'leaderboard' : 'matchups'
  );

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'leaderboard' || tabParam === 'matchups') {
      setActiveTab(tabParam);
    }
  }, [searchParams]);
  const [leaderboardView, setLeaderboardView] = useState<'season' | 'week'>('season');
  const [leaderboardData, setLeaderboardData] = useState<any[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardRefreshing, setLeaderboardRefreshing] = useState(false);
  const [leaderboardRefreshCount, setLeaderboardRefreshCount] = useState(0);
  const [allCampaignMatchups, setAllCampaignMatchups] = useState<any[]>([]);
  const [isParticipant, setIsParticipant] = useState(false);
  const [joining, setJoining] = useState(false);
  const autoJoinAttempted = useRef<Record<string, boolean>>({});
  const [isEliminated, setIsEliminated] = useState(false);
  const [usedTeams, setUsedTeams] = useState<Set<string>>(new Set());
  const [charityProgress, setCharityProgress] = useState<{ pot: number } | null>(null);
  const [selectedBallotParticipant, setSelectedBallotParticipant] = useState<any | null>(null);
  const [confidenceLayoutView, setConfidenceLayoutView] = useState<'cards' | 'board' | 'split'>('cards');
  const [confidenceSaving, setConfidenceSaving] = useState(false);
  const [draggedCardMatchupId, setDraggedCardMatchupId] = useState<string | null>(null);
  const [dragOverCardMatchupId, setDragOverCardMatchupId] = useState<string | null>(null);

  useEffect(() => {
    const fetchCharityProgress = async () => {
      try {
        const res = await fetch('/api/charity/progress');
        const contentType = res.headers.get('content-type');
        if (res.ok && contentType && contentType.includes('application/json')) {
          const data = await res.json();
          setCharityProgress(data);
        }
      } catch (err) {
        console.error("Failed to fetch charity progress for leaderboard banner", err);
      }
    };
    fetchCharityProgress();
  }, []);

  useEffect(() => {
    const fetchCampaigns = async () => {
      try {
        const snap = await getDocs(collection(db, 'pickemCampaigns'));
        let allCamps = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));

        let joinedIds = new Set<string>();
        if (user) {
          const partQuery = query(collection(db, 'pickemParticipants'), where('participantId', '==', user.uid));
          const picksQuery = query(collection(db, 'pickemPicks'), where('participantId', '==', user.uid));
          const partUserQuery = query(collection(db, 'pickemParticipants'), where('userId', '==', user.uid));
          const picksUserQuery = query(collection(db, 'pickemPicks'), where('userId', '==', user.uid));

          const [partSnap, picksSnap, partUserSnap, picksUserSnap] = await Promise.all([
            getDocs(partQuery).catch(() => ({ docs: [] })),
            getDocs(picksQuery).catch(() => ({ docs: [] })),
            getDocs(partUserQuery).catch(() => ({ docs: [] })),
            getDocs(picksUserQuery).catch(() => ({ docs: [] }))
          ]);

          [...(partSnap as any).docs, ...(partUserSnap as any).docs].forEach((d: any) => {
            const cid = d.data().campaignId;
            if (cid) joinedIds.add(cid);
          });
          [...(picksSnap as any).docs, ...(picksUserSnap as any).docs].forEach((d: any) => {
            const cid = d.data().campaignId;
            if (cid) joinedIds.add(cid);
          });
        }

        let camps = allCamps.filter((c: any) => {
          const isCharityCamp = c.isCharity || c.name === 'YES Day Walk for Autism 2026' || c.id === 'charity' || c.id === 'yes_day_2026';
          if (isCharityCamp) return true; // YES Day / Charity campaign is wide open to all users

          const campAliasIds = getCampaignIds(c, allCamps);
          if (campAliasIds.some(id => joinedIds.has(id))) return true; // Always keep if user joined or submitted picks
          if (campaignId && campAliasIds.includes(campaignId)) return true; // Always keep if specifically requested in URL
          const isArch = c.isArchived === true || c.isArchived === 'true' || c.archived === true || c.archived === 'true';
          if (isArch) return false;
          return true; // Show all non-archived campaigns
        });
        
        camps.sort((a, b) => {
          const aEnd = a.endDate || 0;
          const bEnd = b.endDate || 0;
          return bEnd - aEnd;
        });

        // Mock for local dev
        if (import.meta.env.DEV && (!db?.app?.options?.apiKey || db?.app?.options?.apiKey === 'MY_FIREBASE_API_KEY')) {
          if (campaignId === 'charity') {
             camps.push({
               id: 'charity',
               name: 'Charity Pick Em 2026',
               currentWeek: 1,
               pickLimit: 5,
               theme: {
                 title: "Charity Pick Em",
                 subtitle: "Make your picks to support a great cause!",
                 primaryColor: "#a855f7", // Bright Purple Accent
                 logoUrl: "https://api.dicebear.com/7.x/shapes/svg?seed=charity-pickem"
               }
             });
          }
        }

        setCampaigns(camps);

        let initialCampaign = camps.length > 0 ? camps[0] : null;
        if (campaignId) {
          const found = camps.find(c => c.id === campaignId || getCampaignIds(c, allCamps).includes(campaignId));
          if (found) {
            initialCampaign = found;
          } else {
            navigate('/', { replace: true });
            return;
          }
        }

        if (initialCampaign) {
          setSelectedCampaign(initialCampaign);
          const defaultWeek = (initialCampaign.currentWeek !== undefined && initialCampaign.currentWeek !== null)
            ? initialCampaign.currentWeek
            : (initialCampaign.hasWeekZero ? 0 : 1);
          setSelectedWeek(defaultWeek);
        }
      } catch (err) {
        console.error(err);
        if (campaignId) {
          navigate('/', { replace: true });
        }
      } finally {
        setLoading(false);
      }
    };
    fetchCampaigns();
  }, [user, campaignId]);

  useEffect(() => {
    const checkParticipantStatus = async () => {
      if (!user || !selectedCampaign) {
        setIsParticipant(false);
        return;
      }

      try {
        const campaignIds = getCampaignIds(selectedCampaign, campaigns);
        let userIsParticipant = false;

        for (const cid of campaignIds) {
          const pairId = `${cid}_${user.uid}`;
          const docRef = await getDoc(doc(db, 'pickemParticipants', pairId));
          if (docRef.exists()) {
            userIsParticipant = true;
            break;
          }

          const partQuery = query(
            collection(db, 'pickemParticipants'),
            where('campaignId', '==', cid),
            where('participantId', '==', user.uid)
          );
          const partSnap = await getDocs(partQuery).catch(() => ({ empty: true }));
          if (!partSnap.empty) {
            userIsParticipant = true;
            break;
          }

          const partUserQuery = query(
            collection(db, 'pickemParticipants'),
            where('campaignId', '==', cid),
            where('userId', '==', user.uid)
          );
          const partUserSnap = await getDocs(partUserQuery).catch(() => ({ empty: true }));
          if (!partUserSnap.empty) {
            userIsParticipant = true;
            break;
          }
        }

        if (!userIsParticipant) {
          // Check if user has picks submitted for this campaign or its aliases
          const pCheckQuery = query(
            collection(db, 'pickemPicks'),
            where('participantId', '==', user.uid)
          );
          const pCheckSnap = await getDocs(pCheckQuery).catch(() => ({ docs: [] }));
          userIsParticipant = pCheckSnap.docs.some(d => campaignIds.includes(d.data().campaignId));

          if (!userIsParticipant) {
            const pUserCheckQuery = query(
              collection(db, 'pickemPicks'),
              where('userId', '==', user.uid)
            );
            const pUserCheckSnap = await getDocs(pUserCheckQuery).catch(() => ({ docs: [] }));
            userIsParticipant = pUserCheckSnap.docs.some(d => campaignIds.includes(d.data().campaignId));
          }

          if (userIsParticipant) {
            // Auto-heal missing participant record for this campaign
            user.getIdToken().then(token => {
              fetch('/api/pickem/join', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ campaignId: selectedCampaign.id })
              }).catch(err => console.error("Auto-heal join error in PickEmPage:", err));
            }).catch(console.error);
          }
        }

        setIsParticipant(userIsParticipant);
      } catch (err) {
        console.error("Error checking participant status:", err);
      }
    };

    checkParticipantStatus();
  }, [user, selectedCampaign]);

  
  const handleJoinCampaign = async () => {
    if (!user || !selectedCampaign) return;
    setJoining(true);
    try {
      const storedCode = localStorage.getItem('chainlink_join_code') || '';
      const urlCode = searchParams.get('joinCode') || searchParams.get('code') || storedCode || selectedCampaign.joinCode || '';
      const token = await user.getIdToken();
      const res = await fetch('/api/pickem/join', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ campaignId: selectedCampaign.id, ...(urlCode ? { joinCode: urlCode.trim() } : {}) })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to join campaign');
      }
      localStorage.removeItem('chainlink_join_code');
      setIsParticipant(true);
    } catch (e: any) {
      console.error(e);
      alert(e.message || 'Failed to join campaign.');
    } finally {
      setJoining(false);
    }
  };

  useEffect(() => {
    if (user && selectedCampaign && !isParticipant && !joining && !loading) {
      const campId = selectedCampaign.id;
      if (autoJoinAttempted.current[campId]) return;

      const storedCode = localStorage.getItem('chainlink_join_code') || '';
      const urlCode = (searchParams.get('joinCode') || searchParams.get('code') || storedCode || '').trim();

      // Auto-join if user came in with a join code, or if campaign is public & open, or if charity / YES Day
      const isCharityCamp = selectedCampaign.isCharity || selectedCampaign.name === 'YES Day Walk for Autism 2026' || selectedCampaign.id === 'charity' || selectedCampaign.id === 'yes_day_2026';
      const canAutoJoin = !!urlCode || (!selectedCampaign.isPrivate && selectedCampaign.isOpen !== false) || isCharityCamp;
      if (canAutoJoin) {
        autoJoinAttempted.current[campId] = true;
        handleJoinCampaign();
      }
    }
  }, [user, selectedCampaign, isParticipant, loading]);

  const fetchMatchupsAndPicks = async (campaignId: string, week: number) => {
    setMatchupsLoading(true);
    try {
      const campaignIds = selectedCampaign ? getCampaignIds(selectedCampaign, campaigns) : [campaignId];

      const mSnaps = await Promise.all(
        campaignIds.map(cid =>
          getDocs(query(
            collection(db, 'pickemMatchups'),
            where('campaignId', '==', cid)
          )).catch(() => ({ docs: [] }))
        )
      );

      const allMatchupsMap = new Map<string, any>();
      mSnaps.forEach(snap => {
        snap.docs.forEach(d => {
          const data = d.data();
          if (Number(data.week) === Number(week)) {
            allMatchupsMap.set(d.id, { id: d.id, ...data });
          }
        });
      });

      setMatchups(Array.from(allMatchupsMap.values()).sort((a: any, b: any) => getMatchupStartTime(a.startTime) - getMatchupStartTime(b.startTime)));

      if (user) {
        const pSnapsPart = await Promise.all(
          campaignIds.map(cid =>
            getDocs(query(
              collection(db, 'pickemPicks'),
              where('participantId', '==', user.uid),
              where('campaignId', '==', cid)
            )).catch(() => ({ docs: [] }))
          )
        );

        const pSnapsUser = await Promise.all(
          campaignIds.map(cid =>
            getDocs(query(
              collection(db, 'pickemPicks'),
              where('userId', '==', user.uid),
              where('campaignId', '==', cid)
            )).catch(() => ({ docs: [] }))
          )
        );

        const picksMap: Record<string, any> = {};
        [...pSnapsPart, ...pSnapsUser].forEach(snap => {
          snap.docs.forEach(d => {
            const data = d.data();
            if (Number(data.week) === Number(week)) {
              picksMap[data.matchupId] = { id: d.id, ...data };
            }
          });
        });
        setUserPicks(picksMap);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setMatchupsLoading(false);
    }
  };

  useEffect(() => {
    setAllCampaignMatchups([]);
  }, [selectedCampaign?.id]);

  useEffect(() => {
    if (selectedCampaign && selectedWeek !== undefined && selectedWeek !== null) {
      // Fetch matchups even if user is not authenticated (for leaderboard)
      fetchMatchupsAndPicks(selectedCampaign.id, selectedWeek);
    }
  }, [selectedCampaign, selectedWeek, user]);

  useEffect(() => {
    const fetchSurvivorState = async () => {
      if (!user || !selectedCampaign || selectedCampaign.format !== 'SURVIVOR') {
        setUsedTeams(new Set());
        setIsEliminated(false);
        return;
      }

      try {
        const pQuery = query(
          collection(db, 'pickemPicks'),
          where('participantId', '==', user.uid),
          where('campaignId', '==', selectedCampaign.id)
        );
        const pSnap = await getDocs(pQuery);

        const used = new Set<string>();
        let eliminated = false;

        pSnap.docs.forEach(d => {
          const data = d.data();
          if (data.campaignId !== selectedCampaign.id) return;
          if (data.week !== selectedWeek && data.pick?.teamId) {
            used.add(data.pick.teamId);
          }
          if (data.status === 'LOSS') {
            eliminated = true;
          }
        });

        setUsedTeams(used);
        setIsEliminated(eliminated);
      } catch (err) {
        console.error("Failed to fetch survivor state:", err);
      }
    };

    fetchSurvivorState();
  }, [user, selectedCampaign, selectedWeek]);

  useEffect(() => {
    const fetchLeaderboard = async () => {
      if (!selectedCampaign || activeTab !== 'leaderboard') return;

      setLeaderboardLoading(true);
      try {
        const campaignIds = getCampaignIds(selectedCampaign, campaigns);

        // OPTIMIZATION: Check for static pre-aggregated leaderboard document first (1 read instead of hundreds)
        let staticDocFound = false;
        for (const cid of campaignIds) {
          try {
            const staticSnap = await getDoc(doc(db, 'pickemLeaderboards', cid));
            if (staticSnap.exists()) {
              const data = staticSnap.data();

              // Resolve weekly items for the selected week from root weeks map or separate week doc
              let weekItems: any[] = data.weeks?.[selectedWeek] || data.weeks?.[String(selectedWeek)] || [];
              if (!weekItems || weekItems.length === 0) {
                try {
                  const weekSnap = await getDoc(doc(db, 'pickemLeaderboards', `${cid}_w${selectedWeek}`));
                  if (weekSnap.exists()) {
                    weekItems = weekSnap.data().participants || [];
                  }
                } catch (wErr) {
                  // ignore week subdoc lookup error
                }
              }

              const items: any[] = leaderboardView === 'week'
                ? weekItems
                : (data.season || []);

              // Ensure static doc has data and includes user's own picks if logged in
              const userInItems = !user || items.some((p: any) => (p.uid || p.id) === user.uid);
              const hasPicksInWeek = leaderboardView !== 'week' || items.some((p: any) => Array.isArray(p.picks) && p.picks.length > 0);

              if (items && items.length > 0 && userInItems && hasPicksInWeek) {
                // Map week picks for selectedWeek so each participant in season view has their selectedWeek picks
                const weekPicksMap = new Map<string, any[]>();
                weekItems.forEach((wp: any) => {
                  weekPicksMap.set(wp.uid || wp.id, wp.picks || []);
                });

                const formatted = items.map((p: any) => {
                  const pUid = p.uid || p.id;
                  const picksForSelectedWeek = weekPicksMap.get(pUid)
                    || (Array.isArray(p.picks) ? p.picks.filter((pick: any) => Number(pick.week) === Number(selectedWeek)) : [])
                    || p.picks || [];

                  return {
                    ...p,
                    id: pUid,
                    uid: pUid,
                    avatar: p.avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${pUid || 'guest'}`,
                    picks: picksForSelectedWeek
                  };
                });
                setLeaderboardData(formatted);
                staticDocFound = true;
                break;
              }
            }
          } catch (staticErr) {
            console.warn(`[PickEmPage] Could not load static leaderboard for ${cid}, falling back to live calculation:`, staticErr);
          }
        }

        if (staticDocFound) {
          if (allCampaignMatchups.length === 0) {
            const allMSnaps = await Promise.all(
              campaignIds.map(cid =>
                getDocs(query(
                  collection(db, 'pickemMatchups'),
                  where('campaignId', '==', cid)
                )).catch(() => ({ docs: [] }))
              )
            );
            const campaignMatchupsMap = new Map<string, any>();
            allMSnaps.forEach(snap => {
              snap.docs.forEach(d => {
                campaignMatchupsMap.set(d.id, { id: d.id, ...d.data() });
              });
            });
            setAllCampaignMatchups(Array.from(campaignMatchupsMap.values()));
          }
          return;
        }

        // Fallback: dynamic aggregation across campaign ID aliases if no static document exists yet
        const participantStats: Record<string, { wins: number, losses: number, pushes: number, points: number, picks: any[] }> = {};

        // Fetch participants across campaign ID aliases
        const partSnaps = await Promise.all(
          campaignIds.map(cid =>
            getDocs(query(
              collection(db, 'pickemParticipants'),
              where('campaignId', '==', cid),
              limit(3000)
            )).catch(() => ({ docs: [] }))
          )
        );

        partSnaps.forEach(snap => {
          snap.docs.forEach(d => {
            const data = d.data();
            const pId = data.participantId || data.userId;
            if (pId) {
              if (!participantStats[pId]) {
                participantStats[pId] = { wins: 0, losses: 0, pushes: 0, points: 0, picks: [] };
              }
            }
          });
        });

        // Fetch all matchups across campaign ID aliases to resolve week for picks
        const mSnapsAll = await Promise.all(
          campaignIds.map(cid =>
            getDocs(query(
              collection(db, 'pickemMatchups'),
              where('campaignId', '==', cid)
            )).catch(() => ({ docs: [] }))
          )
        );
        const leaderboardMatchupsMap = new Map<string, any>();
        mSnapsAll.forEach(snap => {
          snap.docs.forEach(d => {
            const data = d.data();
            const mObj = { id: d.id, ...data };
            leaderboardMatchupsMap.set(d.id, mObj);
            if (data.gameId) leaderboardMatchupsMap.set(String(data.gameId), mObj);
            if (d.id.includes('_')) {
              const rawId = d.id.split('_').pop();
              if (rawId) leaderboardMatchupsMap.set(rawId, mObj);
            }
          });
        });

        // Fetch picks across campaign ID aliases
        const pSnaps = await Promise.all(
          campaignIds.map(cid => {
            const q = query(
              collection(db, 'pickemPicks'),
              where('campaignId', '==', cid),
              limit(3000)
            );
            return getDocs(q).catch((e) => {
              console.error("Failed fetching picks for leaderboard", e);
              return { docs: [] };
            });
          })
        );

        const processedPickIds = new Set<string>();
        pSnaps.forEach(snap => {
          snap.docs.forEach(d => {
            if (processedPickIds.has(d.id)) return;
            processedPickIds.add(d.id);

            const pick = { id: d.id, ...d.data() } as any;
            const pId = pick.participantId || pick.userId;
            if (!pId) return;

            if (!participantStats[pId]) {
              participantStats[pId] = { wins: 0, losses: 0, pushes: 0, points: 0, picks: [] };
            }

            const m = leaderboardMatchupsMap.get(pick.matchupId);
            const pickWeek = pick.week !== undefined && pick.week !== null
              ? Number(pick.week)
              : (m?.week !== undefined && m?.week !== null ? Number(m.week) : 1);

            pick.week = pickWeek;

            participantStats[pId].picks.push(pick);

            if (leaderboardView === 'week' && Number(pickWeek) !== Number(selectedWeek)) return;

            if (pick.status === 'WIN') {
              participantStats[pId].wins += 1;
              participantStats[pId].points += pick.pointsEarned || 1;
            } else if (pick.status === 'LOSS') {
              participantStats[pId].losses += 1;
            } else if (pick.status === 'PUSH') {
              participantStats[pId].pushes += 1;
            }
          });
        });

        const participantIds = Object.keys(participantStats);
        if (participantIds.length > 0) {
          const usersMap: Record<string, any> = {};

          const token = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;
          const headers: Record<string, string> = {};
          if (token) headers['Authorization'] = `Bearer ${token}`;

          const chunkedUids = [];
          for (let i = 0; i < participantIds.length; i += 50) {
            chunkedUids.push(participantIds.slice(i, i + 50));
          }

          await Promise.all(chunkedUids.map(async (chunk) => {
            try {
              const res = await fetch(`/api/users/public?uids=${chunk.join(',')}`, { headers });
              if (res.ok) {
                const data = await res.json();
                const usersList = data.users || [];
                usersList.forEach((u: any) => {
                  usersMap[u.id] = u;
                });
              } else {
                console.warn("Failed to fetch participant user details chunk for Pick Em leaderboard.");
              }
            } catch (err) {
              console.warn("Error fetching user details chunk for Pick Em leaderboard", err);
            }
          }));

          // Fallback Firestore lookup for any missing user details
          const missingUids = participantIds.filter(uid => !usersMap[uid]);
          if (missingUids.length > 0) {
            await Promise.all(missingUids.map(async (uid) => {
              try {
                const userDoc = await getDoc(doc(db, 'users', uid));
                if (userDoc.exists()) {
                  usersMap[uid] = { id: uid, ...userDoc.data() };
                }
              } catch (e) {
                // Ignore fallback error
              }
            }));
          }

        // Fetch campaign matchups across campaign ID aliases
        const allMSnaps = await Promise.all(
          campaignIds.map(cid => {
            const q = query(
              collection(db, 'pickemMatchups'),
              where('campaignId', '==', cid)
            );
            return getDocs(q).catch((e) => {
              console.error("Failed fetching matchups for leaderboard", e);
              return { docs: [] };
            });
          })
        );

        const campaignMatchupsMap = new Map<string, any>();
        allMSnaps.forEach(snap => {
          snap.docs.forEach(d => {
            campaignMatchupsMap.set(d.id, { id: d.id, ...d.data() });
          });
        });
        const campaignMatchups = Array.from(campaignMatchupsMap.values());
        setAllCampaignMatchups(campaignMatchups);

        const formattedLeaderboard = participantIds.map(uid => {
           let tbValue = Infinity;
           let tbDisplay: any = '-';

           if (leaderboardView === 'week') {
             const weekMatchups = campaignMatchups.filter((m: any) => Number(m.week) === Number(selectedWeek));
             const weekTbMatchup = getWeekTiebreakerMatchup(selectedCampaign, weekMatchups);
             if (weekTbMatchup) {
               const tbPick = participantStats[uid].picks.find((p: any) => p.matchupId === weekTbMatchup.id && p.tiebreakerTotal !== undefined && p.tiebreakerTotal !== null);
               if (weekTbMatchup.status === 'STATUS_FINAL') {
                 const actualTotal = Number(weekTbMatchup.homeScore ?? weekTbMatchup.homeTeam?.score ?? 0) + Number(weekTbMatchup.awayScore ?? weekTbMatchup.awayTeam?.score ?? 0);
                 if (tbPick) {
                   tbValue = Math.abs(tbPick.tiebreakerTotal - actualTotal);
                   tbDisplay = tbValue;
                 } else {
                   tbValue = 100;
                   tbDisplay = 100;
                 }
               } else {
                 if (tbPick) {
                   tbDisplay = tbPick.tiebreakerTotal;
                 }
               }
             }
           } else {
             // Season view: running total of absolute values from completed tiebreaker weeks
             const weeksPresent = Array.from(new Set(campaignMatchups.map((m: any) => Number(m.week))));
             const completedTbMatchups: any[] = [];
             weeksPresent.forEach((w: number) => {
               const wMatchups = campaignMatchups.filter((m: any) => Number(m.week) === Number(w));
               const wTbMatchup = getWeekTiebreakerMatchup(selectedCampaign, wMatchups);
               if (wTbMatchup && wTbMatchup.status === 'STATUS_FINAL') {
                 completedTbMatchups.push(wTbMatchup);
               }
             });

             if (completedTbMatchups.length > 0) {
               let runningTotal = 0;
               completedTbMatchups.forEach((m: any) => {
                 const actualTotal = Number(m.homeScore ?? m.homeTeam?.score ?? 0) + Number(m.awayScore ?? m.awayTeam?.score ?? 0);
                 const tbPick = participantStats[uid].picks.find((p: any) => p.matchupId === m.id && p.tiebreakerTotal !== undefined && p.tiebreakerTotal !== null);
                 if (tbPick) {
                   runningTotal += Math.abs(tbPick.tiebreakerTotal - actualTotal);
                 } else {
                   runningTotal += 100;
                 }
               });
               tbValue = runningTotal;
               tbDisplay = runningTotal;
             }
           }

           const totalDecided = (participantStats[uid].wins || 0) + (participantStats[uid].losses || 0);
           const winPct = totalDecided > 0 ? (((participantStats[uid].wins || 0) / totalDecided) * 100).toFixed(1) + '%' : '0.0%';

           const userPicksList = participantStats[uid].picks || [];
           let remainingPoints = 0;
           userPicksList.forEach((pk: any) => {
             if (leaderboardView === 'week' && Number(pk.week) !== Number(selectedWeek)) return;
             if (!pk.status || pk.status === 'PENDING') {
               remainingPoints += (pk.confidence !== undefined && pk.confidence !== null ? Number(pk.confidence) : 1);
             }
           });
           const currentPts = Number(participantStats[uid].points || 0);
           const possibleTotalPoints = currentPts + remainingPoints;

           return {
               id: uid,
               uid,
               name: usersMap[uid]?.username || usersMap[uid]?.name || usersMap[uid]?.displayName || 'Unknown User',
               avatar: usersMap[uid]?.image || usersMap[uid]?.avatarUrl || usersMap[uid]?.photoURL || `https://api.dicebear.com/7.x/avataaars/svg?seed=${uid}`,
               tbValue,
               tbDisplay,
               winPct,
               remainingPoints,
               possibleTotalPoints,
               ...participantStats[uid]
           };
        }).sort((a, b) => {
            if (b.points !== a.points) return b.points - a.points; // Sort by points
            if (b.wins !== a.wins) return b.wins - a.wins; // Sort by wins
            if (a.losses !== b.losses) return a.losses - b.losses; // Fewer losses
            if (a.tbValue !== b.tbValue) {
                return a.tbValue - b.tbValue; // Lower distance/total wins
            }
            return 0;
        });

          setLeaderboardData(formattedLeaderboard);
        } else {
          setLeaderboardData([]);
        }

      } catch (err) {
        console.error("Failed to fetch leaderboard", err);
      } finally {
        setLeaderboardLoading(false);
      }
    };

    fetchLeaderboard();
  }, [selectedCampaign, activeTab, leaderboardView, selectedWeek, matchups, campaigns, leaderboardRefreshCount]);

  const triggerLeaderboardRebuild = async (campaignIdToSync?: string) => {
    try {
      const cid = campaignIdToSync || selectedCampaign?.id || 'yes_day_2026';
      const token = user ? await user.getIdToken().catch(() => null) : null;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      fetch('/api/pickem/rebuild-leaderboard', {
        method: 'POST',
        headers,
        body: JSON.stringify({ campaignId: cid })
      }).then(() => {
        setLeaderboardRefreshCount(c => c + 1);
      }).catch(e => console.warn("Background leaderboard rebuild notice:", e));
    } catch (e) {
      console.warn("Trigger leaderboard rebuild error:", e);
    }
  };

  const handleManualRefreshLeaderboard = async () => {
    if (leaderboardRefreshing || !selectedCampaign) return;
    setLeaderboardRefreshing(true);
    try {
      const campaignIds = getCampaignIds(selectedCampaign, campaigns);
      const cid = campaignIds[0] || selectedCampaign.id || 'yes_day_2026';
      const token = user ? await user.getIdToken().catch(() => null) : null;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      await fetch('/api/pickem/rebuild-leaderboard', {
        method: 'POST',
        headers,
        body: JSON.stringify({ campaignId: cid })
      }).catch(e => {
        console.warn("Manual leaderboard server sync request notice:", e);
      });
    } catch (e) {
      console.warn("Manual refresh sync error:", e);
    } finally {
      setLeaderboardRefreshCount(c => c + 1);
      setTimeout(() => setLeaderboardRefreshing(false), 500);
    }
  };

  
  const userPicksRef = useRef<Record<string, any>>({});
  userPicksRef.current = userPicks;

  const tiebreakerTimeoutRef = useRef<Record<string, NodeJS.Timeout>>({});

  const handleTiebreakerChange = (matchup: any, rawVal: string) => {
    if (!user || !selectedCampaign) return;

    const isLocked = isMatchupLocked(matchup);
    if (isLocked) {
      alert("This matchup is locked. Tiebreaker score cannot be changed.");
      return;
    }

    const trimmed = rawVal.trim();
    const total = trimmed === '' ? null : parseInt(trimmed, 10);
    if (total !== null && (isNaN(total) || total < 0)) return;

    const existingPick = userPicksRef.current[matchup.id];

    if (total === null && !existingPick?.pick?.teamId) {
      if (tiebreakerTimeoutRef.current[matchup.id]) {
        clearTimeout(tiebreakerTimeoutRef.current[matchup.id]);
      }
      handleClearPick(matchup);
      return;
    }

    const pickId = existingPick?.id || `${selectedCampaign.id}_${selectedWeek}_${matchup.id}_${user.uid}`;

    const updatedPick = {
      ...existingPick,
      id: pickId,
      campaignId: selectedCampaign.id,
      participantId: user.uid,
      matchupId: matchup.id,
      week: selectedWeek,
      tiebreakerTotal: total,
      status: existingPick?.status || 'PENDING',
      createdAt: existingPick?.createdAt || Date.now(),
      updatedAt: Date.now()
    };

    if (existingPick?.pick) {
      updatedPick.pick = existingPick.pick;
    }

    setUserPicks(prev => ({
      ...prev,
      [matchup.id]: updatedPick
    }));

    if (tiebreakerTimeoutRef.current[matchup.id]) {
      clearTimeout(tiebreakerTimeoutRef.current[matchup.id]);
    }

    tiebreakerTimeoutRef.current[matchup.id] = setTimeout(async () => {
      try {
        const currentRefPick = userPicksRef.current[matchup.id];
        const pickRef = doc(db, 'pickemPicks', pickId);

        const payload: any = {
          campaignId: selectedCampaign.id,
          participantId: user.uid,
          userId: user.uid,
          matchupId: matchup.id,
          week: selectedWeek,
          tiebreakerTotal: total,
          status: currentRefPick?.status || 'PENDING',
          createdAt: currentRefPick?.createdAt || Date.now(),
          updatedAt: Date.now()
        };

        if (currentRefPick?.pick) {
          payload.pick = currentRefPick.pick;
        }

        await setDoc(pickRef, payload, { merge: true });
      } catch (e: any) {
        console.warn("Direct Firestore update tiebreaker failed, falling back to API:", e?.message || e);
        try {
          const token = await user.getIdToken();
          const res = await fetch('/api/pickem/submit-pick', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({
              campaignId: selectedCampaign.id,
              matchupId: matchup.id,
              week: selectedWeek,
              tiebreakerTotal: total
            })
          });
          const data = await res.json();
          if (!res.ok || !data.success) {
            throw new Error(data.error || 'Failed to update tiebreaker via server.');
          }
        } catch (apiErr: any) {
          console.error("Failed to update tiebreaker", apiErr);
          alert("Failed to save tiebreaker score: " + (apiErr.message || String(apiErr)));
        }
      }
      triggerLeaderboardRebuild();
    }, 400);
  };

  const handleClearPick = async (matchup: any) => {
    if (!user || !selectedCampaign) return;
    if (isEliminated && selectedCampaign.format === 'SURVIVOR') return;
    if (isMatchupLocked(matchup)) return;

    if (tiebreakerTimeoutRef.current[matchup.id]) {
      clearTimeout(tiebreakerTimeoutRef.current[matchup.id]);
    }

    try {
      const pickId = userPicks[matchup.id]?.id || `${selectedCampaign.id}_${selectedWeek}_${matchup.id}_${user.uid}`;
      const pickRef = doc(db, 'pickemPicks', pickId);
      await deleteDoc(pickRef);
      setUserPicks(prev => {
        const next = { ...prev };
        delete next[matchup.id];
        return next;
      });
      triggerLeaderboardRebuild();
    } catch (err: any) {
      console.warn('Direct Firestore delete failed, falling back to API:', err?.message || err);
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/pickem/clear-pick', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            campaignId: selectedCampaign.id,
            matchupId: matchup.id,
            week: selectedWeek
          })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to clear pick via server.');
        }
        setUserPicks(prev => {
          const next = { ...prev };
          delete next[matchup.id];
          return next;
        });
        triggerLeaderboardRebuild();
      } catch (apiErr: any) {
        console.error('Clear pick API error:', apiErr);
        alert('Failed to clear pick: ' + (apiErr.message || String(apiErr)));
      }
    }
  };

  const handlePick = async (matchup: any, teamId: string) => {
    if (!user || !selectedCampaign) return;
    if (isMatchupLocked(matchup)) return;

    try {
      const pickId = `${selectedCampaign.id}_${selectedWeek}_${matchup.id}_${user.uid}`;
      const pickRef = doc(db, 'pickemPicks', pickId);

      const existingPick = userPicks[matchup.id];

      if (tiebreakerTimeoutRef.current[matchup.id]) {
        clearTimeout(tiebreakerTimeoutRef.current[matchup.id]);
      }

      if (existingPick?.pick?.teamId === teamId) {
        // Unselect if clicking the same team
        await handleClearPick(matchup);
        return;
      }

      // Check pick limit before adding a new pick (skip if replacing existing pick in same matchup)
      const isNewTeamPick = !existingPick?.pick?.teamId;
      if (isNewTeamPick && selectedCampaign.pickLimit > 0 && selectedCampaign.name !== 'YES Day Walk for Autism 2026') {
        const currentPicksCount = Object.values(userPicks).filter((p: any) => p.pick?.teamId).length;
        if (currentPicksCount >= selectedCampaign.pickLimit) {
          alert(`You have reached the maximum of ${selectedCampaign.pickLimit} picks for this week.`);
          return;
        }
      }

      const newPick: any = {
        campaignId: selectedCampaign.id,
        participantId: user.uid,
        userId: user.uid,
        matchupId: matchup.id,
        week: selectedWeek,
        pick: { teamId },
        status: 'PENDING',
        pointsEarned: existingPick?.pointsEarned || 0,
        submittedAt: Date.now(),
        createdAt: existingPick?.createdAt || Date.now(),
        updatedAt: Date.now()
      };

      if (existingPick?.tiebreakerTotal !== undefined) {
        newPick.tiebreakerTotal = existingPick.tiebreakerTotal;
      }
      if (existingPick?.confidence !== undefined && existingPick.confidence > 0) {
        newPick.confidence = existingPick.confidence;
        newPick.pointsEarned = existingPick.confidence;
      } else if (selectedCampaign?.format === 'CONFIDENCE') {
        // Auto-assign next open confidence point slot from max down to 1
        const maxPts = selectedCampaign.pickLimit > 0 ? selectedCampaign.pickLimit : matchups.length;
        const usedConfidences = new Set(
          Object.entries(userPicks)
            .filter(([mId, p]: any) => mId !== matchup.id && p.confidence !== undefined && p.confidence > 0)
            .map(([, p]: any) => p.confidence)
        );
        let assignedConfidence = 1;
        for (let pt = maxPts; pt >= 1; pt--) {
          if (!usedConfidences.has(pt)) {
            assignedConfidence = pt;
            break;
          }
        }
        newPick.confidence = assignedConfidence;
        newPick.pointsEarned = assignedConfidence;
      }

      try {
        await setDoc(pickRef, newPick, { merge: true });
        setUserPicks(prev => ({ ...prev, [matchup.id]: { id: pickId, ...newPick } }));
        triggerLeaderboardRebuild();
      } catch (clientErr: any) {
        console.warn('Direct Firestore save pick failed, falling back to API:', clientErr?.message || clientErr);
        const token = await user.getIdToken();
        const res = await fetch('/api/pickem/submit-pick', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            campaignId: selectedCampaign.id,
            matchupId: matchup.id,
            week: selectedWeek,
            pick: { teamId }
          })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to save pick via server.');
        }
        setUserPicks(prev => ({ ...prev, [matchup.id]: { id: pickId, ...newPick, ...data.pick } }));
        triggerLeaderboardRebuild();
      }
    } catch (err: any) {
      console.error('Failed to save pick', err);
      alert('Failed to save pick: ' + (err.message || String(err)));
    }
  };

  const handleReorderConfidence = async (newOrderedItems: { matchup: any; pick: any; confidence: number }[]) => {
    if (!user || !selectedCampaign) return;

    // Filter out items whose matchups are locked
    const validAssignments: { matchupId: string; confidence: number }[] = [];
    const nextUserPicks = { ...userPicks };

    newOrderedItems.forEach(item => {
      if (isMatchupLocked(item.matchup)) return;
      validAssignments.push({ matchupId: item.matchup.id, confidence: item.confidence });
      if (nextUserPicks[item.matchup.id]) {
        nextUserPicks[item.matchup.id] = {
          ...nextUserPicks[item.matchup.id],
          confidence: item.confidence,
          pointsEarned: item.confidence
        };
      }
    });

    setUserPicks(nextUserPicks);
    setConfidenceSaving(true);

    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/pickem/reorder-confidence', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          campaignId: selectedCampaign.id,
          week: selectedWeek,
          assignments: validAssignments
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to persist reordered confidence points.');
      }
      triggerLeaderboardRebuild();
    } catch (err: any) {
      console.error('Failed to reorder confidence points:', err);
      alert('Failed to save confidence order: ' + (err.message || String(err)));
    } finally {
      setConfidenceSaving(false);
    }
  };

  const handleSwapMatchupConfidence = (sourceMatchupId: string, targetMatchupId: string) => {
    if (sourceMatchupId === targetMatchupId) return;
    const sourcePick = userPicks[sourceMatchupId];
    const targetPick = userPicks[targetMatchupId];
    const sourceMatchup = matchups.find(m => m.id === sourceMatchupId);
    const targetMatchup = matchups.find(m => m.id === targetMatchupId);

    if (!sourcePick?.pick?.teamId || !targetPick?.pick?.teamId) return;
    if (isMatchupLocked(sourceMatchup) || isMatchupLocked(targetMatchup)) {
      alert("Cannot swap confidence: One or both of these games is locked.");
      return;
    }

    const sourceConf = sourcePick.confidence || 1;
    const targetConf = targetPick.confidence || 1;

    // Swap values
    const assignments = [
      { matchup: sourceMatchup, pick: sourcePick, confidence: targetConf },
      { matchup: targetMatchup, pick: targetPick, confidence: sourceConf }
    ];
    handleReorderConfidence(assignments);
  };

  if (loading) return <div className="p-8 text-center text-zinc-500">Loading Pick'em...</div>;

  const theme = selectedCampaign?.theme || {};
  const isYesDayCampaign = !!(selectedCampaign?.isCharity ||
    selectedCampaign?.name === 'YES Day Walk for Autism 2026' ||
    selectedCampaign?.id === 'charity' ||
    selectedCampaign?.id === 'yes_day_2026' ||
    selectedCampaign?.id === 'aUqhDhT3vKWfkPgSAVzf' ||
    (typeof selectedCampaign?.name === 'string' && selectedCampaign.name.toLowerCase().includes('yes day')));
  const primaryColor = isYesDayCampaign
    ? (theme.primaryColor && theme.primaryColor !== "#3b82f6" && theme.primaryColor !== "#22c55e" ? theme.primaryColor : "#a855f7")
    : (theme.primaryColor || "#22c55e");
  const pointsStyle = getPointsStyle(isYesDayCampaign, primaryColor);
  const title = theme.title || "Pick'em";
  const subtitle = theme.subtitle || "Make weekly picks and compete on the leaderboard.";

  if (campaigns.length === 0) {
    return (
      <div className="flex-1 p-6 md:p-8 max-w-7xl mx-auto w-full pt-20 md:pt-8 text-center">
        <Layers className="w-16 h-16 text-zinc-600 mx-auto mb-4" />
        <h2 className="text-2xl font-bold text-white mb-2">No Active Campaigns</h2>
        <p className="text-zinc-400">There are no Pick'em campaigns available right now.</p>
      </div>
    );
  }

  return (
    <div className="flex-1 p-6 md:p-8 max-w-7xl mx-auto w-full pt-20 md:pt-8">
      <div className="mb-8">
        <h1 className="text-3xl md:text-4xl font-display font-black text-white mb-2 uppercase tracking-tight flex items-center gap-3">
          {theme.logoUrl ? (
            <FirebaseImage src={theme.logoUrl} alt={title} className="w-10 h-10 object-contain" loading="lazy" />
          ) : (
            <Layers className="w-8 h-8" style={{ color: primaryColor, filter: 'drop-shadow(0 1px 2px rgba(0, 0, 0, 0.8))' }} />
          )}
          {title}
        </h1>
        <p className="text-zinc-400 text-lg mb-4">{subtitle}</p>
        
        {!isYesDayCampaign && (selectedCampaign?.defaultMatchType !== 'STANDARD' || matchups.some(m => m.type === 'SPREAD')) && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 flex gap-3 text-amber-200 text-sm max-w-3xl mt-6">
            <AlertTriangle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1">
              <p className="font-semibold text-amber-400">Note on Spreads</p>
              <p>NFL and CFB spreads lock for the week on <strong>Thursday morning at 2 AM AZ Time</strong>. Please verify your picks before the lock to ensure the spread didn't shift on you.</p>
            </div>
          </div>
        )}
      </div>

      {selectedCampaign && (
        <>
          {(selectedCampaign.name === 'YES Day Walk for Autism 2026' || selectedCampaign.isCharity || selectedCampaign.id === 'charity' || selectedCampaign.id === 'yes_day_2026') && (
            <div className="w-full mb-8">
              <CharityProgressTracker />
            </div>
          )}
      {isEliminated && selectedCampaign?.format === 'SURVIVOR' && (
        <div className="bg-red-500/10 border border-red-500/20 text-red-400 p-4 rounded-xl text-center font-medium mb-6">
           <AlertTriangle className="w-6 h-6 mx-auto mb-2" />
           You have been eliminated from this Survivor campaign due to an incorrect pick. Better luck next year!
        </div>
      )}

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-8">
        <div className="flex flex-col md:flex-row gap-4">
          
          <Button variant="ghost" onClick={() => navigate('/pickem')} className="text-zinc-400 hover:text-white">
            <ChevronRight className="w-5 h-5 rotate-180 mr-1" />
            Back to Pick'em Dashboard
          </Button>


          <select
            value={selectedWeek}
            onChange={e => setSelectedWeek(Number(e.target.value))}
            className="bg-[#121212] border border-zinc-800 rounded-xl px-4 py-3 text-white text-lg font-medium"
          >
            {[...Array(selectedCampaign?.hasWeekZero ? (selectedCampaign?.totalWeeks || 18) + 1 : (selectedCampaign?.totalWeeks || 18))].map((_, i) => {
              const weekNum = selectedCampaign?.hasWeekZero ? i : i + 1;
              const ws = selectedCampaign?.weekSettings?.[weekNum];
              const customLabel = ws?.label;
              const isVisible = ws?.isVisible !== false;
              
              if (!isVisible && profile?.role !== 'ADMIN') return null;
              
              return (
                <option key={weekNum} value={weekNum}>
                  {customLabel ? customLabel : `Week ${weekNum}`}
                </option>
              );
            })}
          </select>
        </div>

        <div className="flex bg-[#121212] p-1 rounded-xl border border-zinc-800">
          <button
            onClick={() => setActiveTab('matchups')}
            className={`px-6 py-2 rounded-lg font-bold text-sm transition-colors flex items-center gap-2 ${
              activeTab === 'matchups'
                ? 'text-black shadow-lg'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-800/50'
            }`}
            style={activeTab === 'matchups' ? { backgroundColor: primaryColor, boxShadow: `0 10px 15px -3px ${primaryColor}33` } : undefined}
          >
            <Layers className="w-4 h-4" />
            Matchups
          </button>
          <button
            onClick={() => setActiveTab('leaderboard')}
            className={`px-6 py-2 rounded-lg font-bold text-sm transition-colors flex items-center gap-2 ${
              activeTab === 'leaderboard'
                ? 'text-black shadow-lg'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-800/50'
            }`}
            style={activeTab === 'leaderboard' ? { backgroundColor: primaryColor, boxShadow: `0 10px 15px -3px ${primaryColor}33` } : undefined}
          >
            <Trophy className="w-4 h-4" />
            Leaderboard
          </button>
        </div>
      </div>

      {activeTab === 'matchups' && (
        <>
          {!isParticipant ? (
            <div className="max-w-3xl mx-auto my-12 space-y-6">
              {(selectedCampaign.isCharity || selectedCampaign.name === 'YES Day Walk for Autism 2026' || selectedCampaign.id === 'charity' || selectedCampaign.id === 'yes_day_2026') && <CharityBanner />}

              <div className="bg-[#121212] border border-zinc-800 rounded-xl p-8 md:p-12 text-center relative z-10 shadow-xl">
                 <Layers className="w-16 h-16 text-[#22c55e] mx-auto mb-4" />
                 <h2 className="text-3xl font-bold text-white mb-4">Join {selectedCampaign.theme?.title || selectedCampaign.name}</h2>
                 <p className="text-zinc-400 text-lg mb-8">
                   {(selectedCampaign.isCharity || selectedCampaign.name === 'YES Day Walk for Autism 2026' || selectedCampaign.id === 'charity' || selectedCampaign.id === 'yes_day_2026')
                     ? "Once you have made your donation, click below to enter the league and make your picks."
                     : (selectedCampaign.theme?.subtitle || "Click below to enter the league and start making your weekly picks!")}
                 </p>
                 <Button size="lg" onClick={handleJoinCampaign} disabled={joining} className="px-10 h-12 text-lg font-bold">{joining ? 'Joining...' : 'Join Campaign Now'}</Button>
              </div>
            </div>
          ) : (selectedCampaign?.weekSettings?.[selectedWeek]?.isVisible === false && profile?.role !== 'ADMIN') ? (
            <div className="text-center py-12 bg-[#121212] border border-zinc-800 rounded-xl">
              <h3 className="text-xl font-bold text-white mb-2">Week {selectedWeek} Not Yet Available</h3>
              <p className="text-zinc-400">The matchups for this week are currently being finalized. Please check back later.</p>
            </div>
          ) : (
            <>
          {(() => {
             if (selectedCampaign?.format === 'CONFIDENCE') {
                const confidences = Object.values(userPicks).map(p => p.confidence).filter(c => c !== undefined && c !== null && c > 0);
                const uniqueConfidences = new Set(confidences);
                const duplicates = confidences.filter((item, index) => confidences.indexOf(item) !== index);
                const maxPoints = selectedCampaign.pickLimit > 0 ? selectedCampaign.pickLimit : matchups.length;
                
                const isMissing = uniqueConfidences.size < maxPoints;
                const hasDuplicates = duplicates.length > 0;
                
                if (hasDuplicates) {
                   return (
                      <div className="mb-6 p-4 bg-red-500/10 border border-red-500/20 rounded-xl flex items-start gap-4">
                         <AlertTriangle className="w-6 h-6 text-red-500 flex-shrink-0 mt-1" />
                         <div>
                            <h3 className="text-red-400 font-bold">Invalid Confidence Points</h3>
                            <p className="text-red-400/80 text-sm mt-1">You have assigned the same confidence value to multiple games. Each pick must have a unique point value between 1 and {maxPoints}. Please fix the duplicate values: {Array.from(new Set(duplicates)).join(', ')}</p>
                         </div>
                      </div>
                   );
                }
             }
             return null;
          })()}
          {(selectedCampaign?.isEnded || selectedCampaign?.status === 'ENDED') && (
            <div className="mb-6 p-4 bg-blue-500/10 border border-blue-500/20 rounded-xl flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Trophy className="w-6 h-6 text-blue-400 shrink-0" />
                <div>
                  <h3 className="text-white font-bold text-sm">Campaign Concluded</h3>
                  <p className="text-xs text-zinc-300">This campaign has ended and is finalized. Picks are locked. You can view the final standings on the Leaderboard tab.</p>
                </div>
              </div>
              <Button
                size="sm"
                onClick={() => setActiveTab('leaderboard')}
                className="bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shrink-0"
              >
                View Final Leaderboard
              </Button>
            </div>
          )}

          {selectedCampaign && (
            <div className="mb-6 p-4 bg-[#18181A] border border-zinc-800 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
               <div>
                  <div className="flex items-center gap-2">
                     <h3 className="text-white font-bold">{selectedCampaign.pickLimit > 0 ? "Weekly Pick Limit" : "Weekly Picks"}</h3>
                     {(selectedCampaign?.isEnded || selectedCampaign?.status === 'ENDED') ? (
                       <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider bg-blue-500/10 text-blue-400 px-2 py-0.5 rounded border border-blue-500/20">
                         <Lock className="w-3 h-3" /> Locked (Ended)
                       </span>
                     ) : (
                       <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider bg-green-500/10 text-green-500 px-2 py-0.5 rounded border border-green-500/20">
                         <CheckCircle className="w-3 h-3" /> Auto-saved
                       </span>
                     )}
                  </div>
                  <p className="text-sm text-zinc-400">
                     {(selectedCampaign?.isEnded || selectedCampaign?.status === 'ENDED')
                        ? "This campaign has ended and pick submissions are closed."
                        : (selectedCampaign.format === 'CONFIDENCE'
                            ? "Assign confidence points to your picks. Drag & drop cards or use the board view to reorder!"
                            : (selectedCampaign.pickLimit > 0 
                                ? `You can make up to ${selectedCampaign.pickLimit} picks for this campaign per week.`
                                : "Picks are saved automatically as you make them. Make sure you don't miss any games!"))}
                  </p>
               </div>
               <div className="flex items-center gap-4 self-end sm:self-center">
                 {selectedCampaign?.format === 'CONFIDENCE' && (
                   <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded-lg p-1">
                     <button
                       type="button"
                       onClick={() => setConfidenceLayoutView('cards')}
                       className={`flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-colors ${confidenceLayoutView === 'cards' ? 'bg-zinc-800 text-white shadow-sm' : 'text-zinc-400 hover:text-white'}`}
                       title="Card Grid with Drag & Drop"
                     >
                       <LayoutGrid className="w-3.5 h-3.5" />
                       <span className="hidden sm:inline">Cards</span>
                     </button>
                     <button
                       type="button"
                       onClick={() => setConfidenceLayoutView('board')}
                       className={`flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-colors ${confidenceLayoutView === 'board' ? 'bg-zinc-800 text-white shadow-sm' : 'text-zinc-400 hover:text-white'}`}
                       title="Confidence Ladder Board"
                     >
                       <ListOrdered className="w-3.5 h-3.5" />
                       <span className="hidden sm:inline">Ladder</span>
                     </button>
                     <button
                       type="button"
                       onClick={() => setConfidenceLayoutView('split')}
                       className={`hidden lg:flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-colors ${confidenceLayoutView === 'split' ? 'bg-zinc-800 text-white shadow-sm' : 'text-zinc-400 hover:text-white'}`}
                       title="Side-by-side View"
                     >
                       <Layers className="w-3.5 h-3.5" />
                       <span>Split</span>
                     </button>
                   </div>
                 )}
                 <div className="text-2xl font-black" style={{ color: primaryColor, textShadow: '0 1px 2px rgba(0, 0, 0, 0.9), 0 0 1px rgba(0, 0, 0, 1)' }}>
                   {Object.values(userPicks).filter((p: any) => p.pick?.teamId).length} <span className="text-lg text-zinc-500">/ {selectedCampaign.pickLimit > 0 ? Math.min(selectedCampaign.pickLimit, matchups.length) : matchups.length}</span>
                 </div>
               </div>
            </div>
          )}

          {/* Dedicated Confidence Board View (when view is 'board' or 'split') */}
          {selectedCampaign?.format === 'CONFIDENCE' && (confidenceLayoutView === 'board' || confidenceLayoutView === 'split') && (
            <div className="mb-6">
              {(() => {
                const maxPts = selectedCampaign.pickLimit > 0 ? selectedCampaign.pickLimit : matchups.length;
                const pickedItems = matchups
                  .filter(m => userPicks[m.id]?.pick?.teamId)
                  .map(m => ({
                    matchup: m,
                    pick: userPicks[m.id],
                    confidence: userPicks[m.id]?.confidence || 1
                  }))
                  .sort((a, b) => b.confidence - a.confidence);

                return (
                  <ConfidenceBoard
                    items={pickedItems}
                    maxPoints={maxPts}
                    primaryColor={primaryColor}
                    onReorder={(newItems) => handleReorderConfidence(newItems)}
                    saving={confidenceSaving}
                  />
                );
              })()}
            </div>
          )}

          {matchupsLoading ? (
            <div className="text-center py-20 text-zinc-500">Loading matchups...</div>
          ) : matchups.length === 0 ? (
        <div className="text-center py-20 bg-[#121212] border border-zinc-800 rounded-xl">
          <Layers className="w-12 h-12 mx-auto mb-4 text-zinc-600" />
          <p className="text-zinc-400 text-lg">No matchups scheduled for Week {selectedWeek}.</p>
        </div>
          ) : confidenceLayoutView === 'board' ? null : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {(() => {
                const weekTbMatchup = getWeekTiebreakerMatchup(selectedCampaign, matchups);
                return matchups.map(m => {
                const isCampaignEnded = !!(selectedCampaign?.isEnded || selectedCampaign?.status === 'ENDED');
                const isLocked = isCampaignEnded || isMatchupLocked(m);
                const pick = userPicks[m.id];
                const isTiebreakerGame = weekTbMatchup?.id === m.id;
                const hasSelection = !!(
                  pick?.pick?.teamId ||
                  (pick?.tiebreakerTotal !== undefined && pick?.tiebreakerTotal !== null) ||
                  pick?.confidence
                );

                const isYesDay = isYesDayCampaign;
                const isSpread = !isYesDay && m.type === 'SPREAD' && m.metadata?.spread !== undefined;
                const spread = m.metadata?.spread || 0;

                const isSpreadTimeLocked = !isBeforeThursdaySpreadLock(m.startTime);
                const isSpreadLocked = m.metadata?.spreadLocked === true || isSpreadTimeLocked;
                const isSpreadPendingLock = isSpread && (m.league === 'CFB' || m.league === 'NFL') && !isSpreadLocked;

                const hasMoneyline = m.metadata?.mlAway !== undefined && m.metadata?.mlHome !== undefined && m.metadata?.mlAway !== null && m.metadata?.mlHome !== null;
                const isAwayFavorite = hasMoneyline
                  ? Number(m.metadata.mlAway) < Number(m.metadata.mlHome)
                  : (m.metadata?.spread !== undefined ? Number(m.metadata.spread) > 0 : false);
                const isHomeFavorite = hasMoneyline
                  ? Number(m.metadata.mlHome) < Number(m.metadata.mlAway)
                  : (m.metadata?.spread !== undefined ? Number(m.metadata.spread) < 0 : false);

                const propCategory = getPropScoringCategory(m);
                const propPlayerInfo = getPropPlayerOrSubject(m);
                const propTargetLine = getPropTargetLine(m);
                const isPropMatchup = !!propCategory || !!propPlayerInfo || m.type === 'PROP' || m.type === 'STATS' || m.metadata?.isPropMatchup || m.league === 'SCRIPTLESS';
                const isOverUnderMatchup = m.type === 'OVER_UNDER' || m.metadata?.propType === 'OVER_UNDER';

                const isConfidenceMode = selectedCampaign?.format === 'CONFIDENCE';
                const canDragCard = isConfidenceMode && !isLocked && !!pick?.pick?.teamId;
                const isCardDropTarget = dragOverCardMatchupId === m.id && draggedCardMatchupId !== m.id;

                return (
                  <div
                    key={m.id}
                    draggable={canDragCard}
                    onDragStart={(e) => {
                      if (!canDragCard) return;
                      setDraggedCardMatchupId(m.id);
                      e.dataTransfer.setData('text/plain', m.id);
                    }}
                    onDragOver={(e) => {
                      if (!isConfidenceMode || isLocked || !pick?.pick?.teamId) return;
                      e.preventDefault();
                      if (dragOverCardMatchupId !== m.id) setDragOverCardMatchupId(m.id);
                    }}
                    onDragLeave={() => {
                      if (dragOverCardMatchupId === m.id) setDragOverCardMatchupId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const sourceId = draggedCardMatchupId || e.dataTransfer.getData('text/plain');
                      setDraggedCardMatchupId(null);
                      setDragOverCardMatchupId(null);
                      if (sourceId && sourceId !== m.id) {
                        handleSwapMatchupConfidence(sourceId, m.id);
                      }
                    }}
                    className={`bg-[#121212] border rounded-xl overflow-hidden flex flex-col transition-all ${
                      isCardDropTarget ? 'ring-2 ring-emerald-500 border-emerald-500 scale-[1.01]' :
                      canDragCard ? 'border-zinc-800 hover:border-zinc-700 cursor-grab active:cursor-grabbing' :
                      'border-zinc-800'
                    }`}
                  >
                    <div className="p-3 bg-[#18181A] border-b border-zinc-800 text-xs text-zinc-400 font-medium flex justify-between items-center">
                      <div className="flex items-center gap-2 flex-wrap">
                        {m.league === 'SCRIPTLESS' ? (
                          <span className="px-2 py-0.5 text-[10px] uppercase tracking-wider rounded font-bold bg-[#d46f1c]/20 text-[#d46f1c] border border-[#d46f1c]/40 flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#d46f1c]"></span>
                            ScriptLess{m.metadata?.subLeague && m.metadata?.subLeague !== 'SCRIPTLESS' ? ` • ${m.metadata.subLeague.replace(/_/g, ' ')}` : ''}
                          </span>
                        ) : m.league ? (
                          <span className="px-2 py-0.5 text-[10px] uppercase tracking-wider rounded font-bold bg-zinc-800 text-zinc-300 border border-zinc-700/60">
                            {m.league}
                          </span>
                        ) : null}
                        {propCategory && (
                          <span className="px-2 py-0.5 text-[10px] uppercase tracking-wider rounded font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1 shadow-sm">
                            <Sparkles className="w-2.5 h-2.5 text-amber-400" />
                            {propCategory}
                          </span>
                        )}
                        <span>{new Date(m.startTime).toLocaleString()}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {isSpread && (
                          <span className="px-2 py-1 text-[10px] uppercase tracking-wider rounded-md font-bold bg-purple-500/20 text-purple-300 border border-purple-400/40 [text-shadow:_0_1px_2px_rgba(0,0,0,0.9)]">
                            ATS
                          </span>
                        )}
                        <span className={isLocked ? "text-red-400" : "text-green-400"}>
                          {m.statusDesc || (isLocked ? 'Locked' : 'Open')}
                        </span>
                      </div>
                    </div>

                    <div className="p-4 flex-1 flex flex-col gap-3">
                      {isSpreadPendingLock && (
                        <div className="text-center text-xs font-bold text-yellow-500/80 bg-yellow-500/10 py-1.5 rounded-md border border-yellow-500/20 mb-1">
                          Spread Lock Thursday Morning
                        </div>
                      )}

                      {/* Prop Subject / Player & Category Info Banner */}
                      {(propPlayerInfo || propCategory) && (
                        <div className="bg-zinc-900/95 border border-zinc-800 rounded-xl p-3 flex items-center justify-between gap-3 shadow-inner">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {propPlayerInfo?.playerImage ? (
                              <img
                                src={propPlayerInfo.playerImage}
                                alt={propPlayerInfo.playerName || 'Player'}
                                className="w-9 h-9 rounded-full object-cover border border-amber-500/30 bg-zinc-800 flex-shrink-0"
                              />
                            ) : propPlayerInfo?.playerName ? (
                              <div className="w-9 h-9 rounded-full bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300 font-bold text-xs flex-shrink-0">
                                {propPlayerInfo.playerName.charAt(0)}
                              </div>
                            ) : null}
                            <div className="flex flex-col min-w-0">
                              <span className="text-sm font-bold text-white truncate">
                                {propPlayerInfo?.playerName || propPlayerInfo?.subject || m.title}
                              </span>
                              {propCategory && (
                                <span className="text-xs text-amber-400/90 font-medium flex items-center gap-1">
                                  <Sparkles className="w-3 h-3 text-amber-400" />
                                  {propCategory}
                                </span>
                              )}
                            </div>
                          </div>
                          {propTargetLine !== null && (
                            <div className="flex flex-col items-end flex-shrink-0 pl-2 border-l border-zinc-800">
                              <span className="text-[10px] uppercase font-bold text-zinc-500 tracking-wider">Line</span>
                              <span className="text-sm font-black text-amber-300">{propTargetLine}</span>
                            </div>
                          )}
                        </div>
                      )}

                      <button
onClick={() => handlePick(m, isOverUnderMatchup ? 'OVER' : m.awayTeam.id)}
disabled={isLocked || (selectedCampaign?.format === 'SURVIVOR' && usedTeams.has(isOverUnderMatchup ? 'OVER' : m.awayTeam.id))}

                        className={`p-3 rounded-lg border text-left flex items-center justify-between transition-colors
                          ${pick?.pick?.teamId === (isOverUnderMatchup ? 'OVER' : m.awayTeam.id)
                            ? '' // dynamic styles below
                            : 'border-zinc-800 hover:border-zinc-600 bg-[#18181A]'}
                          ${isLocked && pick?.pick?.teamId !== (isOverUnderMatchup ? 'OVER' : m.awayTeam.id) ? 'opacity-50 cursor-not-allowed' : ''}
                        `}
                        style={pick?.pick?.teamId === (isOverUnderMatchup ? 'OVER' : m.awayTeam.id) ? (() => { const s = getPickStyle(pick, isLocked); return s ? { borderColor: s.borderColor, backgroundColor: s.backgroundColor } : undefined; })() : undefined}
                      >
                        <div className="flex items-center gap-3">
                          <div className="relative">
                            <FirebaseImage src={isOverUnderMatchup ? '/images/over.png' : m.awayTeam.image} alt={isOverUnderMatchup ? 'OVER' : getTeamShortName(m, false)} className="w-8 h-8 object-contain" loading="lazy" />
                            {profile?.premium && isAwayFavorite && !isOverUnderMatchup && (
                              <div className="absolute -top-1.5 -left-1.5 w-4 h-4 rounded-full bg-purple-500 flex items-center justify-center shadow-md border border-[#131415] z-10" title="Betting Favorite">
                                <Star className="w-2.5 h-2.5 text-white fill-current" />
                              </div>
                            )}
                          </div>
                          <div className="flex flex-row items-baseline gap-2">
                            <span className="font-bold text-white">
                              {isOverUnderMatchup ? (propTargetLine !== null ? `OVER ${propTargetLine}` : 'OVER') : getTeamShortName(m, false)}
                            </span>
                            {isSpread && (
                               <span className="text-base text-zinc-400 font-medium">{spread > 0 ? `-${spread}` : `+${Math.abs(spread)}`}</span>
                            )}
                            {m.type === 'SOCCER_SCORE' && (() => {
                               const type = m.metadata?.awayScoreType || 'WIN_BY';
                               const val = m.metadata?.awayScoreValue;
                               const hasVal = val !== undefined && val !== null && val !== '';
                               return (
                                 <span className="text-base text-zinc-400 font-medium whitespace-nowrap">
                                   {type === 'WIN_BY' ? (hasVal ? `Win by ${val}+` : 'Win') : (hasVal ? `W/D/Lose by ${val}` : 'W/D/Lose')}
                                 </span>
                               );
                            })()}
                          </div>
                          {(selectedCampaign?.format === 'SURVIVOR' && usedTeams.has(isOverUnderMatchup ? 'OVER' : m.awayTeam.id)) && <span className="text-xs font-bold text-red-500 bg-red-500/10 px-2 py-0.5 rounded">USED</span>}
                        </div>
                        {pick?.pick?.teamId === (isOverUnderMatchup ? 'OVER' : m.awayTeam.id) && (() => {
                          const style = getPickStyle(pick, isLocked);
                          if (!style) return null;
                          const IconComponent = style.icon === 'Lock' ? Lock : (style.icon === 'XCircle' ? XCircle : CheckCircle);
                          return <IconComponent className="w-5 h-5" style={{ color: style.color }} />;
                        })()}
                      </button>

                      {isPropMatchup ? <div className="text-center text-xs text-zinc-500 font-bold uppercase tracking-wider">VS</div> : <div className="text-center text-xs text-zinc-600 font-bold uppercase">@</div>}

                      <button
onClick={() => handlePick(m, isOverUnderMatchup ? 'UNDER' : m.homeTeam.id)}
disabled={isLocked || (selectedCampaign?.format === 'SURVIVOR' && usedTeams.has(isOverUnderMatchup ? 'UNDER' : m.homeTeam.id))}

                        className={`p-3 rounded-lg border text-left flex items-center justify-between transition-colors
                          ${pick?.pick?.teamId === (isOverUnderMatchup ? 'UNDER' : m.homeTeam.id)
                            ? '' // dynamic styles below
                            : 'border-zinc-800 hover:border-zinc-600 bg-[#18181A]'}
                          ${isLocked && pick?.pick?.teamId !== (isOverUnderMatchup ? 'UNDER' : m.homeTeam.id) ? 'opacity-50 cursor-not-allowed' : ''}
                        `}
                        style={pick?.pick?.teamId === (isOverUnderMatchup ? 'UNDER' : m.homeTeam.id) ? (() => { const s = getPickStyle(pick, isLocked); return s ? { borderColor: s.borderColor, backgroundColor: s.backgroundColor } : undefined; })() : undefined}
                      >
                        <div className="flex items-center gap-3">
                          <div className="relative">
                            <FirebaseImage src={isOverUnderMatchup ? '/images/under.png' : m.homeTeam.image} alt={isOverUnderMatchup ? 'UNDER' : getTeamShortName(m, true)} className="w-8 h-8 object-contain" loading="lazy" />
                            {profile?.premium && isHomeFavorite && !isOverUnderMatchup && (
                              <div className="absolute -top-1.5 -left-1.5 w-4 h-4 rounded-full bg-purple-500 flex items-center justify-center shadow-md border border-[#131415] z-10" title="Betting Favorite">
                                <Star className="w-2.5 h-2.5 text-white fill-current" />
                              </div>
                            )}
                          </div>
                          <div className="flex flex-row items-baseline gap-2">
                            <span className="font-bold text-white">
                              {isOverUnderMatchup ? (propTargetLine !== null ? `UNDER ${propTargetLine}` : 'UNDER') : getTeamShortName(m, true)}
                            </span>
                            {isSpread && (
                               <span className="text-base text-zinc-400 font-medium">{spread > 0 ? `+${spread}` : `-${Math.abs(spread)}`}</span>
                            )}
                            {m.type === 'SOCCER_SCORE' && (() => {
                               const type = m.metadata?.homeScoreType || 'WIN_DRAW_LOSE';
                               const val = m.metadata?.homeScoreValue;
                               const hasVal = val !== undefined && val !== null && val !== '';
                               return (
                                 <span className="text-base text-zinc-400 font-medium whitespace-nowrap">
                                   {type === 'WIN_BY' ? (hasVal ? `Win by ${val}+` : 'Win') : (hasVal ? `W/D/Lose by ${val}` : 'W/D/Lose')}
                                 </span>
                               );
                            })()}
                          </div>
                          {(selectedCampaign?.format === 'SURVIVOR' && usedTeams.has(m.type === 'OVER_UNDER' ? 'UNDER' : m.homeTeam.id)) && <span className="text-xs font-bold text-red-500 bg-red-500/10 px-2 py-0.5 rounded">USED</span>}
                        </div>
                        {pick?.pick?.teamId === (m.type === 'OVER_UNDER' ? 'UNDER' : m.homeTeam.id) && (() => {
                          const style = getPickStyle(pick, isLocked);
                          if (!style) return null;
                          const IconComponent = style.icon === 'Lock' ? Lock : (style.icon === 'XCircle' ? XCircle : CheckCircle);
                          return <IconComponent className="w-5 h-5" style={{ color: style.color }} />;
                        })()}
                      </button>

                      
                      {isTiebreakerGame && (
                        <div className="mt-4 p-3 bg-amber-500/10 border border-amber-500/20 rounded-lg">
                           <label className="block text-xs font-bold text-amber-500 uppercase tracking-wider mb-2">Tiebreaker Matchup</label>
                           <p className="text-zinc-400 text-sm mb-2">Predict the total combined score for this game.</p>
                           <input
                             type="number"
                             min="0"
                             placeholder="Total Score (e.g. 45)"
                             value={userPicks[m.id]?.tiebreakerTotal !== undefined && userPicks[m.id]?.tiebreakerTotal !== null ? userPicks[m.id].tiebreakerTotal : ''}
                             onChange={(e) => handleTiebreakerChange(m, e.target.value)}
                             disabled={isLocked}
                             className="w-full bg-[#18181A] border border-zinc-800 rounded-lg px-4 py-2 text-white disabled:opacity-50"
                           />
                        </div>
                      )}

                      
                      {selectedCampaign?.format === 'CONFIDENCE' && pick && (
                        <div className="mt-3 p-3 bg-zinc-900/90 border border-zinc-800 rounded-xl">
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                              <Trophy className="w-3.5 h-3.5 text-amber-400" /> Confidence Points
                            </span>
                            {isLocked ? (
                              <span className="flex items-center gap-1 text-[10px] font-bold text-zinc-400 bg-zinc-800 px-2 py-0.5 rounded border border-zinc-700">
                                <Lock className="w-2.5 h-2.5" /> Locked at Kickoff
                              </span>
                            ) : (
                              <span className="text-[10px] text-zinc-500 font-medium">
                                Drag cards to reorder
                              </span>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-3 bg-[#141416] border border-zinc-800 rounded-lg p-2.5">
                            <div className="flex items-center gap-3">
                              <div
                                className="w-10 h-10 rounded-lg flex flex-col items-center justify-center font-black shadow-inner shrink-0"
                                style={{
                                  backgroundColor: `${primaryColor}22`,
                                  color: primaryColor,
                                  border: `1px solid ${primaryColor}44`
                                }}
                              >
                                <span className="text-[9px] uppercase leading-none opacity-80">Pts</span>
                                <span className="text-base leading-none">{pick.confidence || 1}</span>
                              </div>
                              <div>
                                <span className="text-xs font-bold text-white block">
                                  Worth {pick.confidence || 1} {pick.confidence === 1 ? 'Point' : 'Points'}
                                </span>
                                <span className="text-[10px] text-zinc-500 block">
                                  {isLocked ? "Points locked for this game" : "Swaps with other bowl picks"}
                                </span>
                              </div>
                            </div>

                            {!isLocked && (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const maxPts = selectedCampaign.pickLimit > 0 ? selectedCampaign.pickLimit : matchups.length;
                                    const currentConf = pick.confidence || 1;
                                    if (currentConf >= maxPts) return;
                                    // Find another matchup that has currentConf + 1 to swap
                                    const otherMatchup = matchups.find(om => {
                                      if (om.id === m.id || isMatchupLocked(om)) return false;
                                      const op = userPicks[om.id];
                                      return op?.confidence === currentConf + 1;
                                    });
                                    if (otherMatchup) {
                                      handleSwapMatchupConfidence(m.id, otherMatchup.id);
                                    } else {
                                      handleReorderConfidence([{ matchup: m, pick, confidence: currentConf + 1 }]);
                                    }
                                  }}
                                  title="Increase confidence (swap up)"
                                  className="w-8 h-8 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white flex items-center justify-center transition-colors border border-zinc-700/60"
                                >
                                  <ChevronUp className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const currentConf = pick.confidence || 1;
                                    if (currentConf <= 1) return;
                                    // Find another matchup that has currentConf - 1 to swap
                                    const otherMatchup = matchups.find(om => {
                                      if (om.id === m.id || isMatchupLocked(om)) return false;
                                      const op = userPicks[om.id];
                                      return op?.confidence === currentConf - 1;
                                    });
                                    if (otherMatchup) {
                                      handleSwapMatchupConfidence(m.id, otherMatchup.id);
                                    } else {
                                      handleReorderConfidence([{ matchup: m, pick, confidence: currentConf - 1 }]);
                                    }
                                  }}
                                  title="Decrease confidence (swap down)"
                                  className="w-8 h-8 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white flex items-center justify-center transition-colors border border-zinc-700/60"
                                >
                                  <ChevronDown className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {hasSelection && !isLocked && (
                        <button
                          onClick={() => handleClearPick(m)}
                          className="mt-2 text-xs text-zinc-500 hover:text-zinc-300 py-1 transition-colors underline"
                        >
                          Clear Pick
                        </button>
                      )}
                    </div>
                  </div>
                );
              });
              })()}
            </div>
          )}
            </>
          )}
        </>
      )}

      {activeTab === 'leaderboard' && (
        
          <div className="bg-[#121212] border border-zinc-800 rounded-xl overflow-hidden">
          {/* Campaign Ended / Final Results Banner */}
          {(selectedCampaign?.isEnded || selectedCampaign?.status === 'ENDED') && (
            <div className="p-4 md:p-6 bg-gradient-to-r from-blue-950/40 via-blue-900/20 to-purple-950/40 border-b border-blue-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-blue-500/20 border border-blue-500/30 rounded-xl text-blue-400">
                  <Trophy className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-lg text-white">Campaign Ended & Finalized</h3>
                    <span className="px-2 py-0.5 bg-blue-500/20 text-blue-300 border border-blue-500/30 rounded text-[10px] font-bold uppercase tracking-wider">
                      Official Final Results
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300 mt-0.5">
                    This campaign has officially concluded. Standings and rankings displayed below are final.
                  </p>
                </div>
              </div>
              {selectedCampaign.archiveAt && (
                <div className="text-left sm:text-right text-xs text-zinc-400 bg-black/40 px-3 py-1.5 rounded-lg border border-zinc-800">
                  <span className="text-zinc-500 block text-[10px] uppercase font-bold tracking-wider">Leaderboard Visible Until</span>
                  <span className="text-zinc-200 font-medium font-mono">
                    {new Date(selectedCampaign.archiveAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Prize Pool Summary Banner */}
          {(() => {
            const isYesDayPrizePool = isYesDayCampaign;

            const entryFee = selectedCampaign?.entryFee || 0;
            const totalEntries = leaderboardData.length;

            if (isYesDayPrizePool) {
              const potAmount = charityProgress ? charityProgress.pot : 0;
              const formattedPot = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 }).format(potAmount);

              return (
                <div className="p-4 md:p-6 border-b border-zinc-800 bg-[#18181A]">
                  <div className="flex items-center gap-2 mb-3 text-yellow-500 font-bold text-sm uppercase tracking-wider">
                    <Trophy className="w-5 h-5" /> Campaign Prize Pool & Payout Breakdown
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center mb-4">
                    <div className="bg-[#121212] border border-zinc-800 p-3 rounded-lg">
                      <span className="text-xs text-zinc-500 font-medium block mb-1">Entry Fee</span>
                      <span className="text-base font-bold text-white">Donation</span>
                    </div>
                    <div className="bg-[#121212] border border-zinc-800 p-3 rounded-lg">
                      <span className="text-xs text-zinc-500 font-medium block mb-1">Total Entries</span>
                      <span className="text-base font-bold text-white">{totalEntries}</span>
                    </div>
                    <div className="bg-[#121212] border border-zinc-800 p-3 rounded-lg">
                      <span className="text-xs text-zinc-500 font-medium block mb-1">1st Place Cash Prize (100% to 1st)</span>
                      <span className="text-base font-bold text-green-400">{formattedPot}</span>
                    </div>
                  </div>

                  <div className="bg-[#121212] border border-zinc-800 p-4 rounded-lg text-left">
                    <span className="text-xs text-zinc-400 font-bold uppercase tracking-wider block mb-2 text-yellow-500">
                      1st Place Additional Prizes:
                    </span>
                    <ul className="space-y-1 text-sm text-zinc-200 list-disc list-inside">
                      <li>The full Pick 'Em cash prize pot (100% to first: <strong className="text-green-400">{formattedPot}</strong>)</li>
                      <li>A 602 West Neon Tee</li>
                      <li>An exclusive Yes Day 2026 cosmetics pack on ChainLink and ScriptLess</li>
                    </ul>
                  </div>
                </div>
              );
            }

            const totalPot = totalEntries * entryFee;
            const potPercent = typeof selectedCampaign.prizePotPercent === 'number' ? selectedCampaign.prizePotPercent : 65;
            const prizePot = Math.floor(totalPot * (potPercent / 100));
            const split = selectedCampaign.payoutSplit || { first: 70, second: 20, third: 10 };
            const firstPayout = Math.floor(prizePot * (split.first / 100));
            const secondPayout = Math.floor(prizePot * (split.second / 100));
            const thirdPayout = Math.floor(prizePot * (split.third / 100));

            return (
              <div className="p-4 md:p-6 border-b border-zinc-800 bg-[#18181A]">
                <div className="flex items-center gap-2 mb-3 text-yellow-500 font-bold text-sm uppercase tracking-wider">
                  <Trophy className="w-5 h-5" /> Campaign Prize Pool & Payout Breakdown
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
                  <div className="bg-[#121212] border border-zinc-800 p-3 rounded-lg">
                    <span className="text-xs text-zinc-500 font-medium block mb-1">Entry Fee</span>
                    <span className="text-base font-bold text-white">{entryFee > 0 ? `${entryFee} Links` : 'Free'}</span>
                  </div>
                  <div className="bg-[#121212] border border-zinc-800 p-3 rounded-lg">
                    <span className="text-xs text-zinc-500 font-medium block mb-1">Total Entries</span>
                    <span className="text-base font-bold text-white">{totalEntries}</span>
                  </div>
                  <div className="bg-[#121212] border border-zinc-800 p-3 rounded-lg">
                    <span className="text-xs text-zinc-500 font-medium block mb-1">1st Place ({split.first}%)</span>
                    <span className="text-base font-bold text-green-400">{firstPayout} Links</span>
                  </div>
                  <div className="bg-[#121212] border border-zinc-800 p-3 rounded-lg">
                    <span className="text-xs text-zinc-500 font-medium block mb-1">2nd Place ({split.second}%)</span>
                    <span className="text-base font-bold text-green-400">{secondPayout} Links</span>
                  </div>
                  <div className="bg-[#121212] border border-zinc-800 p-3 rounded-lg">
                    <span className="text-xs text-zinc-500 font-medium block mb-1">3rd Place ({split.third}%)</span>
                    <span className="text-base font-bold text-green-400">{thirdPayout} Links</span>
                  </div>
                </div>

                {selectedCampaign.awardCosmeticId && (
                  <div className="mt-4">
                    <CampaignPrizeTeaser
                      cosmeticId={selectedCampaign.awardCosmeticId}
                      cosmeticName={selectedCampaign.awardCosmeticName}
                      variant="banner"
                    />
                  </div>
                )}
              </div>
            );
          })()}

          <div className="p-4 border-b border-zinc-800 flex flex-wrap justify-between items-center gap-4 bg-[#18181A]">
            <div className="flex items-center gap-3">
              <h3 className="font-bold text-lg text-white">Leaderboard</h3>
              <button
                onClick={handleManualRefreshLeaderboard}
                disabled={leaderboardRefreshing || leaderboardLoading}
                title="Refresh leaderboard standings from server"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 hover:text-white transition-all disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${leaderboardRefreshing ? 'animate-spin text-amber-400' : ''}`} />
                <span>{leaderboardRefreshing ? 'Syncing...' : 'Refresh'}</span>
              </button>
            </div>
            <div className="flex bg-zinc-800 rounded-lg p-1">
              <button
                onClick={() => setLeaderboardView('season')}
                className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors ${leaderboardView === 'season' ? 'bg-[#121212] text-white shadow-sm' : 'text-zinc-400 hover:text-white'}`}
              >
                Season
              </button>
              <button
                onClick={() => setLeaderboardView('week')}
                className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors ${leaderboardView === 'week' ? 'bg-[#121212] text-white shadow-sm' : 'text-zinc-400 hover:text-white'}`}
              >
                Week {selectedWeek}
              </button>
            </div>
          </div>

          {/* Your Standing Banner */}
          {user && (() => {
            const userIndex = leaderboardData.findIndex(p => p.uid === user.uid || p.id === user.uid);
            if (userIndex === -1) return null;
            const myData = leaderboardData[userIndex];
            const myRank = userIndex + 1;
            const myWins = isNaN(myData.wins) ? 0 : Number(myData.wins);
            const myLosses = isNaN(myData.losses) ? 0 : Number(myData.losses);
            const myPushes = isNaN(myData.pushes) ? 0 : Number(myData.pushes);
            const myPoints = isNaN(myData.points) ? 0 : myData.points;
            const decided = myWins + myLosses;
            const myWinRate = myData.winPct || (decided > 0 ? ((myWins / decided) * 100).toFixed(1) + '%' : '0.0%');

            return (
              <div className="p-4 bg-zinc-900/90 border-b border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-6">
                <div className="flex items-center gap-3">
                  <div
                    className="w-10 h-10 rounded-full flex items-center justify-center font-black text-base shadow-sm"
                    style={{ backgroundColor: `${primaryColor}25`, color: primaryColor, border: `1px solid ${primaryColor}50`, textShadow: '0 1px 2px rgba(0, 0, 0, 0.9)' }}
                  >
                    #{myRank}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-white text-sm">Your Standing</span>
                      <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-zinc-800 text-zinc-400">
                        {leaderboardView === 'week' ? `Week ${selectedWeek}` : 'Overall Season'}
                      </span>
                    </div>
                    <span className="text-xs text-zinc-400">
                      Ranked #{myRank} of {leaderboardData.length} participant{leaderboardData.length === 1 ? '' : 's'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 sm:gap-3 divide-x divide-zinc-800 bg-[#121212] border border-zinc-800 rounded-lg p-2.5 sm:px-4">
                  <div className="text-center px-1 sm:px-2">
                    <span className="text-[10px] sm:text-xs text-zinc-500 font-medium block uppercase tracking-wider">Rank</span>
                    <span className="text-sm sm:text-base font-bold text-white">#{myRank}</span>
                  </div>
                  <div className="text-center px-1 sm:px-2">
                    <span className="text-[10px] sm:text-xs text-zinc-500 font-medium block uppercase tracking-wider">Score</span>
                    <span className="text-sm sm:text-base font-bold inline-block" style={pointsStyle}>{myPoints}</span>
                  </div>
                  <div className="text-center px-1 sm:px-2">
                    <span className="text-[10px] sm:text-xs text-zinc-500 font-medium block uppercase tracking-wider">Remaining</span>
                    <span className="text-sm sm:text-base font-bold text-amber-400">+{myData.remainingPoints !== undefined ? myData.remainingPoints : 0}</span>
                  </div>
                  <div className="text-center px-1 sm:px-2">
                    <span className="text-[10px] sm:text-xs text-zinc-500 font-medium block uppercase tracking-wider">Max Possible</span>
                    <span className="text-sm sm:text-base font-bold text-emerald-400">{myData.possibleTotalPoints !== undefined ? myData.possibleTotalPoints : myPoints}</span>
                  </div>
                  <div className="text-center px-1 sm:px-2">
                    <span className="text-[10px] sm:text-xs text-zinc-500 font-medium block uppercase tracking-wider">Record</span>
                    <span className="text-sm sm:text-base font-mono font-bold text-zinc-300">{myWins}-{myLosses}-{myPushes}</span>
                  </div>
                  <div className="text-center px-1 sm:px-2">
                    <span className="text-[10px] sm:text-xs text-zinc-500 font-medium block uppercase tracking-wider">Win %</span>
                    <span className="text-sm sm:text-base font-mono font-bold text-emerald-400">{myWinRate}</span>
                  </div>
                </div>
              </div>
            );
          })()}

          {!isParticipant && (
            <div className="p-4 bg-zinc-900/80 border-b border-zinc-800 text-center flex items-center justify-between px-6">
              <span className="text-sm text-zinc-300">You are currently viewing the leaderboard. Join this campaign to make your picks and compete!</span>
              <Button size="sm" onClick={handleJoinCampaign} disabled={joining} className="ml-4 font-bold">
                {joining ? 'Joining...' : 'Join Campaign'}
              </Button>
            </div>
          )}

          {leaderboardLoading ? (
            <div className="p-12 text-center text-zinc-500 font-medium">Loading leaderboard...</div>
          ) : leaderboardData.length === 0 ? (
            <div className="p-12 text-center text-zinc-500 font-medium">
              <Trophy className="w-12 h-12 mx-auto mb-4 text-zinc-700" />
              No picks have been graded for this campaign yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm whitespace-nowrap">
                {(() => {
                  const showTiebreakerCol = isTiebreakerEnabledForCampaign(selectedCampaign) && (
                    leaderboardView === 'week'
                      ? !!getWeekTiebreakerMatchup(selectedCampaign, matchups)
                      : allCampaignMatchups.some((m: any) => m.isTiebreaker)
                  );

                  return (
                    <>
                      <thead className="bg-[#18181A] text-zinc-400 border-b border-zinc-800">
                        <tr>
                          <th className="px-5 py-4 font-medium w-16 text-center">Rank</th>
                          <th className="px-5 py-4 font-medium">Participant</th>
                          <th className="px-4 py-4 font-medium text-center">Score</th>
                          <th className="px-4 py-4 font-medium text-center text-amber-400" title="Possible score points remaining from uncompleted games">Remaining</th>
                          <th className="px-4 py-4 font-medium text-center text-emerald-400" title="Maximum possible total score (current + remaining)">Possible Total</th>
                          <th className="px-4 py-4 font-medium text-center">W-L-P</th>
                          <th className="px-4 py-4 font-medium text-center">Win %</th>
                          {showTiebreakerCol && (
                            <th className="px-4 py-4 font-medium text-center">Tiebreaker</th>
                          )}
                          <th className="px-6 py-4 font-medium text-left">Week {selectedWeek} Picks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/50">
                        {leaderboardData.map((participant, index) => {
                          const wins = isNaN(participant.wins) ? 0 : Number(participant.wins);
                          const losses = isNaN(participant.losses) ? 0 : Number(participant.losses);
                          const pushes = isNaN(participant.pushes) ? 0 : Number(participant.pushes);
                          const totalDecided = wins + losses;
                          const winPct = participant.winPct || (totalDecided > 0 ? ((wins / totalDecided) * 100).toFixed(1) + '%' : '0.0%');
                          const currentPts = isNaN(participant.points) ? 0 : Number(participant.points);
                          const remainingPts = participant.remainingPoints !== undefined ? Number(participant.remainingPoints) : 0;
                          const possibleTotal = participant.possibleTotalPoints !== undefined ? Number(participant.possibleTotalPoints) : (currentPts + remainingPts);

                          return (
                          <tr
                            key={participant.uid}
                            onClick={() => setSelectedBallotParticipant(participant)}
                            className={`hover:bg-zinc-800/40 transition-colors cursor-pointer group ${participant.uid === user?.uid ? '' : ''}`}
                            style={participant.uid === user?.uid ? { backgroundColor: `${primaryColor}0D` } : undefined}
                            title="Click to inspect full ballot"
                          >
                            <td className="px-5 py-4 text-center">
                              <span className={`inline-flex items-center justify-center w-8 h-8 rounded-full font-bold ${
                                index === 0 ? 'bg-yellow-500/20 text-yellow-500' :
                                index === 1 ? 'bg-zinc-300/20 text-zinc-300' :
                                index === 2 ? 'bg-orange-500/20 text-orange-500' :
                                'text-zinc-500'
                              }`}>
                                {index + 1}
                              </span>
                            </td>
                            <td className="px-5 py-4">
                              <div className="flex items-center justify-between gap-3">
                                <div className="flex items-center gap-3 min-w-0">
                                  <FirebaseImage fallback={`https://api.dicebear.com/7.x/avataaars/svg?seed=${participant.id || "guest"}`} src={participant.avatar} alt={participant.name} className="w-8 h-8 rounded-full bg-zinc-800 shrink-0" loading="lazy" />
                                  <span className="font-medium text-white truncate">{participant.name} {participant.uid === user?.uid && '(You)'}</span>
                                </div>
                                <span className="opacity-0 group-hover:opacity-100 transition-opacity text-xs font-semibold px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700/60 hidden sm:inline-flex items-center gap-1">
                                  <Eye className="w-3 h-3" /> View Ballot
                                </span>
                              </div>
                            </td>
                            <td className="px-4 py-4 text-center">
                              <span className="font-bold text-lg inline-block" style={pointsStyle}>{currentPts}</span>
                            </td>
                            <td className="px-4 py-4 text-center">
                              <span className="font-mono font-semibold text-sm text-amber-400">+{remainingPts}</span>
                            </td>
                            <td className="px-4 py-4 text-center">
                              <span className="font-mono font-bold text-base text-emerald-400">{possibleTotal}</span>
                            </td>
                            <td className="px-4 py-4 text-center text-zinc-400 font-mono">
                              {wins}-{losses}-{pushes}
                            </td>
                            <td className="px-4 py-4 text-center text-zinc-300 font-mono">
                              {winPct}
                            </td>
                            {showTiebreakerCol && (
                              <td className="px-6 py-4 text-center text-amber-500 font-mono font-bold">
                                {(() => {
                                  if (leaderboardView === 'week') {
                                    const weekTbMatchup = getWeekTiebreakerMatchup(selectedCampaign, matchups);
                                    if (!weekTbMatchup) return '-';
                                    const tbPick = participant.picks?.find((p: any) => p.matchupId === weekTbMatchup.id && p.tiebreakerTotal !== undefined && p.tiebreakerTotal !== null);
                                    const isFinal = weekTbMatchup.status === 'STATUS_FINAL';
                                    if (isFinal) {
                                      if (!tbPick) return 100;
                                      const actualTotal = Number(weekTbMatchup.homeScore ?? weekTbMatchup.homeTeam?.score ?? 0) + Number(weekTbMatchup.awayScore ?? weekTbMatchup.awayTeam?.score ?? 0);
                                      return Math.abs(tbPick.tiebreakerTotal - actualTotal);
                                    } else {
                                      if (!tbPick) return '-';
                                      const isLocked = isMatchupLocked(weekTbMatchup);
                                      const isSelf = participant.uid === user?.uid;
                                      if (isLocked || isSelf) return tbPick.tiebreakerTotal;
                                      return <span title="Hidden until kickoff" className="flex items-center justify-center opacity-50"><Lock className="w-4 h-4 inline" /></span>;
                                    }
                                  } else {
                                    return participant.tbDisplay !== undefined ? participant.tbDisplay : '-';
                                  }
                                })()}
                              </td>
                            )}
                            <td className="px-6 py-4">
                        <div className="flex gap-2 items-center flex-wrap">
                          {participant.picks && participant.picks.filter((p: any) => p.week === undefined || p.week === null || Number(p.week) === Number(selectedWeek)).map((pick: any) => {
                            const teamId = pick?.pick?.teamId || pick?.pick?.id || pick?.pick?.name || (typeof pick?.pick === 'string' ? pick.pick : null) || pick?.teamId || '';
                            if (!teamId) return null;

                            const pIdStr = String(pick.matchupId || '');
                            const pRawId = pIdStr.includes('_') ? pIdStr.split('_').pop() : pIdStr;
                            const targetWeek = pick.week !== undefined && pick.week !== null ? Number(pick.week) : Number(selectedWeek);

                            const matchCheck = (m: any) => {
                              if (!m) return false;
                              if (m.id === pick.matchupId || String(m.id) === pIdStr) return true;
                              const mWeek = m.week !== undefined && m.week !== null ? Number(m.week) : null;
                              if (mWeek !== null && targetWeek !== null && mWeek !== targetWeek) return false;
                              if (m.gameId !== undefined && m.gameId !== null && (String(m.gameId) === pick.matchupId || String(m.gameId) === pIdStr)) return true;
                              const mIdStr = String(m.id || '');
                              const mRawId = mIdStr.includes('_') ? mIdStr.split('_').pop() : mIdStr;
                              if (pRawId && mRawId && pRawId === mRawId) return true;
                              if (m.gameId !== undefined && m.gameId !== null && pRawId === String(m.gameId)) return true;
                              // Fallback match by team in matchup
                              if (m.type !== 'OVER_UNDER' && (isTeamMatch(teamId, m.homeTeam) || isTeamMatch(teamId, m.awayTeam))) {
                                return true;
                              }
                              return false;
                            };

                            let matchup = matchups.find(matchCheck);
                            if (!matchup && allCampaignMatchups.length > 0) {
                              matchup = allCampaignMatchups.find(matchCheck);
                            }

                            const isMyPick = participant.uid === user?.uid;
                            const nowMs = Date.now();
                            const pickStartTime = typeof pick.startTime === 'number' && pick.startTime > 0 ? pick.startTime : 0;
                            const isTimeStarted = pickStartTime > 0 && nowMs >= pickStartTime;
                            const isGameStarted = matchup
                              ? isMatchupLocked(matchup)
                              : (isTimeStarted || (pick.gameStatus && pick.gameStatus !== 'STATUS_SCHEDULED') || (pick.status && pick.status !== 'PENDING'));
                            const isRevealed = pick.isRevealed === true || isGameStarted;

                            if (!isRevealed && !isMyPick) {
                                return (
                                  <div key={pick.id || pick.matchupId || teamId} className="w-8 h-8 rounded-full border-2 border-zinc-600 overflow-hidden bg-zinc-800 flex items-center justify-center flex-shrink-0" title="Pick Hidden (Game not started)">
                                    <HelpCircle className="w-4 h-4 text-zinc-400" />
                                  </div>
                                );
                            }

                            let imageUrl = pick.teamImage || '';
                            let altText = pick.teamName || teamId;

                            if (matchup) {
                                if (matchup.type === 'OVER_UNDER') {
                                    imageUrl = teamId === 'OVER' ? '/images/over.png' : '/images/under.png';
                                    altText = teamId;
                                } else {
                                    const homeId = matchup.homeTeam?.id !== undefined && matchup.homeTeam?.id !== null ? String(matchup.homeTeam.id) : '';
                                    const awayId = matchup.awayTeam?.id !== undefined && matchup.awayTeam?.id !== null ? String(matchup.awayTeam.id) : '';
                                    const isExactHomeId = homeId && String(teamId) === homeId;
                                    const isExactAwayId = awayId && String(teamId) === awayId;

                                    if (isExactHomeId && !isExactAwayId) {
                                      imageUrl = matchup.homeTeam?.image || imageUrl;
                                      altText = matchup.homeTeam?.name || matchup.homeTeam?.shortName || altText;
                                    } else if (isExactAwayId && !isExactHomeId) {
                                      imageUrl = matchup.awayTeam?.image || imageUrl;
                                      altText = matchup.awayTeam?.name || matchup.awayTeam?.shortName || altText;
                                    } else {
                                      const isHome = isTeamMatch(teamId, matchup.homeTeam);
                                      const isAway = isTeamMatch(teamId, matchup.awayTeam);
                                      if (isHome && !isAway) {
                                        imageUrl = matchup.homeTeam?.image || imageUrl;
                                        altText = matchup.homeTeam?.name || matchup.homeTeam?.shortName || altText;
                                      } else if (isAway && !isHome) {
                                        imageUrl = matchup.awayTeam?.image || imageUrl;
                                        altText = matchup.awayTeam?.name || matchup.awayTeam?.shortName || altText;
                                      } else if (isHome) {
                                        imageUrl = matchup.homeTeam?.image || imageUrl;
                                        altText = matchup.homeTeam?.name || matchup.homeTeam?.shortName || altText;
                                      } else if (isAway) {
                                        imageUrl = matchup.awayTeam?.image || imageUrl;
                                        altText = matchup.awayTeam?.name || matchup.awayTeam?.shortName || altText;
                                      }
                                    }
                                }
                            }

                            // Clean display label if imageUrl is still missing
                            const displayLabel = altText ? (altText.length > 4 ? altText.slice(0, 3).toUpperCase() : altText.toUpperCase()) : teamId.slice(0, 3).toUpperCase();

                            let borderColorClass = 'border-zinc-500';
                            if (pick.status === 'WIN') borderColorClass = 'border-green-500';
                            else if (pick.status === 'LOSS') borderColorClass = 'border-red-500';

                            const confidenceVal = pick.confidence !== undefined && pick.confidence !== null ? pick.confidence : null;

                            return (
                              <div
                                key={pick.id || pick.matchupId || teamId}
                                className={`relative w-8 h-8 rounded-full border-2 bg-zinc-800 flex-shrink-0 ${borderColorClass}`}
                                title={`${altText}${confidenceVal ? ` (${confidenceVal} pts)` : ''} - ${pick.status}`}
                              >
                                <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                                  {imageUrl ? (
                                    <FirebaseImage src={imageUrl} alt={altText} className="w-full h-full object-contain p-0.5" />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center text-[10px] font-bold text-zinc-300">
                                      {displayLabel}
                                    </div>
                                  )}
                                </div>
                                {confidenceVal !== null && (
                                  <div
                                    className="absolute -bottom-1 -right-1 min-w-[15px] h-[15px] px-0.5 rounded-full text-[9px] font-black text-black flex items-center justify-center shadow-md leading-none border border-black/40"
                                    style={{ backgroundColor: primaryColor }}
                                  >
                                    {confidenceVal}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                            </td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </>
                  );
                })()}
              </table>
            </div>
          )}
        </div>
      )}
      </>
      )}

      {/* Participant Ballot Inspection Modal */}
      {selectedBallotParticipant && (
        <ParticipantBallotModal
          isOpen={!!selectedBallotParticipant}
          onClose={() => setSelectedBallotParticipant(null)}
          participant={selectedBallotParticipant}
          matchups={matchups}
          allCampaignMatchups={allCampaignMatchups}
          week={selectedWeek}
          format={selectedCampaign?.format}
          primaryColor={primaryColor}
        />
      )}
    </div>
  );
}
