import React from 'react';
import { Modal } from '../ui/modal';
import { FirebaseImage } from '../ui/FirebaseImage';
import { Trophy, CheckCircle, XCircle, Clock, Lock, Sparkles, AlertCircle } from 'lucide-react';

export interface ParticipantBallotModalProps {
  isOpen: boolean;
  onClose: () => void;
  participant: any;
  matchups: any[];
  allCampaignMatchups?: any[];
  week: number;
  format?: string;
  primaryColor?: string;
}

export const ParticipantBallotModal: React.FC<ParticipantBallotModalProps> = ({
  isOpen,
  onClose,
  participant,
  matchups,
  allCampaignMatchups = [],
  week,
  format,
  primaryColor = '#22c55e'
}) => {
  if (!participant) return null;

  const isConfidence = format === 'CONFIDENCE';

  // Gather and sort picks: for confidence format, sort descending by confidence points
  const rawPicks = Array.isArray(participant.picks)
    ? participant.picks.filter((p: any) => p.week === undefined || p.week === null || Number(p.week) === Number(week))
    : [];

  // Match each pick to its matchup details
  const decoratedPicks = rawPicks.map((pick: any) => {
    const teamId = pick?.pick?.teamId || pick?.pick?.id || pick?.pick?.name || (typeof pick?.pick === 'string' ? pick.pick : null) || pick?.teamId || '';
    const pIdStr = String(pick.matchupId || '');

    const matchCheck = (m: any) => {
      if (!m) return false;
      if (m.id === pick.matchupId || String(m.id) === pIdStr) return true;
      if (m.gameId !== undefined && m.gameId !== null && (String(m.gameId) === pick.matchupId || String(m.gameId) === pIdStr)) return true;
      return false;
    };

    let matchup = matchups.find(matchCheck);
    if (!matchup && allCampaignMatchups.length > 0) {
      matchup = allCampaignMatchups.find(matchCheck);
    }

    const conf = pick.confidence !== undefined && pick.confidence !== null ? Number(pick.confidence) : 0;
    const pointsEarned = pick.pointsEarned !== undefined && pick.pointsEarned !== null ? Number(pick.pointsEarned) : (pick.status === 'WIN' ? (conf || 1) : 0);

    let pickedTeam = null;
    let opponentTeam = null;
    if (matchup) {
      if (matchup.homeTeam && (matchup.homeTeam.id === teamId || matchup.homeTeam.name === teamId)) {
        pickedTeam = matchup.homeTeam;
        opponentTeam = matchup.awayTeam;
      } else if (matchup.awayTeam && (matchup.awayTeam.id === teamId || matchup.awayTeam.name === teamId)) {
        pickedTeam = matchup.awayTeam;
        opponentTeam = matchup.homeTeam;
      }
    }

    return {
      ...pick,
      teamId,
      confidence: conf,
      pointsEarned,
      matchup,
      pickedTeam,
      opponentTeam
    };
  });

  // Sort: highest confidence points first, then by status
  decoratedPicks.sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return (a.matchup?.startTime || 0) - (b.matchup?.startTime || 0);
  });

  const totalPoints = decoratedPicks.reduce((acc, p) => acc + (p.status === 'WIN' ? (p.pointsEarned || p.confidence || 1) : 0), 0);
  const maxPossible = decoratedPicks.reduce((acc, p) => acc + (p.confidence || 1), 0);
  const remainingPotential = decoratedPicks.reduce((acc, p) => acc + (p.status === 'PENDING' ? (p.confidence || 1) : 0), 0);

  return (
    <Modal isOpen={isOpen} onClose={onClose} cardClassName="max-w-2xl bg-[#141416] border-zinc-800">
      <div className="flex flex-col h-full max-h-[85vh]">
        {/* Header */}
        <div className="p-5 border-b border-zinc-800/80 bg-zinc-900/60 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <FirebaseImage
              fallback={`https://api.dicebear.com/7.x/avataaars/svg?seed=${participant.id || 'guest'}`}
              src={participant.avatar}
              alt={participant.name}
              className="w-12 h-12 rounded-full border-2 border-zinc-700 bg-zinc-800 shrink-0 object-cover"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-lg text-white truncate">{participant.name}</h3>
                {participant.rank && (
                  <span
                    className="px-2 py-0.5 rounded text-xs font-black uppercase tracking-wider"
                    style={{ backgroundColor: `${primaryColor}22`, color: primaryColor, border: `1px solid ${primaryColor}44` }}
                  >
                    Rank #{participant.rank}
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400">
                {isConfidence ? 'CFB Bowl Confidence Ballot' : `Picks Breakdown`} • Week {week}
              </p>
            </div>
          </div>
        </div>

        {/* Stats summary bar */}
        <div className="grid grid-cols-4 divide-x divide-zinc-800/80 border-b border-zinc-800 bg-[#18181B] text-center py-2.5">
          <div>
            <span className="text-[10px] text-zinc-500 uppercase font-semibold block">Record</span>
            <span className="text-sm font-mono font-bold text-zinc-200">
              {participant.wins || 0}-{participant.losses || 0}-{participant.pushes || 0}
            </span>
          </div>
          <div>
            <span className="text-[10px] text-zinc-500 uppercase font-semibold block">Points</span>
            <span className="text-sm font-black text-white" style={{ color: primaryColor }}>
              {participant.points !== undefined ? participant.points : totalPoints}
            </span>
          </div>
          <div>
            <span className="text-[10px] text-zinc-500 uppercase font-semibold block">Win %</span>
            <span className="text-sm font-mono font-semibold text-emerald-400">
              {participant.winPct || '0.0%'}
            </span>
          </div>
          <div>
            <span className="text-[10px] text-zinc-500 uppercase font-semibold block">Potential Max</span>
            <span className="text-sm font-mono font-semibold text-amber-400">
              {(participant.points !== undefined ? participant.points : totalPoints) + remainingPotential} pts
            </span>
          </div>
        </div>

        {/* Ballot picks list */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 overscroll-contain">
          {decoratedPicks.length === 0 ? (
            <div className="text-center py-12 text-zinc-500 text-sm">
              <AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-50" />
              No picks registered for Week {week}.
            </div>
          ) : (
            decoratedPicks.map((p, idx) => {
              const isLockedOrStarted = p.isRevealed === true;
              const status = p.status || 'PENDING';

              let statusBadge = (
                <span className="flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700/60">
                  <Clock className="w-3 h-3 text-zinc-400" /> Pending
                </span>
              );

              if (status === 'WIN') {
                statusBadge = (
                  <span className="flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded bg-green-500/10 text-green-400 border border-green-500/30">
                    <CheckCircle className="w-3 h-3 text-green-400" /> +{p.pointsEarned || p.confidence || 1} pts
                  </span>
                );
              } else if (status === 'LOSS') {
                statusBadge = (
                  <span className="flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded bg-red-500/10 text-red-400 border border-red-500/30">
                    <XCircle className="w-3 h-3 text-red-400" /> 0 pts
                  </span>
                );
              } else if (p.matchup?.status && p.matchup.status !== 'STATUS_SCHEDULED') {
                statusBadge = (
                  <span className="flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/30 animate-pulse">
                    Live
                  </span>
                );
              }

              const teamLogo = p.pickedTeam?.image || p.teamImage;
              const teamLabel = p.pickedTeam?.name || p.pickedTeam?.shortName || p.teamName || p.teamId;
              const opponentLabel = p.opponentTeam ? `vs ${p.opponentTeam.shortName || p.opponentTeam.name}` : '';

              return (
                <div
                  key={p.id || p.matchupId || idx}
                  className={`p-3 rounded-xl border flex items-center justify-between gap-3 transition-colors ${
                    status === 'WIN'
                      ? 'bg-green-950/20 border-green-500/30'
                      : status === 'LOSS'
                      ? 'bg-red-950/20 border-red-500/30'
                      : 'bg-[#18181B] border-zinc-800/80 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {/* Confidence Rank / Point Badge */}
                    {isConfidence && (
                      <div
                        className="w-10 h-10 rounded-lg flex flex-col items-center justify-center shrink-0 border shadow-inner"
                        style={{
                          backgroundColor: `${primaryColor}18`,
                          borderColor: `${primaryColor}44`,
                          color: primaryColor
                        }}
                      >
                        <span className="text-[10px] uppercase font-bold leading-none tracking-tight">Pts</span>
                        <span className="text-base font-black leading-none">{p.confidence || '-'}</span>
                      </div>
                    )}

                    {/* Team Avatar */}
                    <div className="w-9 h-9 rounded-full bg-zinc-800 border border-zinc-700/80 overflow-hidden flex items-center justify-center shrink-0 p-0.5">
                      {teamLogo ? (
                        <FirebaseImage src={teamLogo} alt={teamLabel} className="w-full h-full object-contain" />
                      ) : (
                        <span className="text-xs font-bold text-zinc-300 uppercase">
                          {teamLabel ? teamLabel.slice(0, 3) : 'PK'}
                        </span>
                      )}
                    </div>

                    {/* Team Name and Matchup */}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-bold text-white truncate">{teamLabel}</span>
                        {p.matchup?.title && p.matchup.title.toLowerCase().includes('bowl') && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 font-semibold border border-amber-500/30">
                            {p.matchup.title}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 truncate">
                        {opponentLabel || (p.matchup ? `${new Date(p.matchup.startTime).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : '')}
                      </p>
                    </div>
                  </div>

                  {/* Status Badge */}
                  <div className="shrink-0 flex items-center gap-2">
                    {statusBadge}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer info */}
        <div className="p-3 border-t border-zinc-800/80 bg-zinc-900/60 text-center text-xs text-zinc-400">
          Individual game picks and points lock as each bowl game kicks off.
        </div>
      </div>
    </Modal>
  );
};
