import React, { useState } from 'react';
import { FirebaseImage } from '../ui/FirebaseImage';
import { ArrowUp, ArrowDown, Lock, CheckCircle, Trophy, Sparkles, Layers, ChevronUp, ChevronDown, RefreshCw } from 'lucide-react';
import { isMatchupLocked } from '../../utils/matchupUtils';

export interface ConfidenceItem {
  matchup: any;
  pick: any;
  confidence: number;
}

export interface ConfidenceBoardProps {
  items: ConfidenceItem[];
  maxPoints: number;
  primaryColor?: string;
  onReorder: (newItems: ConfidenceItem[]) => void;
  onSave?: (newItems: ConfidenceItem[]) => Promise<void>;
  saving?: boolean;
}

export const ConfidenceBoard: React.FC<ConfidenceBoardProps> = ({
  items,
  maxPoints,
  primaryColor = '#22c55e',
  onReorder,
  onSave,
  saving = false
}) => {
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  // Move item up (higher confidence points)
  const moveItem = (fromIdx: number, toIdx: number) => {
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= items.length || toIdx >= items.length || fromIdx === toIdx) return;

    // Both items must not be locked
    const sourceLocked = isMatchupLocked(items[fromIdx].matchup);
    const targetLocked = isMatchupLocked(items[toIdx].matchup);
    if (sourceLocked || targetLocked) return;

    const updated = [...items];
    const [moved] = updated.splice(fromIdx, 1);
    updated.splice(toIdx, 0, moved);

    // Re-assign confidence point values from top (maxPoints) downwards
    const totalSlots = Math.max(maxPoints, updated.length);
    const reindexed = updated.map((item, index) => {
      // If locked, preserve existing confidence
      const itemLocked = isMatchupLocked(item.matchup);
      if (itemLocked) return item;
      return {
        ...item,
        confidence: totalSlots - index
      };
    });

    onReorder(reindexed);
  };

  const handleDragStart = (e: React.DragEvent, index: number) => {
    if (isMatchupLocked(items[index].matchup)) {
      e.preventDefault();
      return;
    }
    setDraggedIdx(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverIdx !== index) {
      setDragOverIdx(index);
    }
  };

  const handleDrop = (e: React.DragEvent, targetIdx: number) => {
    e.preventDefault();
    if (draggedIdx === null || draggedIdx === targetIdx) {
      setDraggedIdx(null);
      setDragOverIdx(null);
      return;
    }
    moveItem(draggedIdx, targetIdx);
    setDraggedIdx(null);
    setDragOverIdx(null);
  };

  return (
    <div className="bg-[#121214] border border-zinc-800 rounded-2xl p-4 md:p-5 shadow-xl">
      <div className="flex items-center justify-between gap-3 mb-4 border-b border-zinc-800/80 pb-3.5">
        <div className="flex items-center gap-2.5">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center font-black"
            style={{ backgroundColor: `${primaryColor}1a`, color: primaryColor }}
          >
            <Trophy className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-base text-white flex items-center gap-2">
              Confidence Board
              <span className="text-xs px-2 py-0.5 rounded-full font-semibold bg-zinc-800 text-zinc-300">
                {items.length} / {maxPoints} picked
              </span>
            </h3>
            <p className="text-xs text-zinc-400">
              Drag or use arrows to order games. Highest on top = most confidence & points.
            </p>
          </div>
        </div>

        {onSave && (
          <button
            onClick={() => onSave(items)}
            disabled={saving}
            className="px-4 py-1.5 rounded-lg text-xs font-bold text-black transition-all flex items-center gap-1.5 shadow-md disabled:opacity-50"
            style={{ backgroundColor: primaryColor }}
          >
            {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
            <span>{saving ? 'Saving...' : 'Save Order'}</span>
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="text-center py-10 text-zinc-500 text-sm">
          <Layers className="w-8 h-8 mx-auto mb-2 opacity-50" />
          Make straight-up picks on matchups below to populate your confidence board!
        </div>
      ) : (
        <div className="space-y-2 max-h-[60vh] overflow-y-auto overscroll-contain pr-1">
          {items.map((item, index) => {
            const isLocked = isMatchupLocked(item.matchup);
            const teamId = item.pick?.pick?.teamId || item.pick?.teamId;
            const home = item.matchup?.homeTeam;
            const away = item.matchup?.awayTeam;
            const pickedTeam = (home?.id === teamId || home?.name === teamId) ? home : (away?.id === teamId || away?.name === teamId ? away : null);
            const opponentTeam = pickedTeam === home ? away : home;
            const teamLabel = pickedTeam?.name || pickedTeam?.shortName || teamId || 'Picked Team';
            const teamImage = pickedTeam?.image || item.pick?.teamImage;

            const isDragging = draggedIdx === index;
            const isDropTarget = dragOverIdx === index;

            return (
              <div
                key={item.matchup.id}
                draggable={!isLocked}
                onDragStart={(e) => handleDragStart(e, index)}
                onDragOver={(e) => handleDragOver(e, index)}
                onDrop={(e) => handleDrop(e, index)}
                className={`p-3 rounded-xl border flex items-center justify-between gap-3 transition-all select-none ${
                  isDragging ? 'opacity-40 scale-98 border-zinc-600 bg-zinc-800' :
                  isDropTarget ? 'border-primary ring-2 ring-primary/40 bg-zinc-800/80' :
                  isLocked ? 'bg-zinc-900/60 border-zinc-800/60 opacity-80' :
                  'bg-[#18181B] border-zinc-800 hover:border-zinc-700 cursor-grab active:cursor-grabbing'
                }`}
                style={isDropTarget ? { borderColor: primaryColor } : undefined}
              >
                {/* Confidence Points Badge */}
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-10 h-10 rounded-lg flex flex-col items-center justify-center shrink-0 font-black shadow-inner"
                    style={{
                      backgroundColor: `${primaryColor}20`,
                      color: primaryColor,
                      border: `1px solid ${primaryColor}40`
                    }}
                  >
                    <span className="text-[9px] uppercase tracking-tighter leading-none opacity-80">Pts</span>
                    <span className="text-base leading-none">{item.confidence}</span>
                  </div>

                  {/* Team Logo and Info */}
                  <div className="w-8 h-8 rounded-full bg-zinc-800 border border-zinc-700/80 overflow-hidden flex items-center justify-center shrink-0 p-0.5">
                    {teamImage ? (
                      <FirebaseImage src={teamImage} alt={teamLabel} className="w-full h-full object-contain" />
                    ) : (
                      <span className="text-[10px] font-bold text-zinc-300 uppercase">
                        {teamLabel ? teamLabel.slice(0, 3) : 'PK'}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-bold text-white truncate">{teamLabel}</span>
                      {isLocked && (
                        <span className="flex items-center gap-1 text-[10px] font-semibold text-zinc-400 bg-zinc-800 px-1.5 py-0.2 rounded border border-zinc-700">
                          <Lock className="w-2.5 h-2.5 text-zinc-400" /> Locked
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 truncate">
                      {opponentTeam ? `vs ${opponentTeam.shortName || opponentTeam.name}` : ''}
                      {item.matchup?.title && item.matchup.title.toLowerCase().includes('bowl') ? ` • ${item.matchup.title}` : ''}
                    </p>
                  </div>
                </div>

                {/* Stepper Buttons (Up / Down) */}
                {!isLocked ? (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={index === 0 || isMatchupLocked(items[index - 1]?.matchup)}
                      onClick={() => moveItem(index, index - 1)}
                      title="Move up (increase points)"
                      className="w-7 h-7 rounded-lg bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 hover:text-white flex items-center justify-center disabled:opacity-30 disabled:pointer-events-none transition-colors border border-zinc-700/60"
                    >
                      <ChevronUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={index === items.length - 1 || isMatchupLocked(items[index + 1]?.matchup)}
                      onClick={() => moveItem(index, index + 1)}
                      title="Move down (decrease points)"
                      className="w-7 h-7 rounded-lg bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 hover:text-white flex items-center justify-center disabled:opacity-30 disabled:pointer-events-none transition-colors border border-zinc-700/60"
                    >
                      <ChevronDown className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="shrink-0 text-xs text-zinc-500 font-mono flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5 text-zinc-500" /> Slot Locked
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
