import { FirebaseImage } from '../../components/ui/FirebaseImage';
import React, { useState, useEffect } from 'react';
import { Grid, Clock, Trophy, Lock, X } from 'lucide-react';
import { GiHorseHead } from 'react-icons/gi';
import { collection, query, where, getDocs, orderBy, limit, doc, setDoc } from 'firebase/firestore';
import { db, auth } from '../../lib/firebase';
import { MatchupCard } from '../../components/ui/MatchupCard';
import { handleFirestoreError, OperationType } from '../../lib/firebase-error';
import { getSponsorsCached } from '../../lib/firestore-cache';
import { useAuth } from '../../lib/auth-context';
import { isTeamMatch } from '../../lib/teamUtils';
import { isMatchupLocked, getMatchupStartTime } from '../../utils/matchupUtils';

interface Link4SegmentTheme {
  primaryColor?: string;
  logoUrl?: string;
  sponsorName?: string;
  sponsorUrl?: string;
}

interface Link4LeaderboardPick {
  id: string;
  name?: string;
  sport?: string;
  status: 'PENDING' | 'WIN' | 'LOSS' | 'PUSH' | 'EMPTY' | 'CANCELLED';
  score?: number;
  isLocked?: boolean;
  startTime?: number;
}

interface Link4LeaderboardEntry {
  userId: string;
  username: string;
  avatarUrl: string;
  picks: Link4LeaderboardPick[];
  score: number;
  potentialScore: number;
  hasLoss: boolean;
}


interface Link4Pick {
  id: string;
  name: string;
  sport: string;
  startTime?: string;
  score?: number;
}

export default function Link4Page() {
  const { user, profile } = useAuth();
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>(null);
  const [segmentName, setSegmentName] = useState<string>('');
  const [isLoadingSegment, setIsLoadingSegment] = useState(true);
  const [startTime, setStartTime] = useState<string>('');
  const [endTime, setEndTime] = useState<string>('');
  const [allowedSports, setAllowedSports] = useState<string[]>([]);
  const [theme, setTheme] = useState<Link4SegmentTheme>({});
  const [legsCount, setLegsCount] = useState<number>(4);
  const [picks, setPicks] = useState<(Link4Pick | null)[]>([null, null, null, null]);
  const [timeLeft, setTimeLeft] = useState<{ days: number; hours: number; minutes: number; seconds: number } | null>(null);
  const [segmentCost, setSegmentCost] = useState(10);
  const [savedPicksCount, setSavedPicksCount] = useState(0);
  const [hasLoss, setHasLoss] = useState(false);

  const [leaderboardData, setLeaderboardData] = useState<Link4LeaderboardEntry[]>([]);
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

    return () => {
    };
  }, []);

  useEffect(() => {
    const fetchActiveSegment = async () => {
      try {
        const now = new Date();
        const twelveHoursAgo = new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString();
        const nowStr = now.toISOString();
        const segmentsRef = collection(db, 'link4Segments');

        const q = query(
          segmentsRef,
          where('endTime', '>', twelveHoursAgo),
          orderBy('endTime', 'asc')
        );

        const querySnapshot = await getDocs(q);

        if (!querySnapshot.empty) {
          // Find the active segment that is NOT horse racing (Turf has its own dedicated page)
          const validDoc = querySnapshot.docs.find(d => {
            const seg = d.data();
            const allowed = Array.isArray(seg.allowedSports) ? seg.allowedSports : [];
            const isHorse = allowed.includes('HORSE_RACING') || allowed.includes('HORSE') || (seg.name || '').toLowerCase().includes('turf');
            return !isHorse;
          });

          if (validDoc) {
            const activeDoc = validDoc;
            const activeSegment = activeDoc.data();

          // Only show it if it has actually started
          // If we want it to be visible before it starts, we could handle 'PENDING' vs 'ACTIVE' state
          // For now, we will just use it if the start time has passed.
          // Otherwise, we could show a "Starts In" countdown, but we'll stick to the current logic for simplicity.
          if (activeSegment.startTime && activeSegment.startTime > nowStr) {
            // It hasn't started yet, we might want to hide picks or show a different countdown
            // We'll leave it as is to keep the countdown to end time, but it's noted.
          }

          setActiveSegmentId(activeDoc.id);
          if (activeSegment.name) setSegmentName(activeSegment.name);
          const segLegs = activeSegment.legsCount && activeSegment.legsCount >= 3 ? activeSegment.legsCount : 4;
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
        console.error('Error fetching active Link4 segment:', error);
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
        console.error("Error fetching link4 matchups via REST API", e);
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

    // Fetch user's picks if they exist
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
            console.error("API fallback failed for picks", apiErr);
          }
        }
        
        if (pickData) {
          const data = pickData;
          //
          if (data.picks) {
             const userPicks = Array.isArray(data.picks) ? data.picks : Object.values(data.picks);

             // Check if user has loss
             if (data.hasLoss) {
               setHasLoss(true);
             }

             // Pad picks up to legsCount
             const paddedPicks = [...userPicks];
             while (paddedPicks.length < legsCount) paddedPicks.push(null);

             setPicks(paddedPicks as (Link4Pick | null)[]);
             setSavedPicksCount(userPicks.length);
             if (userPicks.length >= legsCount) {
                setHasSubmitted(true);
             }
          }
        }
      } catch (error) {
        console.error("Error fetching user Link4 picks:", error);
      }
    };
    fetchUserPicks();
  }, [user, activeSegmentId]);

  useEffect(() => {
    if (!activeSegmentId) return;

    // Listen to all picks for this segment to calculate the leaderboard
    if (!user) return;
    const fetchLeaderboard = async () => {
        try {
            let allUserPicks: any[] = [];
            try {
              const snap = await getDocs(query(collection(db, 'link4Picks'), where('segmentId', '==', activeSegmentId)));
              allUserPicks = snap.docs.map(d => d.data());
            } catch (fbErr) {
              console.warn("Primary link4Picks leaderboard fetch failed", fbErr);
              const res = await fetch(`/api/link4/picks/${activeSegmentId}`);
              if (res.ok) {
                const data = await res.json();
                if (data.success && data.picks) {
                  allUserPicks = data.picks;
                }
              }
            }

        // Wait for allMatchups to be ready
        if (allMatchups.length === 0) return;

        // Fetch user profiles for all picks to get up-to-date usernames and avatars
        const uids = [...new Set(allUserPicks.map(p => p.userId))];
        let profilesMap: Record<string, any> = {};

        if (uids.length > 0) {
           try {
             // Fetch in chunks of 50 if needed, but for now just comma separated
             const chunkedUids = [];
             for (let i = 0; i < uids.length; i += 50) {
               chunkedUids.push(uids.slice(i, i + 50));
             }

             const token = await auth.currentUser?.getIdToken();
             await Promise.all(chunkedUids.map(async (chunk) => {
                const res = await fetch(`/api/users/public?uids=${chunk.join(',')}`, {
                   headers: { 'Authorization': `Bearer ${token}` }
                });
                if (res.ok) {
                   const data = await res.json();
                   data.users.forEach((u: any) => {
                      if (u) profilesMap[u.id] = u;
                   });
                }
             }));
           } catch (e) {
             console.error("Failed to fetch profiles for Link4 leaderboard", e);
           }
        }

        const leaderboardEntries: Link4LeaderboardEntry[] = [];

        for (const userPickData of allUserPicks) {
           let score = 0;
           let potentialScore = 0;
           let hasLoss = userPickData.hasLoss === true;

           const rawPicks = Array.isArray(userPickData.picks) ? userPickData.picks : (userPickData.picks ? Object.values(userPickData.picks) : []);
           const processedPicks = rawPicks.map((pick: any) => {
              const pickMatchup = allMatchups.find(m => m.gameId === pick.id.replace('pick-', '')) || fallbackMatchups.find(m => m.gameId === pick.id.replace('pick-', ''));
              let status = pick.status || 'PENDING';

              const startTimeMs = pick.startTime
                ? getMatchupStartTime(pick.startTime)
                : (pickMatchup ? getMatchupStartTime(pickMatchup.startTime) : 0);

              const now = Date.now();
              const isLocked = pickMatchup ? isMatchupLocked(pickMatchup, now) : (startTimeMs > 0 && now >= startTimeMs);

              // If backend hasn't graded it yet, do a local calculation for display
              if (!pick.status || pick.status === 'PENDING') {
                if (!pickMatchup || pickMatchup.status === 'STATUS_SCHEDULED' || pickMatchup.status === 'STATUS_IN_PROGRESS') {
                   status = 'PENDING';
                } else if (pickMatchup.status === 'STATUS_FINAL') {
                   // Determine win/loss locally to update display instantly before grader runs
                   const homeScore = pickMatchup.homeTeam.score;
                   const awayScore = pickMatchup.awayTeam.score;
                   let won = false;
                   let isPush = false;

                   if (homeScore === awayScore) {
                      isPush = true;
                      status = 'PUSH';
                   } else {
                      const pickedHome = isTeamMatch(pick.name, pickMatchup.homeTeam);
                      if (pickedHome && homeScore > awayScore) won = true;
                      if (!pickedHome && awayScore > homeScore) won = true;
                      status = won ? 'WIN' : 'LOSS';
                   }

                   if (status === 'LOSS') {
                      hasLoss = true;
                   }
                }
              }

              let pickScore = pick.score !== undefined && pick.score !== null && !isNaN(pick.score) ? pick.score : 0;
              if (status === 'WIN') {
                 if (pickScore !== 0) {
                    score += pickScore;
                 } else if (pickMatchup) {
                    // Fallback to recalculating if we still have the matchup locally but grader hasn't set score
                    const pickedHome = isTeamMatch(pick.name, pickMatchup.homeTeam);
                    let ml = pickedHome ? pickMatchup.metadata?.mlHome : pickMatchup.metadata?.mlAway;
                    if (typeof ml === 'string') ml = parseFloat(ml);
                    if (ml !== undefined && ml !== null && !isNaN(ml)) {
                       score += ml;
                       pickScore = ml;
                    }
                 }
              } else if (status === 'PENDING') {
                 if (pickScore !== 0) {
                 } else if (pickMatchup) {
                    const pickedHome = pick.name === pickMatchup.homeTeam.name;
                    let ml = pickedHome ? pickMatchup.metadata?.mlHome : pickMatchup.metadata?.mlAway;
                    if (typeof ml === 'string') ml = parseFloat(ml);
                    if (ml !== undefined && ml !== null && !isNaN(ml)) {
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

           // Pad to 4 for UI
           while (processedPicks.length < 4) processedPicks.push({ status: 'EMPTY' } as any);

           // Calculate potential score by assuming PENDING games are WINs
           processedPicks.forEach((pick: any) => {
              if (pick.status === 'PENDING') {
                 if (pick.score !== undefined && pick.score !== null && pick.score !== 0) {
                    potentialScore += pick.score;
                 } else {
                    const pickMatchup = allMatchups.find(m => m.gameId === pick.id.replace('pick-', '')) || fallbackMatchups.find(m => m.gameId === pick.id.replace('pick-', ''));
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

           // If there is any loss, cancel the remaining pending picks locally for display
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

        // Sort Leaderboard: score descending, but keep losses at the bottom
        leaderboardEntries.sort((a, b) => {
           if (a.hasLoss && !b.hasLoss) return 1;
           if (!a.hasLoss && b.hasLoss) return -1;
           return b.score - a.score;
        });
        setLeaderboardData(leaderboardEntries);
        } catch (error) {
            handleFirestoreError(error as any, OperationType.LIST, `link4Picks/${activeSegmentId}`);
        }
    };
    fetchLeaderboard();
  }, [activeSegmentId, allMatchups, fallbackMatchups, user]);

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
    // Only clear the unsaved draft pick, keep saved ones
    const newPicks = [...picks];
    for(let i = savedPicksCount; i < legsCount; i++) {
        newPicks[i] = null;
    }
    setPicks(newPicks);
  };

  const nextPickIndex = picks.findIndex(p => p === null);
  // Unsaved pick count
  const unsavedPicksCount = picks.filter(p => p !== null).length - savedPicksCount;

  const handleSlotClick = (index: number) => {
    if (hasLoss) return;
    if (index === nextPickIndex) {
      setIsSelectingPick(true);
    }
  };

  const handleMakePick = (matchup: any, team: any) => {
    if (nextPickIndex === -1 || hasSubmitted || hasLoss) return;

    const pickedHome = isTeamMatch(team.name, matchup.homeTeam);
    const ml = pickedHome ? matchup.metadata?.mlHome : matchup.metadata?.mlAway;

    const newPicks = [...picks];
    newPicks[nextPickIndex] = {
      id: `pick-${matchup.gameId}`,
      name: team.name,
      sport: matchup.league,
      startTime: matchup.startTime,
      score: ml || 0,
    };
    setPicks(newPicks);
    setIsSelectingPick(false);
  };

  const handleSubmitPicks = async () => {
    if (!user || !activeSegmentId) return;
    if (unsavedPicksCount === 0) return;

    setIsSubmitting(true);
    try {
      const idToken = await user.getIdToken();
      const response = await fetch('/api/link4/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          segmentId: activeSegmentId,
          picks: picks,
          username: profile?.username || (user as any).username || 'Anonymous',
          avatarUrl: profile?.image || profile?.avatarUrl || (user as any).avatarUrl || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user.uid}`
        })
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Failed to submit picks');
      }

      setSavedPicksCount(picks.filter(p => p !== null).length);
      if (picks.filter(p => p !== null).length >= legsCount) {
         setHasSubmitted(true);
      }
    } catch (error: any) {
      console.error('Error submitting Link4 picks:', error);
      alert(error.message || 'Failed to submit picks. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const normalizedMatchups = allMatchups.map(m => ({
    ...m,
    metadata: {
      ...(m.metadata || {}),
      mlHome: (m.metadata?.mlHome !== undefined && m.metadata?.mlHome !== null) ? m.metadata.mlHome : -110,
      mlAway: (m.metadata?.mlAway !== undefined && m.metadata?.mlAway !== null) ? m.metadata.mlAway : -110,
    }
  }));

  const availableMatchups = normalizedMatchups.filter(m => {
    if (m.link4Excluded) return false;
    if (allowedSports.length > 0 && !allowedSports.includes(m.league)) return false;
    const statusStr = String(m.status || '');
    if (statusStr !== 'STATUS_SCHEDULED' && statusStr !== 'SCHEDULED') return false;
    
    const now = Date.now();
    const gameStartMs = getMatchupStartTime(m.startTime);
    if (gameStartMs > 0 && gameStartMs <= now) return false;

    // Open parlay rule: no games from the same start time / slate allowed.
    // Each pick must start strictly after any previously selected picks in the card.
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
        <div className="text-zinc-500 font-bold text-xl animate-pulse">Loading Link4...</div>
      </div>
    );
  }

  if (!activeSegmentId) {
    return (
      <div className="flex-1 p-6 md:p-8 w-full pt-20 md:pt-8 flex items-center justify-center">
        <div className="bg-[#1a1a1a] border border-[#27272a] rounded-xl p-8 max-w-md w-full text-center">
          <Grid className="w-12 h-12 mx-auto mb-4 text-zinc-600" />
          <h2 className="text-2xl font-bold text-white mb-2 uppercase tracking-tight">Link4</h2>
          <p className="text-zinc-400 font-medium">Next segment coming soon</p>
        </div>
      </div>
    );
  }

  const isHorseSegment = allowedSports.includes('HORSE_RACING') || allowedSports.includes('HORSE') || segmentName.toLowerCase().includes('turf');
  const gameTitle = isHorseSegment ? `Turf ${legsCount}` : (legsCount === 4 ? 'Link4' : `Link${legsCount}`);
  const gameDescription = isHorseSegment
    ? `Pick the winner across ${legsCount} featured races! Turf ${legsCount} is an open racing challenge. Submit your contenders race by race. If a horse scratches, your leg pushes! Entry: ${segmentCost} links.`
    : `Connect ${legsCount} to win! ${gameTitle} is an open parlay where you select ${legsCount} picks over time to win a share of the prize pot. No games from the same start time or slate are allowed. Submit your picks one by one as games become available! Entry: ${segmentCost} links.`;

  return (
    <div className="flex-1 p-6 md:p-8 w-full pt-20 md:pt-8 overflow-hidden">
      <div className="mb-8 max-w-5xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl md:text-4xl font-display font-black text-white mb-2 uppercase tracking-tight flex items-center gap-3">
            {theme.logoUrl ? (
              <FirebaseImage src={theme.logoUrl} alt={`${gameTitle} Logo`} className="w-10 h-10 object-contain" loading="lazy" />
            ) : isHorseSegment ? (
              <GiHorseHead className="w-8 h-8 text-amber-400" />
            ) : (
              <Grid className="w-8 h-8" style={{ color: theme.primaryColor || '#22c55e' }} />
            )}
            {gameTitle}
          </h1>
          <p className="text-zinc-400 text-lg">
            {gameDescription}
            {theme.sponsorName && (
              <span className="block mt-1 text-sm">
                Presented by{' '}
                {theme.sponsorUrl ? (
                  <a href={theme.sponsorUrl} target="_blank" rel="noopener noreferrer" className="font-bold underline hover:opacity-80" style={{ color: theme.primaryColor || '#22c55e' }}>
                    {theme.sponsorName}
                  </a>
                ) : (
                  <span className="font-bold" style={{ color: theme.primaryColor || '#22c55e' }}>{theme.sponsorName}</span>
                )}
              </span>
            )}
          </p>
        </div>

        {/* Countdown Timer */}
        {endTime && (
          <div className="bg-[#1a1a1a] border border-[#27272a] rounded-xl p-4 flex items-center gap-4">
            <div className="flex items-center gap-2 text-green-500">
              <Clock className="w-5 h-5 animate-pulse" />
              <span className="font-bold uppercase text-sm">Ends In:</span>
            </div>
            {timeLeft ? (
              <div className="flex gap-3 text-center">
                <div className="flex flex-col">
                  <span className="text-xl font-black text-white">{isNaN(timeLeft.days) ? 0 : timeLeft.days}</span>
                  <span className="text-[10px] text-zinc-500 font-bold uppercase">Days</span>
                </div>
                <span className="text-zinc-600 font-bold text-xl">:</span>
                <div className="flex flex-col">
                  <span className="text-xl font-black text-white">{(isNaN(timeLeft.hours) ? 0 : timeLeft.hours).toString().padStart(2, '0')}</span>
                  <span className="text-[10px] text-zinc-500 font-bold uppercase">Hrs</span>
                </div>
                <span className="text-zinc-600 font-bold text-xl">:</span>
                <div className="flex flex-col">
                  <span className="text-xl font-black text-white">{(isNaN(timeLeft.minutes) ? 0 : timeLeft.minutes).toString().padStart(2, '0')}</span>
                  <span className="text-[10px] text-zinc-500 font-bold uppercase">Min</span>
                </div>
                <span className="text-zinc-600 font-bold text-xl">:</span>
                <div className="flex flex-col">
                  <span className="text-xl font-black text-white">{(isNaN(timeLeft.seconds) ? 0 : timeLeft.seconds).toString().padStart(2, '0')}</span>
                  <span className="text-[10px] text-zinc-500 font-bold uppercase">Sec</span>
                </div>
              </div>
            ) : (
              <span className="text-red-500 font-bold">EXPIRED</span>
            )}
          </div>
        )}
      </div>

      <div className="max-w-5xl mx-auto space-y-6">
        {/* Allowed Sports Banner */}
        {allowedSports.length > 0 && (
          <div className="bg-[#1a1a1a] border border-[#27272a] rounded-xl p-4">
            <h3 className="text-sm font-bold text-zinc-400 uppercase tracking-wider mb-3">Allowed Sports for this Link4</h3>
            <div className="flex flex-wrap gap-2">
              {allowedSports.map(sport => (
                <span key={sport} className="px-3 py-1 bg-green-500/10 border border-green-500/30 text-green-400 rounded-lg text-sm font-bold">
                  {sport}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Link4 Boxes */}
        <div className="bg-[#1a1a1a] border border-[#27272a] rounded-xl p-6 md:p-8">
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Trophy className="w-5 h-5 text-yellow-500" />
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

          <div className={`grid grid-cols-1 ${legsCount === 6 ? 'md:grid-cols-6' : legsCount === 5 ? 'md:grid-cols-5' : 'md:grid-cols-4'} gap-4`}>
            {picks.map((pick, index) => {
              const isActive = index === nextPickIndex;
              const isLocked = index > nextPickIndex && nextPickIndex !== -1;
              const isFilled = pick !== null;

              // Find current user's entry to get the status of this specific pick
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
                } else if (isCancelled) {
                  borderClass = 'border-red-500/20';
                  bgClass = 'bg-red-500/5';
                  textClass = 'text-zinc-500 line-through';
                  sportBgClass = 'bg-zinc-800/50';
                  sportTextClass = 'text-zinc-600';
                  numBgClass = 'bg-zinc-800/50';
                  numTextClass = 'text-zinc-700';
                } else {
                  // Pending or Push
                  borderClass = 'border-[#27272a]';
                  bgClass = 'bg-[#121212]';
                  numBgClass = 'bg-zinc-800';
                  numTextClass = 'text-zinc-400';
                }
              } else if (isActive) {
                borderClass = 'border-green-500';
                bgClass = 'bg-green-500/5 shadow-[0_0_15px_rgba(34,197,94,0.1)] scale-[1.02] cursor-pointer';
                numBgClass = 'bg-green-500';
                numTextClass = 'text-green-950';
              } else if (isLocked) {
                borderClass = 'border-zinc-800';
                bgClass = 'bg-[#121212] opacity-50';
              } else {
                borderClass = 'border-dashed border-zinc-700';
                bgClass = 'bg-[#1a1a1a]';
              }

              return (
                <React.Fragment key={index}>
                <div
                  onClick={() => handleSlotClick(index)}
                  className={`
                    relative aspect-square md:aspect-auto md:h-48 rounded-xl border-2 flex flex-col items-center justify-center p-4 transition-all
                    ${borderClass} ${bgClass}
                  `}
                >
                  {/* Slot Number */}
                  <div className={`absolute top-3 left-3 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${numBgClass} ${numTextClass}`}>
                    {index + 1}
                  </div>

                  {isFilled ? (
                    <div className="text-center w-full flex flex-col items-center justify-center">
                      <div className={`inline-block px-2 py-1 text-xs font-bold rounded mb-2 ${sportBgClass} ${sportTextClass}`}>
                        {pick.sport}
                      </div>
                      <h3 className={`font-bold text-lg break-words ${textClass}`}>{pick.name}</h3>
                      {(isWin || processedStatus === 'PENDING' || isLoss) && pickScore !== undefined && pickScore !== null && (
                        <div className={`mt-2 font-bold ${isWin ? 'text-green-500' : isLoss ? 'text-red-500 line-through' : 'text-zinc-500'}`}>
                          {pickScore > 0 ? `+${pickScore}` : pickScore}
                        </div>
                      )}
                      {isLoss && (
                        <div className="mt-1 text-red-500 font-bold uppercase text-sm">Loss</div>
                      )}
                    </div>
                  ) : isActive ? (
                    <div className="text-center">
                      <div className="w-12 h-12 rounded-full bg-green-500/20 text-green-500 flex items-center justify-center mx-auto mb-3">
                        <Grid className="w-6 h-6" />
                      </div>
                      <p className="text-sm font-medium text-green-400">Select Pick {index + 1}</p>
                    </div>
                  ) : (
                    <div className="text-center opacity-50">
                      <div className="w-12 h-12 rounded-full bg-zinc-800 text-zinc-600 flex items-center justify-center mx-auto mb-3">
                        <Grid className="w-6 h-6" />
                      </div>
                      <p className="text-sm font-medium text-zinc-500">Locked</p>
                    </div>
                  )}
                </div>

                {/* Game Selection Slide Down Inline */}
                {index === nextPickIndex && (
                  <div
                    className="col-span-1 md:col-span-4 overflow-hidden transition-all duration-500 ease-in-out"
                    style={{ maxHeight: isSelectingPick ? '5000px' : '0', opacity: isSelectingPick ? 1 : 0 }}
                  >
                    <div className="bg-[#1a1a1a] border border-[#27272a] rounded-xl p-6 md:p-8 mt-2 mb-4">
                      <div className="flex justify-between items-center mb-6">
                        <h2 className="text-xl font-bold text-white flex items-center gap-2">
                          <Grid className="w-5 h-5 text-green-500" />
                          Select Pick {nextPickIndex + 1}
                        </h2>
                        <button
                          onClick={() => setIsSelectingPick(false)}
                          className="text-zinc-400 hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="mb-4 p-3 bg-amber-500/10 border border-amber-500/20 rounded-lg text-amber-500 text-sm flex items-start gap-2">
                        <span className="text-lg leading-none">⚠️</span>
                        <span>
                          {isHorseSegment ? (
                            <><strong>Turf Pick {legsCount}:</strong> Pick the winner race-by-race. Races must be picked in chronological order. <strong>If your horse scratches, your pick pushes!</strong></>
                          ) : (
                            <><strong>Important:</strong> Link4 is an open parlay. Games must be picked in strict chronological order, and <strong>no games from the same start time or slate are allowed</strong>. Each pick must start strictly after your previous pick's kickoff time.</>
                          )}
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
                            <p>No eligible matchups available right now.</p>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
                </React.Fragment>
              );
            })}
          </div>


          {savedPicksCount > 0 && savedPicksCount < 4 && !hasLoss && unsavedPicksCount === 0 && (
            <div className="mt-8 p-4 bg-blue-500/10 border border-blue-500/30 rounded-xl text-center">
              <h3 className="text-lg font-bold text-white mb-2">Picks Saved!</h3>
              <p className="text-blue-400">You can make the rest of your picks now, or come back any time before the segment ends.</p>
            </div>
          )}

          {unsavedPicksCount > 0 && !hasLoss && (
            <div className="mt-8 p-4 bg-zinc-900 border border-zinc-800 rounded-xl text-center">
              <h3 className="text-lg font-bold text-white mb-2">Ready to Submit?</h3>
              <p className="text-zinc-400 mb-2">Once you submit, your pick is locked for this Link4 segment.</p>
              {picks.filter(p => p !== null).length < 4 && (
                <div className="mb-4 text-amber-500 text-sm bg-amber-500/10 p-3 rounded-lg border border-amber-500/20 inline-block text-left">
                  <strong>⚠️ Incomplete Card:</strong> You have only selected {picks.filter(p => p !== null).length} picks. You must complete all 4 picks before the segment ends to be eligible for payout.
                </div>
              )}
              <div className="mt-1" />
              <button
                onClick={handleSubmitPicks}
                disabled={isSubmitting}
                className="px-6 py-2 bg-green-500 hover:bg-green-600 disabled:opacity-50 text-white font-bold rounded-lg transition-colors"
              >
                {isSubmitting ? 'Submitting...' : `Lock Pick ${picks.filter(p => p !== null).length} ${savedPicksCount === 0 ? `(Costs ${segmentCost} Links)` : ''}`}
              </button>
            </div>
          )}

          {hasSubmitted && !hasLoss && (
            <div className="mt-8 p-4 bg-green-500/10 border border-green-500/30 rounded-xl text-center">
              <Trophy className="w-8 h-8 text-yellow-500 mx-auto mb-2" />
              <h3 className="text-lg font-bold text-white">Picks Complete!</h3>
              <p className="text-zinc-400">Good luck! You've filled out your entire Link4 selection.</p>
            </div>
          )}

          {hasLoss && (
            <div className="mt-8 p-4 bg-red-500/10 border border-red-500/30 rounded-xl text-center">
              <X className="w-8 h-8 text-red-500 mx-auto mb-2" />
              <h3 className="text-lg font-bold text-white">Eliminated</h3>
              <p className="text-red-400">You lost a pick and have been eliminated from this segment.</p>
            </div>
          )}
        </div>

        {/* Leaderboard Section */}
        <div className="bg-[#1a1a1a] border border-[#27272a] rounded-xl p-6 md:p-8 mt-8">
          {/* Prize Pool Summary Banner */}
          {(() => {
            const totalEntries = leaderboardData.length;
            const totalPot = totalEntries * segmentCost;
            const winnerPayout = Math.floor(totalPot * 0.65);
            return (
              <div className="bg-[#121212] border border-zinc-800 rounded-xl p-4 md:p-6 mb-6">
                <div className="flex items-center gap-2 mb-3 text-yellow-500 font-bold text-sm uppercase tracking-wider">
                  <Trophy className="w-5 h-5" /> Prize Pool & Payout Breakdown
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
                  <div className="bg-[#18181A] border border-zinc-800 p-3 rounded-lg">
                    <span className="text-xs text-zinc-500 font-medium block mb-1">Entry Fee</span>
                    <span className="text-lg font-bold text-white">{segmentCost} Links</span>
                  </div>
                  <div className="bg-[#18181A] border border-zinc-800 p-3 rounded-lg">
                    <span className="text-xs text-zinc-500 font-medium block mb-1">Total Entries</span>
                    <span className="text-lg font-bold text-white">{totalEntries}</span>
                  </div>
                  <div className="bg-[#18181A] border border-zinc-800 p-3 rounded-lg">
                    <span className="text-xs text-zinc-500 font-medium block mb-1">Total Pot</span>
                    <span className="text-lg font-bold text-white">{totalPot} Links</span>
                  </div>
                  <div className="bg-green-500/10 border border-green-500/30 p-3 rounded-lg">
                    <span className="text-xs text-green-400 font-bold block mb-1">1st Place Winner (65%)</span>
                    <span className="text-lg font-black text-green-400">{winnerPayout} Links</span>
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="flex items-center gap-2 mb-6">
            <Trophy className="w-5 h-5 text-yellow-500" />
            <h2 className="text-xl font-bold text-white">Leaderboard</h2>
          </div>

          <div className="space-y-4">
            {leaderboardData.map((entry, index) => (
              <div key={entry.userId} className={`flex flex-col sm:flex-row items-center gap-4 p-4 rounded-xl border ${entry.hasLoss ? 'bg-[#121212] border-zinc-900 opacity-50 grayscale' : 'bg-[#121212] border-zinc-800'}`}>

                {/* Rank & User Info */}
                <div className="flex items-center gap-4 min-w-[200px] w-full sm:w-auto">
                  <div className="text-xl font-black text-zinc-500 w-8 text-center">#{index + 1}</div>
                  <div className="w-10 h-10 rounded-full bg-zinc-800 border-2 border-zinc-700 overflow-hidden shrink-0 relative">
                    <FirebaseImage fallback={`https://api.dicebear.com/7.x/avataaars/svg?seed=${entry.userId || "guest"}`} src={entry.avatarUrl} alt={entry.username} className="w-full h-full object-cover" loading="lazy" />
                    {entry.hasLoss && (
                      <div className="absolute inset-0 bg-red-900/50 flex items-center justify-center backdrop-blur-[1px]">
                        <X className="w-8 h-8 text-red-500" strokeWidth={3} />
                      </div>
                    )}
                  </div>
                  <div className="font-bold text-white truncate">{entry.username}</div>
                </div>

                {/* Picks Row */}
                <div className="flex flex-1 w-full overflow-x-auto pb-2 sm:pb-0"><div className="flex gap-2 sm:gap-4 m-auto w-max">
                  {entry.picks.map((pick, pIdx) => {
                    if (pick.status === 'EMPTY') {
                      return (
                        <div key={pIdx} className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg border-2 border-dashed border-zinc-800 flex items-center justify-center bg-[#1a1a1a] shrink-0">
                          <Grid className="w-5 h-5 text-zinc-700" />
                        </div>
                      );
                    }

                    // Blind reveal check: hide competitor picks BEFORE kickoff
                    const isHidden = !pick.isLocked && entry.userId !== user?.uid;

                    if (isHidden) {
                      return (
                        <div key={pIdx} className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg border-2 border-zinc-700 bg-zinc-800/50 flex flex-col items-center justify-center shrink-0" title="Pick hidden until game starts">
                          <Lock className="w-4 h-4 text-zinc-500 mb-1" />
                          <span className="text-[10px] font-bold text-zinc-500 uppercase">Pick In</span>
                        </div>
                      );
                    }

                    if (pick.status === 'CANCELLED') {
                      return (
                        <div key={pIdx} className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg border-2 border-red-500/20 bg-red-500/5 flex flex-col items-center justify-center p-1 text-center shrink-0 opacity-50">
                          <div className="text-[9px] sm:text-[10px] text-zinc-500 font-bold mb-0.5 truncate w-full px-1">{pick.sport}</div>
                          <div className="text-xs sm:text-sm font-bold truncate w-full px-1 line-through text-zinc-500">{pick.name}</div>
                        </div>
                      );
                    }

                    const isWin = pick.status === 'WIN';
                    const isLoss = pick.status === 'LOSS';
                    const isPending = pick.status === 'PENDING';

                    return (
                      <div key={pIdx} className={`w-16 h-16 sm:w-20 sm:h-20 rounded-lg border-2 flex flex-col items-center justify-center p-1 text-center shrink-0 ${
                        isWin ? 'border-green-500/50 bg-green-500/10' :
                        isLoss ? 'border-red-500/50 bg-red-500/10' :
                        isPending && pick.isLocked ? 'border-amber-500/40 bg-amber-500/10' :
                        'border-zinc-500/50 bg-zinc-500/10'
                      }`}>
                        <div className={`text-[9px] sm:text-[10px] font-bold mb-0.5 truncate w-full px-1 ${
                          isWin ? 'text-green-400' : isLoss ? 'text-red-400' : isPending && pick.isLocked ? 'text-amber-400' : 'text-zinc-400'
                        }`}>{pick.sport}</div>
                        <div className={`text-xs sm:text-sm font-bold truncate w-full px-1 ${
                          isWin ? 'text-green-400' : isLoss ? 'text-red-400' : isPending && pick.isLocked ? 'text-amber-300' : 'text-zinc-300'
                        }`}>{pick.name}</div>
                        {isPending && pick.isLocked && (
                          <div className="text-[8px] sm:text-[9px] text-amber-400 font-extrabold uppercase mt-0.5 flex items-center justify-center gap-0.5">
                            <Lock className="w-2.5 h-2.5 inline" /> Locked
                          </div>
                        )}
                        {isPending && !pick.isLocked && entry.userId === user?.uid && (
                          <div className="text-[8px] sm:text-[9px] text-zinc-500 font-bold uppercase mt-0.5">
                            Pick In
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                </div>

                {/* Score Column */}
                <div className="flex flex-col items-end sm:items-center justify-center min-w-[80px] w-full sm:w-auto border-t sm:border-t-0 sm:border-l border-zinc-800 pt-3 sm:pt-0 sm:pl-4">
                  <div className="text-2xl font-black text-green-500">{isNaN(entry.score) ? 0 : String(entry.score)}</div>
                  <div className="text-xs text-zinc-500 font-medium">Pot. {isNaN(entry.potentialScore) ? 0 : String(entry.potentialScore)}</div>
                </div>

              </div>
            ))}
          </div>
        </div>

      </div>
    </div>
  );
}
