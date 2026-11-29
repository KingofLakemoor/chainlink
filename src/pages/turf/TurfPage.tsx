import { FirebaseImage } from '../../components/ui/FirebaseImage';
import React, { useState, useEffect } from 'react';
import { Clock, Trophy, Lock, X } from 'lucide-react';
import { GiHorseHead } from 'react-icons/gi';
import { collection, query, where, getDocs, orderBy, limit, doc, setDoc } from 'firebase/firestore';
import { db, auth } from '../../lib/firebase';
import { MatchupCard } from '../../components/ui/MatchupCard';
import { handleFirestoreError, OperationType } from '../../lib/firebase-error';
import { getSponsorsCached } from '../../lib/firestore-cache';
import { useAuth } from '../../lib/auth-context';
import { isTeamMatch } from '../../lib/teamUtils';
import { isMatchupLocked, getMatchupStartTime } from '../../utils/matchupUtils';

interface TurfSegmentTheme {
  primaryColor?: string;
  logoUrl?: string;
  sponsorName?: string;
  sponsorUrl?: string;
}

interface TurfLeaderboardPick {
  id: string;
  name?: string;
  sport?: string;
  status: 'PENDING' | 'WIN' | 'LOSS' | 'PUSH' | 'EMPTY' | 'CANCELLED';
  score?: number;
  isLocked?: boolean;
  startTime?: number;
}

interface TurfLeaderboardEntry {
  userId: string;
  username: string;
  avatarUrl: string;
  picks: TurfLeaderboardPick[];
  score: number;
  potentialScore: number;
  hasLoss: boolean;
}

interface TurfPick {
  id: string;
  name: string;
  sport: string;
  startTime?: string;
  score?: number;
}

export default function TurfPage() {
  const { user, profile } = useAuth();
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>(null);
  const [segmentName, setSegmentName] = useState<string>('');
  const [isLoadingSegment, setIsLoadingSegment] = useState(true);
  const [startTime, setStartTime] = useState<string>('');
  const [endTime, setEndTime] = useState<string>('');
  const [allowedSports, setAllowedSports] = useState<string[]>([]);
  const [theme, setTheme] = useState<TurfSegmentTheme>({});
  const [legsCount, setLegsCount] = useState<number>(5);
  const [picks, setPicks] = useState<(TurfPick | null)[]>([null, null, null, null, null]);
  const [timeLeft, setTimeLeft] = useState<{ days: number; hours: number; minutes: number; seconds: number } | null>(null);
  const [segmentCost, setSegmentCost] = useState(10);
  const [savedPicksCount, setSavedPicksCount] = useState(0);
  const [hasLoss, setHasLoss] = useState(false);

  const [leaderboardData, setLeaderboardData] = useState<TurfLeaderboardEntry[]>([]);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [isSelectingPick, setIsSelectingPick] = useState(false);
  const [allMatchups, setAllMatchups] = useState<any[]>([]);
  const [sponsors, setSponsors] = useState<any[]>([]);
  const [fallbackMatchups, setFallbackMatchups] = useState<any[]>([]);

  useEffect(() => {
    getSponsorsCached().then((activeSponsors) => {
      setSponsors(activeSponsors);
    }).catch((error) => {
      console.warn("Sponsors list is currently unavailable:", error);
      setSponsors([]);
    });
  }, []);

  useEffect(() => {
    const fetchActiveSegment = async () => {
      try {
        const now = new Date();
        const twelveHoursAgo = new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString();
        const segmentsRef = collection(db, 'link4Segments');

        const q = query(
          segmentsRef,
          where('endTime', '>', twelveHoursAgo),
          orderBy('endTime', 'asc')
        );

        const querySnapshot = await getDocs(q);

        if (!querySnapshot.empty) {
          // Find the active segment dedicated to horse racing
          const validDoc = querySnapshot.docs.find(d => {
            const seg = d.data();
            const allowed = Array.isArray(seg.allowedSports) ? seg.allowedSports : [];
            return allowed.includes('HORSE_RACING') || allowed.includes('HORSE') || (seg.name || '').toLowerCase().includes('turf');
          });

          if (validDoc) {
            const activeDoc = validDoc;
            const activeSegment = activeDoc.data();

            setActiveSegmentId(activeDoc.id);
            if (activeSegment.name) setSegmentName(activeSegment.name);
            const segLegs = activeSegment.legsCount && activeSegment.legsCount >= 3 ? activeSegment.legsCount : 5;
            setLegsCount(segLegs);
            setPicks(new Array(segLegs).fill(null));
            if (activeSegment.startTime) setStartTime(activeSegment.startTime);
            if (activeSegment.endTime) setEndTime(activeSegment.endTime);
            if (activeSegment.allowedSports) setAllowedSports(activeSegment.allowedSports);
            if (activeSegment.theme) setTheme(activeSegment.theme);
            if (activeSegment.cost !== undefined) setSegmentCost(activeSegment.cost);
          }
        }
      } catch (error) {
        console.error('Error fetching active Turf segment:', error);
      } finally {
        setIsLoadingSegment(false);
      }
    };
    fetchActiveSegment();
  }, []);

  useEffect(() => {
    if (!activeSegmentId) return;

    let timer: any = null;

    const fetchMatchups = async () => {
      try {
        const res = await fetch(`/api/link4/matchups/${activeSegmentId}`);
        if (res.ok) {
          const data = await res.json();
          if (data.success && data.matchups) {
            setAllMatchups(data.matchups);
          }
        }
      } catch (e) {
        console.error("Error fetching turf matchups via REST API", e);
      }
    };

    fetchMatchups();

    timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchMatchups();
      }
    }, 30 * 1000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchMatchups();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      if (timer) clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activeSegmentId]);

  useEffect(() => {
    if (!user || !activeSegmentId) return;

    const fetchUserPicks = async () => {
      try {
        let pickData = null;
        try {
          const q = query(collection(db, 'link4Picks'), where('segmentId', '==', activeSegmentId), where('userId', '==', user.uid));
          const snap = await getDocs(q);
          if (!snap.empty) {
            pickData = snap.docs[0].data();
          }
        } catch (fbErr) {
          console.warn("Primary link4Picks fetch failed", fbErr);
          try {
            const res = await fetch(`/api/link4/picks/${activeSegmentId}`);
            if (res.ok) {
              const data = await res.json();
              if (data.success && data.picks) {
                 const myPick = data.picks.find((p: any) => p.userId === user.uid);
                 if (myPick) pickData = myPick;
              }
            }
          } catch(apiErr) {
            console.error("API fallback failed for turf picks", apiErr);
          }
        }
        
        if (pickData) {
          const data = pickData;
          if (data.picks) {
             const userPicks = Array.isArray(data.picks) ? data.picks : Object.values(data.picks);

             if (data.hasLoss) {
               setHasLoss(true);
             }

             const paddedPicks = [...userPicks];
             while (paddedPicks.length < legsCount) paddedPicks.push(null);

             setPicks(paddedPicks as (TurfPick | null)[]);
             setSavedPicksCount(userPicks.length);
             if (userPicks.length >= legsCount) {
                setHasSubmitted(true);
             }
          }
        }
      } catch (error) {
        console.error("Error fetching user Turf picks:", error);
      }
    };
    fetchUserPicks();
  }, [user, activeSegmentId, legsCount]);

  useEffect(() => {
    if (!activeSegmentId || !user) return;

    const fetchLeaderboard = async () => {
      try {
        let docs: any[] = [];
        try {
          const q = query(collection(db, 'link4Picks'), where('segmentId', '==', activeSegmentId));
          const snap = await getDocs(q);
          docs = snap.docs.map(doc => doc.data());
        } catch (fbErr) {
          console.warn("Primary link4Picks query failed for Turf leaderboard", fbErr);
          try {
            const res = await fetch(`/api/link4/picks/${activeSegmentId}`);
            if (res.ok) {
              const data = await res.json();
              if (data.success && data.picks) {
                docs = data.picks;
              }
            }
          } catch (apiErr) {
            console.error("API fallback also failed for Turf leaderboard", apiErr);
          }
        }

        const userIds = Array.from(new Set(docs.map((d: any) => d.userId))).filter(Boolean);
        const profilesMap: Record<string, any> = {};

        if (userIds.length > 0) {
           for (let i = 0; i < userIds.length; i += 10) {
              const chunk = userIds.slice(i, i + 10);
              const qUsers = query(collection(db, 'users'), where('__name__', 'in', chunk));
              const usersSnap = await getDocs(qUsers);
              usersSnap.forEach(u => {
                 profilesMap[u.id] = u.data();
              });
           }
        }

        const allPicksMatchupIds = new Set<string>();
        docs.forEach((userPickData: any) => {
           const uPicks = Array.isArray(userPickData.picks) ? userPickData.picks : Object.values(userPickData.picks || {});
           uPicks.forEach((p: any) => {
              if (p?.id) {
                 allPicksMatchupIds.add(p.id.replace('pick-', ''));
              }
           });
        });

        const missingMatchupIds = Array.from(allPicksMatchupIds).filter(
           id => !allMatchups.some(m => m.gameId === id)
        );

        const loadedFallbacks: any[] = [];
        if (missingMatchupIds.length > 0) {
           for (let i = 0; i < missingMatchupIds.length; i += 10) {
              const chunk = missingMatchupIds.slice(i, i + 10);
              try {
                const qMissing = query(collection(db, 'matchups'), where('gameId', 'in', chunk));
                const missingSnap = await getDocs(qMissing);
                missingSnap.forEach(mDoc => loadedFallbacks.push(mDoc.data()));
              } catch (e) {
                console.warn("Failed fetching fallback matchups:", e);
              }
           }
           setFallbackMatchups(loadedFallbacks);
        }

        const leaderboardEntries: TurfLeaderboardEntry[] = [];

        for (const userPickData of docs) {
           const rawPicks = Array.isArray(userPickData.picks) ? userPickData.picks : Object.values(userPickData.picks || {});
           let score = 0;
           let potentialScore = 0;
           let hasLoss = false;

           const processedPicks: TurfLeaderboardPick[] = rawPicks.map((pick: any) => {
              let status: 'PENDING' | 'WIN' | 'LOSS' | 'PUSH' | 'EMPTY' | 'CANCELLED' = 'PENDING';
              let pickScore = pick.score !== undefined && pick.score !== null ? pick.score : 0;
              let isLocked = false;
              let startTimeMs = 0;

              const pickMatchup = allMatchups.find(m => m.gameId === pick.id.replace('pick-', '')) || loadedFallbacks.find(m => m.gameId === pick.id.replace('pick-', ''));

              if (pickMatchup) {
                 isLocked = isMatchupLocked(pickMatchup.status, pickMatchup.startTime);
                 startTimeMs = getMatchupStartTime(pickMatchup.startTime);

                 if (pickMatchup.status === 'STATUS_FINAL' || pickMatchup.status === 'FINAL') {
                    if (pickMatchup.winnerId) {
                       if (pickMatchup.winnerId === 'PUSH' || pickMatchup.winnerId === 'TIE') {
                          status = 'PUSH';
                       } else if (pick.id === pickMatchup.winnerId || pick.name === pickMatchup.winnerId) {
                          status = 'WIN';
                       } else {
                          const pickedHome = isTeamMatch(pick.name, pickMatchup.homeTeam);
                          const homeWon = pickMatchup.winnerId === pickMatchup.homeTeam?.id || pickMatchup.winnerId === pickMatchup.homeTeam?.name;
                          const awayWon = pickMatchup.winnerId === pickMatchup.awayTeam?.id || pickMatchup.winnerId === pickMatchup.awayTeam?.name;

                          if (pickedHome && homeWon) status = 'WIN';
                          else if (!pickedHome && awayWon) status = 'WIN';
                          else status = 'LOSS';
                       }
                    }
                 } else if (pickMatchup.status === 'STATUS_IN_PROGRESS' || isLocked) {
                    status = 'PENDING';
                 }
              }

              if (pick.status && pick.status !== 'PENDING') {
                 status = pick.status;
              }

              if (status === 'LOSS') {
                 hasLoss = true;
              }

              if (status === 'WIN') {
                 if (pickScore !== 0) {
                    score += pickScore;
                 } else if (pickMatchup) {
                    const pickedHome = isTeamMatch(pick.name, pickMatchup.homeTeam);
                    let ml = pickedHome ? pickMatchup.metadata?.mlHome : pickMatchup.metadata?.mlAway;
                    if (typeof ml === 'string') ml = parseFloat(ml);
                    if (ml !== undefined && ml !== null && !isNaN(ml)) {
                       score += ml;
                       pickScore = ml;
                    }
                 }
              }

              return {
                 id: pick.id,
                 name: pick.name,
                 sport: pick.sport,
                 status,
                 score: pickScore,
                 isLocked,
                 startTime: startTimeMs
              };
           });

           while (processedPicks.length < legsCount) processedPicks.push({ status: 'EMPTY' } as any);

           processedPicks.forEach((pick: any) => {
              if (pick.status === 'PENDING') {
                 if (pick.score !== undefined && pick.score !== null && pick.score !== 0) {
                    potentialScore += pick.score;
                 } else {
                    const pickMatchup = allMatchups.find(m => m.gameId === pick.id.replace('pick-', '')) || loadedFallbacks.find(m => m.gameId === pick.id.replace('pick-', ''));
                    if (pickMatchup) {
                       const pickedHome = isTeamMatch(pick.name, pickMatchup.homeTeam);
                       let ml = pickedHome ? pickMatchup.metadata?.mlHome : pickMatchup.metadata?.mlAway;
                       if (typeof ml === 'string') ml = parseFloat(ml);
                       if (ml !== undefined && ml !== null && !isNaN(ml)) {
                          potentialScore += ml;
                       }
                    }
                 }
              }
           });

           if (hasLoss) {
              processedPicks.forEach((p: any) => {
                 if (p.status === 'PENDING') p.status = 'CANCELLED';
              });
              score = -99999;
           }

           const userProfile = profilesMap[userPickData.userId];

           leaderboardEntries.push({
              userId: userPickData.userId,
              username: userProfile?.username || userProfile?.name || userPickData.username || 'Anonymous',
              avatarUrl: userProfile?.image || userPickData.avatarUrl || `https://api.dicebear.com/7.x/avataaars/svg?seed=${userPickData.userId}`,
              picks: processedPicks,
              score,
              potentialScore: hasLoss ? -99999 : score + potentialScore,
              hasLoss
           });
        }

        leaderboardEntries.sort((a, b) => {
           if (a.hasLoss && !b.hasLoss) return 1;
           if (!a.hasLoss && b.hasLoss) return -1;
           return b.score - a.score;
        });
        setLeaderboardData(leaderboardEntries);
      } catch (error) {
        handleFirestoreError(error as any, OperationType.LIST, `turfPicks/${activeSegmentId}`);
      }
    };
    fetchLeaderboard();
  }, [activeSegmentId, allMatchups, user, legsCount]);

  useEffect(() => {
    if (!endTime) return;

    const calculateTimeLeft = () => {
      const difference = new Date(endTime).getTime() - new Date().getTime();
      if (difference > 0 && !isNaN(difference)) {
        setTimeLeft({
          days: Math.floor(difference / (1000 * 60 * 60 * 24)),
          hours: Math.floor((difference / (1000 * 60 * 60)) % 24),
          minutes: Math.floor((difference / 1000 / 60) % 60),
          seconds: Math.floor((difference / 1000) % 60),
        });
      } else {
        setTimeLeft(null);
      }
    };

    calculateTimeLeft();
    const timer = setInterval(calculateTimeLeft, 1000);
    return () => clearInterval(timer);
  }, [endTime]);

  const clearPicks = () => {
    if (hasSubmitted || hasLoss) return;
    const newPicks = [...picks];
    for (let i = savedPicksCount; i < legsCount; i++) {
        newPicks[i] = null;
    }
    setPicks(newPicks);
  };

  const nextPickIndex = picks.findIndex(p => p === null);
  const unsavedPicksCount = picks.filter(p => p !== null).length - savedPicksCount;

  const handleSlotClick = (index: number) => {
    if (hasLoss) return;
    if (index === nextPickIndex) {
      setIsSelectingPick(true);
    }
  };

  const handleMakePick = async (matchup: any, team: any) => {
    if (nextPickIndex === -1 || nextPickIndex >= legsCount) return;

    const isHome = isTeamMatch(team.name, matchup.homeTeam);
    let moneyline = isHome ? matchup.metadata?.mlHome : matchup.metadata?.mlAway;
    if (typeof moneyline === 'string') moneyline = parseFloat(moneyline);
    if (moneyline === undefined || moneyline === null || isNaN(moneyline)) {
      moneyline = 100;
    }

    const newPick: TurfPick = {
      id: `pick-${matchup.gameId}`,
      name: team.name,
      sport: matchup.league || 'HORSE_RACING',
      startTime: matchup.startTime,
      score: moneyline
    };

    const newPicks = [...picks];
    newPicks[nextPickIndex] = newPick;
    setPicks(newPicks);
    setIsSelectingPick(false);
  };

  const handleSaveDraft = async () => {
    if (!user || !activeSegmentId) return;

    const currentPicksToSave = picks.filter(p => p !== null) as TurfPick[];
    if (currentPicksToSave.length === savedPicksCount) return;

    setIsSubmitting(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/link4/picks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          segmentId: activeSegmentId,
          picks: currentPicksToSave
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to submit pick');
      }

      setSavedPicksCount(currentPicksToSave.length);
      if (currentPicksToSave.length >= legsCount) {
        setHasSubmitted(true);
      }
    } catch (err: any) {
      console.error(err);
      alert('Failed to save pick: ' + (err.message || String(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  const normalizedMatchups = allMatchups.map(m => ({
    ...m,
    metadata: {
      ...(m.metadata || {}),
      mlHome: (m.metadata?.mlHome !== undefined && m.metadata?.mlHome !== null) ? m.metadata.mlHome : 200,
      mlAway: (m.metadata?.mlAway !== undefined && m.metadata?.mlAway !== null) ? m.metadata.mlAway : -150,
    }
  }));

  const availableMatchups = normalizedMatchups.filter(m => {
    if (m.link4Excluded) return false;
    const statusStr = String(m.status || '');
    if (statusStr !== 'STATUS_SCHEDULED' && statusStr !== 'SCHEDULED') return false;
    
    const now = Date.now();
    const gameStartMs = getMatchupStartTime(m.startTime);
    if (gameStartMs > 0 && gameStartMs <= now) return false;

    // Strict chronological order: pick must start strictly after any previously selected races
    if (nextPickIndex > 0) {
      for (let i = 0; i < nextPickIndex; i++) {
        const prevPick = picks[i];
        if (prevPick?.startTime) {
          const prevTime = getMatchupStartTime(prevPick.startTime);
          if (prevTime > 0 && gameStartMs > 0 && gameStartMs <= prevTime) {
            return false;
          }
        }
      }
    }

    return true;
  }).sort((a, b) => {
    const timeA = getMatchupStartTime(a.startTime);
    const timeB = getMatchupStartTime(b.startTime);
    return timeA - timeB;
  });

  if (isLoadingSegment) {
    return (
      <div className="flex-1 p-6 md:p-8 w-full pt-20 md:pt-8 flex items-center justify-center">
        <div className="text-amber-500 font-bold text-xl animate-pulse flex items-center gap-2">
          <GiHorseHead className="w-6 h-6 animate-spin" />
          Loading Turf...
        </div>
      </div>
    );
  }

  if (!activeSegmentId) {
    return (
      <div className="flex-1 p-6 md:p-8 w-full pt-20 md:pt-8 flex items-center justify-center">
        <div className="bg-[#1a1a1a] border border-[#27272a] rounded-xl p-8 max-w-md w-full text-center">
          <GiHorseHead className="w-12 h-12 mx-auto mb-4 text-amber-500" />
          <h2 className="text-2xl font-bold text-white mb-2 uppercase tracking-tight">Turf Challenge</h2>
          <p className="text-zinc-400 font-medium">Next Turf Pick 5 / 6 coming soon</p>
        </div>
      </div>
    );
  }

  const gameTitle = `Turf Pick ${legsCount}`;
  const gameDescription = `Pick the winner across ${legsCount} featured races! Turf Pick ${legsCount} is an open horse racing challenge. Submit your contenders race-by-race in chronological order. If your horse scratches, your leg pushes! Entry fee: ${segmentCost} links.`;

  return (
    <div className="flex-1 p-6 md:p-8 w-full pt-20 md:pt-8 overflow-hidden">
      <div className="mb-8 max-w-5xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl md:text-4xl font-display font-black text-white mb-2 uppercase tracking-tight flex items-center gap-3">
            {theme.logoUrl ? (
              <FirebaseImage src={theme.logoUrl} alt={`${gameTitle} Logo`} className="w-10 h-10 object-contain" loading="lazy" />
            ) : (
              <GiHorseHead className="w-8 h-8 text-amber-400" />
            )}
            {gameTitle}
          </h1>
          <p className="text-zinc-400 text-lg">
            {gameDescription}
            {theme.sponsorName && (
              <span className="block mt-1 text-sm text-zinc-500">
                Sponsored by:{" "}
                {theme.sponsorUrl ? (
                  <a
                    href={theme.sponsorUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:underline font-medium"
                    style={{ color: theme.primaryColor || '#f59e0b' }}
                  >
                    {theme.sponsorName}
                  </a>
                ) : (
                  <span className="font-medium" style={{ color: theme.primaryColor || '#f59e0b' }}>
                    {theme.sponsorName}
                  </span>
                )}
              </span>
            )}
          </p>
        </div>

        {timeLeft && (
          <div className="flex items-center gap-2 bg-[#1a1a1a] border border-[#27272a] px-4 py-2 rounded-xl text-zinc-300">
            <Clock className="w-5 h-5 text-amber-400" />
            <div className="flex gap-1 font-mono text-sm">
              <span>{String(timeLeft.days).padStart(2, '0')}d</span>:
              <span>{String(timeLeft.hours).padStart(2, '0')}h</span>:
              <span>{String(timeLeft.minutes).padStart(2, '0')}m</span>:
              <span className="text-amber-400">{String(timeLeft.seconds).padStart(2, '0')}s</span>
            </div>
          </div>
        )}
      </div>

      <div className="max-w-5xl mx-auto space-y-8">
        {/* Race Boxes */}
        <div className="bg-[#1a1a1a] border border-[#27272a] rounded-xl p-6 md:p-8">
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <GiHorseHead className="w-5 h-5 text-amber-400" />
              Your {legsCount} Picks
            </h2>
            <div className="flex gap-2">
              <button
                onClick={clearPicks}
                className="px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-500 text-sm font-medium rounded-lg transition-colors"
              >
                Clear
              </button>
            </div>
          </div>

          <div className={`grid grid-cols-1 ${legsCount === 6 ? 'md:grid-cols-6' : 'md:grid-cols-5'} gap-4`}>
            {picks.map((pick, index) => {
              const isActive = index === nextPickIndex;
              const isLocked = index > nextPickIndex && nextPickIndex !== -1;
              const isFilled = pick !== null;

              const myEntry = leaderboardData.find(entry => entry.userId === user?.uid);
              const processedPick = pick ? myEntry?.picks.find(p => p.id === pick.id) : null;
              const processedStatus = processedPick?.status || 'PENDING';
              let pickScore = processedPick?.score;
              if (pickScore === undefined || pickScore === 0) {
                 pickScore = pick?.score;
              }
              pickScore = pickScore || 0;

              const isWin = processedStatus === 'WIN';
              const isLoss = processedStatus === 'LOSS';
              const isPush = processedStatus === 'PUSH';
              const isCancelled = processedStatus === 'CANCELLED';

              let borderClass = '';
              let bgClass = '';
              let textClass = 'text-white';
              let sportBgClass = 'bg-zinc-800';
              let sportTextClass = 'text-zinc-300';
              let numBgClass = 'bg-zinc-800';
              let numTextClass = 'text-zinc-600';

              if (isFilled) {
                if (isWin) {
                  borderClass = 'border-green-500/50';
                  bgClass = 'bg-green-500/10';
                  textClass = 'text-green-400';
                  sportBgClass = 'bg-green-500/20';
                  sportTextClass = 'text-green-400';
                  numBgClass = 'bg-green-500/20';
                  numTextClass = 'text-green-500';
                } else if (isLoss) {
                  borderClass = 'border-red-500/50';
                  bgClass = 'bg-red-500/10';
                  textClass = 'text-red-400';
                  sportBgClass = 'bg-red-500/20';
                  sportTextClass = 'text-red-400';
                  numBgClass = 'bg-red-500/20';
                  numTextClass = 'text-red-500';
                } else if (isPush) {
                  borderClass = 'border-zinc-500/50';
                  bgClass = 'bg-zinc-500/10';
                  textClass = 'text-zinc-400';
                  sportBgClass = 'bg-zinc-500/20';
                  sportTextClass = 'text-zinc-400';
                  numBgClass = 'bg-zinc-500/20';
                  numTextClass = 'text-zinc-500';
                } else if (isCancelled) {
                  borderClass = 'border-zinc-700/50';
                  bgClass = 'bg-zinc-800/20';
                  textClass = 'text-zinc-600 line-through';
                  sportBgClass = 'bg-zinc-800/40';
                  sportTextClass = 'text-zinc-600';
                  numBgClass = 'bg-zinc-800/40';
                  numTextClass = 'text-zinc-700';
                } else {
                  borderClass = 'border-amber-500/50';
                  bgClass = 'bg-amber-500/5';
                  textClass = 'text-amber-300';
                  sportBgClass = 'bg-amber-500/20';
                  sportTextClass = 'text-amber-400';
                  numBgClass = 'bg-amber-500/20';
                  numTextClass = 'text-amber-400';
                }
              }

              return (
                <div key={index} className="flex flex-col gap-2">
                  <div
                    onClick={() => handleSlotClick(index)}
                    className={`relative h-44 rounded-xl border-2 flex flex-col items-center justify-center p-4 transition-all duration-300 ${
                      isActive && !hasLoss
                        ? 'border-amber-500/80 bg-amber-500/10 cursor-pointer shadow-[0_0_20px_rgba(245,158,11,0.15)] ring-2 ring-amber-500/20'
                        : isFilled
                        ? `${borderClass} ${bgClass} cursor-pointer`
                        : isLocked || hasLoss
                        ? 'border-[#27272a] bg-[#121212] opacity-40 cursor-not-allowed'
                        : 'border-[#27272a] bg-[#121212] opacity-40 cursor-pointer hover:border-zinc-700'
                    }`}
                  >
                    <div className="absolute top-3 left-3 flex items-center gap-1.5">
                      <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-black ${
                        isFilled ? numBgClass : 'bg-zinc-800 text-zinc-500'
                      } ${isFilled ? numTextClass : ''}`}>
                        {index + 1}
                      </span>
                    </div>

                    {isFilled && pick ? (
                      <div className="text-center w-full px-2 flex flex-col items-center justify-center h-full pt-4">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider mb-2 ${sportBgClass} ${sportTextClass}`}>
                          {pick.sport}
                        </span>
                        <p className={`font-black text-sm tracking-tight line-clamp-2 leading-tight ${textClass}`}>
                          {pick.name}
                        </p>
                        <div className="mt-2 flex items-center gap-1 text-[11px] font-bold">
                          {isWin && <span className="text-green-400">WON ({pickScore > 0 ? `+${pickScore}` : pickScore})</span>}
                          {isLoss && <span className="text-red-400">LOST</span>}
                          {isPush && <span className="text-zinc-400">PUSH (SCRATCH)</span>}
                          {isCancelled && <span className="text-zinc-600">CANCELLED</span>}
                          {!isWin && !isLoss && !isPush && !isCancelled && (
                            <span className="text-amber-400/90 font-mono">
                              {pickScore > 0 ? `+${pickScore}` : pickScore}
                            </span>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center justify-center text-center">
                        {isLocked || hasLoss ? (
                          <Lock className="w-6 h-6 text-zinc-600 mb-1" />
                        ) : (
                          <div className={`w-8 h-8 rounded-full flex items-center justify-center mb-1 transition-transform ${
                            isActive ? 'scale-110' : ''
                          }`} style={{ backgroundColor: '#f59e0b20', color: '#f59e0b' }}>
                            <GiHorseHead className="w-5 h-5" />
                          </div>
                        )}
                        <span className={`text-xs font-bold uppercase tracking-wider ${
                          isActive ? 'text-amber-400' : 'text-zinc-500'
                        }`}>
                          {isActive ? 'Select Leg' : `Leg ${index + 1}`}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Inline Pick Selector Drawer */}
                  {index === nextPickIndex && (
                    <div
                      className="col-span-1 md:col-span-5 overflow-hidden transition-all duration-500 ease-in-out"
                      style={{ maxHeight: isSelectingPick ? '5000px' : '0', opacity: isSelectingPick ? 1 : 0 }}
                    >
                      <div className="bg-[#1a1a1a] border border-[#27272a] rounded-xl p-6 md:p-8 mt-2 mb-4">
                        <div className="flex justify-between items-center mb-6">
                          <h2 className="text-xl font-bold text-white flex items-center gap-2">
                            <GiHorseHead className="w-5 h-5 text-amber-400" />
                            Select Leg {nextPickIndex + 1}
                          </h2>
                          <button
                            onClick={() => setIsSelectingPick(false)}
                            className="text-zinc-400 hover:text-white"
                          >
                            Cancel
                          </button>
                        </div>
                        <div className="mb-4 p-3 bg-amber-500/10 border border-amber-500/20 rounded-lg text-amber-500 text-sm flex items-start gap-2">
                          <span className="text-lg leading-none">🏇</span>
                          <span>
                            <strong>Turf Pick {legsCount}:</strong> Pick the winner race-by-race. Races must be picked in chronological order. <strong>If your horse scratches, your pick pushes!</strong>
                          </span>
                        </div>

                        <div className="grid lg:grid-cols-2 gap-5">
                          {availableMatchups.map((m) => (
                            <MatchupCard
                              key={m.gameId}
                              m={m}
                              user={user}
                              profile={profile}
                              pickData={null}
                              hasActivePickAnywhere={false}
                              mCounts={{ total: 0, away: 0, home: 0 }}
                              sponsors={sponsors}
                              onMakePick={handleMakePick}
                              onCancelPick={() => {}}
                              onShareMatchup={() => {}}
                              sharingMatchupId={null}
                              isMyPick={false}
                              isLink4={true}
                            />
                          ))}
                          {availableMatchups.length === 0 && (
                            <div className="col-span-2 text-center py-12 text-zinc-500">
                              <p>No eligible horse races available right now.</p>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {unsavedPicksCount > 0 && !hasSubmitted && (
            <div className="mt-6 flex justify-end">
              <button
                disabled={isSubmitting}
                onClick={handleSaveDraft}
                className="px-6 py-2.5 rounded-lg font-bold text-black transition-all flex items-center gap-2 bg-amber-500 hover:bg-amber-400"
              >
                {isSubmitting ? 'Saving...' : `Lock In Pick ${savedPicksCount + 1}`}
              </button>
            </div>
          )}
        </div>

        {/* Leaderboard Table */}
        <div className="bg-[#1a1a1a] border border-[#27272a] rounded-xl p-6 md:p-8">
          <h2 className="text-xl font-bold text-white mb-6 flex items-center gap-2">
            <Trophy className="w-5 h-5 text-amber-400" />
            Turf Leaderboard
          </h2>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-zinc-400">
              <thead className="text-xs uppercase bg-[#121212] text-zinc-500 border-b border-[#27272a]">
                <tr>
                  <th scope="col" className="px-4 py-3">Rank</th>
                  <th scope="col" className="px-4 py-3">Player</th>
                  <th scope="col" className="px-4 py-3 text-center">Picks ({legsCount})</th>
                  <th scope="col" className="px-4 py-3 text-right">Potential</th>
                  <th scope="col" className="px-4 py-3 text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272a]">
                {leaderboardData.map((entry, index) => {
                  const isCurrentUser = entry.userId === user?.uid;
                  return (
                    <tr
                      key={entry.userId}
                      className={`hover:bg-zinc-800/30 transition-colors ${
                        isCurrentUser ? 'bg-amber-500/5 font-medium' : ''
                      }`}
                    >
                      <td className="px-4 py-4 font-bold text-white">
                        {index + 1}
                      </td>
                      <td className="px-4 py-4 flex items-center gap-3">
                        <img
                          src={entry.avatarUrl}
                          alt={entry.username}
                          className="w-8 h-8 rounded-full border border-zinc-700 bg-zinc-800"
                        />
                        <span className={isCurrentUser ? 'text-amber-400 font-bold' : 'text-zinc-200'}>
                          {entry.username}
                        </span>
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex items-center justify-center gap-1.5">
                          {entry.picks.slice(0, legsCount).map((p, pIdx) => {
                            let dotClass = 'bg-zinc-700';
                            if (p.status === 'WIN') dotClass = 'bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.6)]';
                            else if (p.status === 'LOSS') dotClass = 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.6)]';
                            else if (p.status === 'PUSH') dotClass = 'bg-zinc-400 shadow-[0_0_8px_rgba(161,161,170,0.6)]';
                            else if (p.status === 'CANCELLED') dotClass = 'bg-zinc-900 border border-zinc-700';
                            else if (p.status === 'PENDING') dotClass = 'bg-amber-500/80 animate-pulse';

                            return (
                              <div
                                key={pIdx}
                                className={`w-3.5 h-3.5 rounded-full ${dotClass}`}
                                title={p.name ? `${p.name} (${p.status})` : 'Empty'}
                              />
                            );
                          })}
                        </div>
                      </td>
                      <td className="px-4 py-4 text-right font-mono">
                        {entry.hasLoss ? (
                          <span className="text-zinc-600">--</span>
                        ) : (
                          <span className="text-zinc-400">
                            {entry.potentialScore > 0 ? `+${entry.potentialScore}` : entry.potentialScore}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-4 text-right font-mono font-bold">
                        {entry.hasLoss ? (
                          <span className="text-red-500">OUT</span>
                        ) : (
                          <span className="text-amber-400">
                            {entry.score > 0 ? `+${entry.score}` : entry.score}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {leaderboardData.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-zinc-500">
                      No contenders yet. Be the first to enter Turf!
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
