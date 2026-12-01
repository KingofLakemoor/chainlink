import React, { useState, useEffect } from 'react';
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";
import { db, auth } from '../../../lib/firebase';
import { Button } from '../../../components/ui/button';
import { Loader2, ArrowLeft, RefreshCw, Trash2, Plus, Check } from 'lucide-react';
import { GiHorseHead } from 'react-icons/gi';

export const CURATED_TIER1_TRACKS = [
  { code: 'TUP', name: 'Turf Paradise', location: 'Phoenix, AZ' },
  { code: 'CD', name: 'Churchill Downs', location: 'Louisville, KY' },
  { code: 'DMR', name: 'Del Mar', location: 'Del Mar, CA' },
  { code: 'GP', name: 'Gulfstream Park', location: 'Hallandale Beach, FL' },
  { code: 'SA', name: 'Santa Anita Park', location: 'Arcadia, CA' },
  { code: 'AQU', name: 'Aqueduct', location: 'Queens, NY' },
  { code: 'FG', name: 'Fair Grounds', location: 'New Orleans, LA' },
  { code: 'OP', name: 'Oaklawn Park', location: 'Hot Springs, AR' },
  { code: 'TAM', name: 'Tampa Bay Downs', location: 'Tampa, FL' },
  { code: 'KEE', name: 'Keeneland', location: 'Lexington, KY' },
  { code: 'SAR', name: 'Saratoga', location: 'Saratoga Springs, NY' },
  { code: 'BEL', name: 'Belmont Park', location: 'Elmont, NY' },
];

const DEFAULT_TRACK_LIST = CURATED_TIER1_TRACKS.map(t => t.code);

export default function TurfSegmentDetail({ segmentId, onBack }: { segmentId: string, onBack: () => void }) {
  const [segment, setSegment] = useState<any>(null);
  const [matchups, setMatchups] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [matchupsLoading, setMatchupsLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Pool Slotting state
  const [showPool, setShowPool] = useState(false);
  const [poolMatchups, setPoolMatchups] = useState<any[]>([]);
  const [poolLoading, setPoolLoading] = useState(false);
  const [selectedPoolIds, setSelectedPoolIds] = useState<string[]>([]);
  const [slottingLoading, setSlottingLoading] = useState(false);

  // Track filtering state
  const [selectedTracks, setSelectedTracks] = useState<string[]>(DEFAULT_TRACK_LIST);

  useEffect(() => {
    const fetchSegment = async () => {
      setLoading(true);
      try {
        const docSnap = await getDoc(doc(db, 'link4Segments', segmentId));
        if (docSnap.exists()) {
          setSegment({ id: docSnap.id, ...docSnap.data() });
        }
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    fetchSegment();
  }, [segmentId]);

  useEffect(() => {
    if (segmentId) {
      fetchMatchups();
    }
  }, [segmentId]);

  const fetchMatchups = async () => {
    if (!segmentId) return;
    setMatchupsLoading(true);
    setFetchError(null);
    try {
      const docsMap = new Map<string, any>();

      try {
        const q = query(
          collection(db, 'link4Matchups'),
          where('segmentId', '==', segmentId)
        );
        const snap = await getDocs(q);
        snap.docs.forEach(d => {
          docsMap.set(d.id, { id: d.id, ...d.data() });
        });
      } catch (primaryErr: any) {
        console.warn('Primary link4Matchups query failed:', primaryErr);
      }

      try {
        const fallbackSnap = await getDocs(collection(db, 'link4Matchups'));
        fallbackSnap.docs.forEach(d => {
          const m = d.data();
          if (m.segmentId === segmentId || d.id.startsWith(`${segmentId}_`)) {
            docsMap.set(d.id, { id: d.id, ...m });
          }
        });
      } catch (fallbackErr: any) {
        console.warn('Fallback link4Matchups query failed:', fallbackErr);
        try {
          const res = await fetch(`/api/link4/matchups/${segmentId}`);
          if (res.ok) {
            const data = await res.json();
            if (data.success && data.matchups) {
              data.matchups.forEach((m: any) => docsMap.set(m.id, m));
            }
          }
        } catch (apiErr) {
          console.error("API fetch fallback also failed", apiErr);
        }
      }

      setMatchups(Array.from(docsMap.values()));
    } catch (err: any) {
      console.error('Error fetching Turf matchups:', err);
      setFetchError(err.message || String(err));
    } finally {
      setMatchupsLoading(false);
    }
  };

  const fetchPoolMatchups = async () => {
    setPoolLoading(true);
    try {
      const snap = await getDocs(collection(db, 'matchups'));
      const activeSegmentMatchupIds = new Set(matchups.map(m => m.gameId));

      const eligible = snap.docs
        .map(d => ({ id: d.id, ...d.data() } as any))
        .filter(m => {
          if (activeSegmentMatchupIds.has(m.gameId)) return false;
          if (m.league !== 'HORSE_RACING') return false;
          const statusStr = String(m.status || '');
          if (statusStr !== 'STATUS_SCHEDULED' && statusStr !== 'SCHEDULED') return false;
          return true;
        })
        .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());

      setPoolMatchups(eligible);
    } catch (err) {
      console.error('Failed to load available horse races:', err);
    } finally {
      setPoolLoading(false);
    }
  };

  const handleOpenPool = () => {
    if (!showPool) {
      fetchPoolMatchups();
    }
    setShowPool(!showPool);
  };

  const toggleSelectPool = (gameId: string) => {
    setSelectedPoolIds(prev =>
      prev.includes(gameId) ? prev.filter(id => id !== gameId) : [...prev, gameId]
    );
  };

  const handleSlotMatchups = async () => {
    if (selectedPoolIds.length === 0) return;
    setSlottingLoading(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const matchupsToSlot = poolMatchups.filter(m => selectedPoolIds.includes(String(m.gameId || m.id)));

      const res = await fetch('/api/admin/link4/add-matchups', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          segmentId,
          matchups: matchupsToSlot
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to slot races');
      }

      alert(`Slotted ${data.count ?? matchupsToSlot.length} races into Turf!`);
      setSelectedPoolIds([]);
      setShowPool(false);
      await fetchMatchups();
    } catch (err: any) {
      console.error(err);
      alert('Failed to slot races: ' + (err.message || String(err)));
    } finally {
      setSlottingLoading(false);
    }
  };

  const handleSyncMatchups = async (forceRunNew = false) => {
    if (!segment || !segmentId) return;

    setMatchupsLoading(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/link4/sync-matchups', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          segmentId,
          forceRun: forceRunNew,
          tracks: selectedTracks
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to sync races');
      }

      await fetchMatchups();
      if (data.count === 0 && data.warning) {
        alert(`Synced 0 races.\n\nNotice: ${data.warning}\n\nTip: You can click "Run Live Scraper" with selected curated tracks.`);
      } else if (data.count === 0) {
        alert('Synced 0 horse races for this segment date.\n\nTip: If you haven\'t run today\'s scraper yet, use the "Run Live Scraper" option.');
      } else {
        alert(`Synced ${data.count ?? 0} races successfully for Turf!`);
      }
    } catch (err: any) {
      console.error(err);
      alert('Failed to sync races: ' + (err.message || String(err)));
    } finally {
      setMatchupsLoading(false);
    }
  };

  const handleDeleteMatchup = async (matchupId: string) => {
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/link4/delete-matchup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ matchupId })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to delete race');
      }

      setMatchups(prev => prev.filter(m => m.id !== matchupId));
    } catch (err: any) {
      console.error(err);
      alert('Failed to remove race: ' + (err.message || String(err)));
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col h-full items-center justify-center p-8">
        <Loader2 className="w-8 h-8 text-amber-500 animate-spin mb-4" />
        <p className="text-zinc-400">Loading Turf Segment Details...</p>
      </div>
    );
  }

  if (!segment) {
    return (
      <div className="p-8">
        <Button variant="ghost" onClick={onBack} className="mb-4 gap-2">
          <ArrowLeft className="w-4 h-4" /> Back to Turf Segments
        </Button>
        <p className="text-zinc-500">Turf Segment not found.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full overflow-y-auto p-4 md:p-8">
      <div className="flex items-center gap-4 mb-6">
        <Button variant="ghost" onClick={onBack} className="gap-2">
          <ArrowLeft className="w-4 h-4" /> Back
        </Button>
        <div className="flex items-center gap-2">
          <GiHorseHead className="w-6 h-6 text-amber-400" />
          <h3 className="text-2xl text-zinc-100 font-bold">
            {segment.name} Races
          </h3>
          <span className="px-2 py-0.5 rounded text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
            Turf Pick {segment.legsCount || 5}
          </span>
        </div>
      </div>

      {/* Curated Track Badges Bar */}
      <div className="bg-[#121212] border border-zinc-800 rounded-xl p-4 mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-1">
            Curated Tracks Filter ({selectedTracks.length} active)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CURATED_TIER1_TRACKS.map(track => {
              const isSelected = selectedTracks.includes(track.code);
              return (
                <button
                  key={track.code}
                  title={`${track.name} (${track.location})`}
                  onClick={() => {
                    setSelectedTracks(prev =>
                      prev.includes(track.code) ? prev.filter(t => t !== track.code) : [...prev, track.code]
                    );
                  }}
                  className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-colors border flex items-center gap-1.5 ${
                    isSelected
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/50'
                      : 'bg-zinc-800 text-zinc-500 border-zinc-700 hover:text-zinc-300'
                  }`}
                >
                  <span className="font-mono">{track.code}</span>
                  <span className="font-normal opacity-90">({track.name})</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="text-xs text-zinc-500 max-w-sm">
          Scraping will only pull races from these Tier-1 tracks, keeping race counts tight and focused.
        </div>
      </div>

      <div className="bg-[#121212] border border-zinc-800 rounded-xl shadow-lg p-6 flex flex-col min-h-[500px]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <h3 className="font-bold text-lg capitalize">Included Races ({matchups.length})</h3>
          <div className="flex items-center gap-2">
            <Button onClick={handleOpenPool} variant="outline" size="sm" className="gap-2 border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200">
               <Plus className="w-4 h-4 text-amber-400" />
               {showPool ? 'Hide Available Races' : 'Slot Available Races'}
            </Button>
            <Button
              onClick={() => handleSyncMatchups(false)}
              size="sm"
              variant="outline"
              className="gap-2 border-amber-600/50 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300"
              disabled={matchupsLoading}
              title="Check existing database & Apify last run for today's races without triggering a new paid run"
            >
              <RefreshCw className={`w-4 h-4 ${matchupsLoading ? 'animate-spin' : ''}`} />
              Sync Races (Cached)
            </Button>
            <Button
              onClick={() => {
                if (window.confirm("Run a live Apify horse racing scrape (~$0.27)? This directly scrapes today's Equibase race entries for curated tracks.")) {
                  handleSyncMatchups(true);
                }
              }}
              size="sm"
              variant="outline"
              className="gap-2 border-amber-500/80 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-bold"
              disabled={matchupsLoading}
              title="Force trigger a live Apify Equibase scrape ($0.27/run) and auto-slot curated races"
            >
              <GiHorseHead className={`w-4 h-4 text-amber-400 ${matchupsLoading ? 'animate-spin' : ''}`} />
              Run Live Scraper ($0.27)
            </Button>
          </div>
        </div>

        {/* Available Races Pool Drawer */}
        {showPool && (
          <div className="mb-6 p-4 rounded-xl border border-amber-500/30 bg-[#161618]">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h4 className="font-bold text-amber-400 flex items-center gap-2">
                  <GiHorseHead className="w-5 h-5" /> Available Unslotted Horse Races ({poolMatchups.length})
                </h4>
                <p className="text-xs text-zinc-400">
                  Select races to slot directly into this Turf segment.
                </p>
              </div>
              <Button
                size="sm"
                onClick={handleSlotMatchups}
                disabled={selectedPoolIds.length === 0 || slottingLoading}
                className="bg-amber-500 hover:bg-amber-400 text-black font-bold gap-2"
              >
                {slottingLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                Slot Selected ({selectedPoolIds.length})
              </Button>
            </div>

            {poolLoading ? (
              <div className="py-8 text-center text-zinc-500 flex items-center justify-center gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-amber-500" /> Loading available horse races...
              </div>
            ) : poolMatchups.length === 0 ? (
              <div className="py-6 text-center text-zinc-500 text-sm">
                No unslotted horse races found for this segment date.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[360px] overflow-y-auto pr-1">
                {poolMatchups.map(m => {
                  const poolId = String(m.gameId || m.id);
                  const isSelected = selectedPoolIds.includes(poolId);
                  return (
                    <div
                      key={poolId}
                      onClick={() => toggleSelectPool(poolId)}
                      className={`p-3 rounded-lg border text-left cursor-pointer transition-colors flex items-center justify-between ${
                        isSelected
                          ? 'border-amber-500 bg-amber-500/10 text-white'
                          : 'border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <div className="overflow-hidden pr-2">
                        <div className="text-xs font-bold text-amber-400 uppercase tracking-wide">
                          {m.league} • {m.metadata?.trackName || m.metadata?.trackCode || 'Track'} R{m.metadata?.raceNumber || ''}
                        </div>
                        <div className="text-sm font-semibold truncate">
                          {m.title || `${m.awayTeam?.name} vs ${m.homeTeam?.name}`}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          {new Date(m.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </div>
                      <div className={`w-5 h-5 rounded flex items-center justify-center border shrink-0 ${
                        isSelected ? 'bg-amber-500 border-amber-500 text-black' : 'border-zinc-700 bg-zinc-800'
                      }`}>
                        {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Included Races Table */}
        <div className="flex-1 overflow-x-auto">
          {matchups.length === 0 ? (
            <div className="text-center py-16 text-zinc-500">
              <GiHorseHead className="w-12 h-12 mx-auto mb-3 text-zinc-700" />
              <p className="text-base font-medium text-zinc-400">No races currently slotted in this Turf segment.</p>
              <p className="text-xs text-zinc-600 mt-1">
                Click <strong>"Run Live Scraper"</strong> or <strong>"Slot Available Races"</strong> above to populate the card.
              </p>
            </div>
          ) : (
            <table className="w-full text-left text-sm text-zinc-400">
              <thead className="text-xs uppercase bg-[#1a1a1a] text-zinc-500 border-b border-[#27272a]">
                <tr>
                  <th scope="col" className="px-4 py-3">Race</th>
                  <th scope="col" className="px-4 py-3">Track & Title</th>
                  <th scope="col" className="px-4 py-3">Contenders</th>
                  <th scope="col" className="px-4 py-3">Post Time</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                  <th scope="col" className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272a]">
                {matchups.map(m => (
                  <tr key={m.id} className="hover:bg-zinc-800/30">
                    <td className="px-4 py-3 font-medium text-white flex items-center gap-2">
                      <GiHorseHead className="w-4 h-4 text-amber-400" />
                      R{m.metadata?.raceNumber || '—'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-zinc-200">{m.metadata?.trackName || m.metadata?.trackCode || 'Featured'}</div>
                      <div className="text-xs text-zinc-500">{m.title}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="text-zinc-200 font-semibold">{m.awayTeam?.name}</div>
                      <div className="text-zinc-500">vs {m.homeTeam?.name}</div>
                    </td>
                    <td className="px-4 py-3 text-zinc-300 text-xs font-mono">
                      {new Date(m.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        m.status === 'STATUS_FINAL' ? 'bg-zinc-800 text-zinc-400' : 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                      }`}>
                        {m.statusDesc || m.status || 'SCHEDULED'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleDeleteMatchup(m.id)}
                        className="text-red-400 hover:text-red-300 hover:bg-red-500/10 h-8 px-2"
                        title="Remove race from Turf segment"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
