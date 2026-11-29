import React, { useState, useEffect } from 'react';
import { Save, Loader2, Calendar, Plus, Edit2, Trash2, Clock, Palette, Image as ImageIcon, RefreshCw, Coins } from 'lucide-react';
import { GiHorseHead } from 'react-icons/gi';
import { collection, doc, getDocs, setDoc, deleteDoc, query, orderBy } from "firebase/firestore";
import { db, auth } from '../../../lib/firebase';
import TurfSegmentDetail from './TurfSegmentDetail';

interface TurfSegmentTheme {
  primaryColor: string;
  logoUrl: string;
  sponsorName: string;
  sponsorUrl: string;
}

interface TurfSegment {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  allowedSports: string[];
  theme: TurfSegmentTheme;
  createdAt: number;
  updatedAt: number;
  payoutComplete?: boolean;
  cost: number;
  legsCount?: number; // 5 for Turf Pick 5, 6 for Turf Pick 6
}

export default function TurfAdminPage() {
  const [segments, setSegments] = useState<TurfSegment[]>([]);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Form State
  const [isEditing, setIsEditing] = useState(false);
  const [editId, setEditId] = useState<string>('');
  const [name, setName] = useState('');
  const [startTime, setStartTime] = useState<string>('');
  const [endTime, setEndTime] = useState<string>('');
  const [cost, setCost] = useState<number>(10);
  const [legsCount, setLegsCount] = useState<number>(5);

  // Theme State
  const [primaryColor, setPrimaryColor] = useState('#f59e0b');
  const [logoUrl, setLogoUrl] = useState('');
  const [sponsorName, setSponsorName] = useState('');
  const [sponsorUrl, setSponsorUrl] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const fetchSegments = async () => {
    try {
      const segmentsRef = collection(db, 'link4Segments');
      const q = query(segmentsRef, orderBy('startTime', 'desc'));
      const snap = await getDocs(q);
      const data = snap.docs
        .map(doc => ({ id: doc.id, ...doc.data() } as TurfSegment))
        .filter(seg => {
          const allowed = Array.isArray(seg.allowedSports) ? seg.allowedSports : [];
          return allowed.includes('HORSE_RACING') || allowed.includes('HORSE') || (seg.name || '').toLowerCase().includes('turf');
        });
      setSegments(data);
    } catch (error) {
      console.error('Error fetching Turf segments:', error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchSegments();
  }, []);

  const resetForm = () => {
    setIsEditing(false);
    setEditId('');
    setName('');
    setStartTime('');
    setEndTime('');
    setCost(10);
    setLegsCount(5);
    setPrimaryColor('#f59e0b');
    setLogoUrl('');
    setSponsorName('');
    setSponsorUrl('');
  };

  const handleEdit = (segment: TurfSegment) => {
    setIsEditing(true);
    setEditId(segment.id);
    setName(segment.name);

    try {
      const start = new Date(segment.startTime);
      const startString = new Date(start.getTime() - (start.getTimezoneOffset() * 60000)).toISOString().slice(0, 16);
      setStartTime(startString);

      const end = new Date(segment.endTime);
      const endString = new Date(end.getTime() - (end.getTimezoneOffset() * 60000)).toISOString().slice(0, 16);
      setEndTime(endString);
    } catch (e) {
      setStartTime(segment.startTime);
      setEndTime(segment.endTime);
    }

    setCost(segment.cost !== undefined ? segment.cost : 10);
    setLegsCount(segment.legsCount || 5);

    if (segment.theme) {
      setPrimaryColor(segment.theme.primaryColor || '#f59e0b');
      setLogoUrl(segment.theme.logoUrl || '');
      setSponsorName(segment.theme.sponsorName || '');
      setSponsorUrl(segment.theme.sponsorUrl || '');
    } else {
      setPrimaryColor('#f59e0b');
      setLogoUrl('');
      setSponsorName('');
      setSponsorUrl('');
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm("Are you sure you want to delete this Turf segment?")) return;

    try {
      await deleteDoc(doc(db, 'link4Segments', id));
      setSegments(prev => prev.filter(s => s.id !== id));
    } catch (error) {
      console.error('Error deleting Turf segment:', error);
      alert('Failed to delete Turf segment');
    }
  };

  const handleSave = async () => {
    if (!name || !startTime || !endTime) {
      setSaveStatus({ type: 'error', message: 'Name, Start Time, and End Time are required' });
      return;
    }

    try {
      setIsSaving(true);
      setSaveStatus(null);

      const segmentId = isEditing ? editId : `turf_${Date.now()}`;
      const docRef = doc(db, 'link4Segments', segmentId);

      const startTimeUTC = new Date(startTime).toISOString();
      const endTimeUTC = new Date(endTime).toISOString();

      const payload: Partial<TurfSegment> = {
        name,
        startTime: startTimeUTC,
        endTime: endTimeUTC,
        allowedSports: ['HORSE_RACING'],
        cost,
        legsCount,
        theme: {
          primaryColor,
          logoUrl,
          sponsorName,
          sponsorUrl
        },
        updatedAt: Date.now(),
      };

      if (!isEditing) {
        payload.createdAt = Date.now();
      }

      await setDoc(docRef, payload, { merge: true });

      setSaveStatus({ type: 'success', message: `Turf Segment ${isEditing ? 'updated' : 'created'} successfully` });
      resetForm();
      fetchSegments();
    } catch (error) {
      console.error('Error saving Turf segment:', error);
      setSaveStatus({ type: 'error', message: 'Failed to save Turf segment' });
    } finally {
      setIsSaving(false);
      setTimeout(() => setSaveStatus(null), 3000);
    }
  };

  const getSegmentStatus = (start: string, end: string) => {
    const now = new Date().getTime();
    const startTimeMs = new Date(start).getTime();
    const endTimeMs = new Date(end).getTime();

    if (now < startTimeMs) return { label: 'Upcoming', color: 'text-blue-400 border-blue-400/30 bg-blue-400/10' };
    if (now >= startTimeMs && now <= endTimeMs) return { label: 'Active', color: 'text-amber-400 border-amber-400/30 bg-amber-400/10' };
    return { label: 'Completed', color: 'text-zinc-500 border-zinc-700 bg-zinc-800' };
  };

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-8">
        <Loader2 className="w-8 h-8 text-amber-500 animate-spin mb-4" />
        <p className="text-zinc-400">Loading Turf segments...</p>
      </div>
    );
  }

  if (selectedSegmentId) {
    return <TurfSegmentDetail segmentId={selectedSegmentId} onBack={() => setSelectedSegmentId(null)} />;
  }

  return (
    <div className="flex flex-col h-full overflow-y-auto p-4 md:p-8">
      <div className="flex items-center justify-between mb-8">
        <h3 className="text-2xl text-zinc-100 font-bold flex items-center gap-2">
          <GiHorseHead className="w-7 h-7 text-amber-400" />
          Manage Turf Challenges (Pick 5 / Pick 6)
        </h3>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 md:gap-8">
        {/* Left Column: Form */}
        <div className="xl:col-span-1 space-y-6">
          <div className="bg-[#121212] border border-zinc-800 rounded-xl overflow-hidden shadow-lg sticky top-8">
            <div className="p-4 border-b border-zinc-800 bg-[#1a1a1a] flex justify-between items-center">
              <h4 className="font-bold text-zinc-100 flex items-center gap-2">
                {isEditing ? <Edit2 className="w-4 h-4 text-blue-400" /> : <Plus className="w-4 h-4 text-amber-400" />}
                {isEditing ? 'Edit Turf Segment' : 'Create Turf Segment'}
              </h4>
              {isEditing && (
                <button onClick={resetForm} className="text-xs text-zinc-400 hover:text-white underline">
                  Cancel
                </button>
              )}
            </div>

            <div className="p-5 space-y-4">
              {/* Presets */}
              <div className="bg-zinc-900/80 border border-zinc-800 rounded-lg p-3">
                <div className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2 flex items-center justify-between">
                  <span>Quick Setup Presets</span>
                  <span className="text-[10px] text-zinc-500 font-normal">Click to auto-fill</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const now = new Date();
                      const todayFormatted = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                      setName(`Turf Pick 5 - ${todayFormatted}`);
                      setLegsCount(5);
                      setCost(10);
                      setPrimaryColor('#f59e0b');
                      
                      const yyyy = now.getFullYear();
                      const mm = String(now.getMonth() + 1).padStart(2, '0');
                      const dd = String(now.getDate()).padStart(2, '0');
                      setStartTime(`${yyyy}-${mm}-${dd}T12:00`);
                      setEndTime(`${yyyy}-${mm}-${dd}T23:59`);
                    }}
                    className="p-2 text-xs font-medium rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 hover:border-amber-500/60 transition-colors flex flex-col items-center gap-1 text-center"
                  >
                    <GiHorseHead className="w-4 h-4 text-amber-400" />
                    <span>Turf Pick 5</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const now = new Date();
                      const todayFormatted = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                      setName(`Turf Pick 6 - ${todayFormatted}`);
                      setLegsCount(6);
                      setCost(10);
                      setPrimaryColor('#f59e0b');

                      const yyyy = now.getFullYear();
                      const mm = String(now.getMonth() + 1).padStart(2, '0');
                      const dd = String(now.getDate()).padStart(2, '0');
                      setStartTime(`${yyyy}-${mm}-${dd}T12:00`);
                      setEndTime(`${yyyy}-${mm}-${dd}T23:59`);
                    }}
                    className="p-2 text-xs font-medium rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 hover:border-amber-500/60 transition-colors flex flex-col items-center gap-1 text-center"
                  >
                    <GiHorseHead className="w-4 h-4 text-amber-400" />
                    <span>Turf Pick 6</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-zinc-400 mb-1">Challenge Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Turf Pick 5 - Nov 28"
                  className="w-full bg-[#27272a] border border-zinc-700 rounded-lg p-3 text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-zinc-400 mb-1 flex items-center gap-1">
                  <Coins className="w-4 h-4 text-amber-400" /> Entry Fee / Buy In (Links)
                </label>
                <input
                  type="number"
                  min="0"
                  value={cost}
                  onChange={(e) => setCost(parseInt(e.target.value) || 0)}
                  className="w-full bg-[#27272a] border border-zinc-700 rounded-lg p-3 text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-zinc-400 mb-1 flex items-center gap-1">
                  <GiHorseHead className="w-4 h-4 text-amber-400" /> Number of Legs
                </label>
                <select
                  value={legsCount}
                  onChange={(e) => setLegsCount(parseInt(e.target.value) || 5)}
                  className="w-full bg-[#27272a] border border-zinc-700 rounded-lg p-3 text-white focus:outline-none focus:border-amber-500 text-sm"
                >
                  <option value={5}>Turf Pick 5 (5 Legs)</option>
                  <option value={6}>Turf Pick 6 (6 Legs)</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-zinc-400 mb-1">Start Time (Local)</label>
                  <input
                    type="datetime-local"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full bg-[#27272a] border border-zinc-700 rounded-lg p-2.5 text-white focus:outline-none focus:border-amber-500 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-zinc-400 mb-1">End Time (Local)</label>
                  <input
                    type="datetime-local"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full bg-[#27272a] border border-zinc-700 rounded-lg p-2.5 text-white focus:outline-none focus:border-amber-500 text-sm"
                  />
                </div>
              </div>

              <div className="border-t border-zinc-800 my-2 pt-4">
                <h5 className="text-sm font-bold text-zinc-300 mb-3 flex items-center gap-2">
                  <Palette className="w-4 h-4" /> Theme & Sponsorship (Optional)
                </h5>

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1">Primary Color</label>
                    <div className="flex gap-2">
                      <input
                        type="color"
                        value={primaryColor}
                        onChange={(e) => setPrimaryColor(e.target.value)}
                        className="h-10 w-10 rounded cursor-pointer border-0 bg-transparent p-0"
                      />
                      <input
                        type="text"
                        value={primaryColor}
                        onChange={(e) => setPrimaryColor(e.target.value)}
                        className="flex-1 bg-[#27272a] border border-zinc-700 rounded-lg px-3 text-white focus:outline-none focus:border-amber-500 text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1 flex items-center gap-1">
                      <ImageIcon className="w-3 h-3" /> Logo URL
                    </label>
                    <input
                      type="url"
                      value={logoUrl}
                      onChange={(e) => setLogoUrl(e.target.value)}
                      placeholder="https://example.com/logo.png"
                      className="w-full bg-[#27272a] border border-zinc-700 rounded-lg p-2 text-white focus:outline-none focus:border-amber-500 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1">Sponsor Name</label>
                    <input
                      type="text"
                      value={sponsorName}
                      onChange={(e) => setSponsorName(e.target.value)}
                      placeholder="e.g. Churchill Downs / TVG"
                      className="w-full bg-[#27272a] border border-zinc-700 rounded-lg p-2 text-white focus:outline-none focus:border-amber-500 text-sm"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-zinc-800 flex items-center justify-between">
                {saveStatus && (
                  <span className={`text-xs ${saveStatus.type === 'success' ? 'text-green-500' : 'text-red-500'}`}>
                    {saveStatus.message}
                  </span>
                )}
                {!saveStatus && <div />}
                <button
                  onClick={handleSave}
                  disabled={isSaving}
                  className="flex items-center gap-2 bg-amber-500 hover:bg-amber-400 text-black px-4 py-2 rounded-lg font-bold transition-colors disabled:opacity-50"
                >
                  {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  {isEditing ? 'Save Changes' : 'Create Turf Challenge'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: List */}
        <div className="xl:col-span-2 space-y-4">
          <div className="flex items-center justify-between mb-4">
            <h4 className="text-lg text-zinc-200 font-medium flex items-center gap-2">
              <GiHorseHead className="w-5 h-5 text-amber-400" />
              Turf Challenges List
            </h4>
          </div>

          {segments.length === 0 ? (
            <div className="bg-[#1a1a1a] border border-[#27272a] rounded-xl p-8 text-center">
              <GiHorseHead className="w-10 h-10 text-zinc-600 mx-auto mb-2" />
              <p className="text-zinc-500">No Turf segments created yet.</p>
              <p className="text-xs text-zinc-600 mt-1">Use the Quick Setup Presets to launch a Turf Pick 5 or Pick 6 challenge.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {segments.map(segment => {
                const status = getSegmentStatus(segment.startTime, segment.endTime);

                return (
                  <div key={segment.id} className="bg-[#1a1a1a] border border-[#27272a] rounded-xl p-5 hover:border-amber-500/50 transition-colors">
                    <div className="flex justify-between items-start mb-3">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <h5 className="text-white font-bold text-lg">{segment.name}</h5>
                          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/40">
                            <GiHorseHead className="w-3 h-3" />
                            Turf {segment.legsCount || 5}
                          </span>
                        </div>
                        <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border ${status.color}`}>
                          {status.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleEdit(segment)}
                          className="p-1.5 text-zinc-400 hover:text-blue-400 hover:bg-blue-400/10 rounded transition-colors"
                          title="Edit"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDelete(segment.id)}
                          className="p-1.5 text-zinc-400 hover:text-red-400 hover:bg-red-400/10 rounded transition-colors"
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => setSelectedSegmentId(segment.id)}
                          className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-amber-300 bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 hover:border-amber-500/60 rounded-lg transition-colors"
                          title="Manage Races"
                        >
                          <GiHorseHead className="w-3.5 h-3.5" />
                          <span>Races</span>
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2 text-sm mb-4">
                      <div className="flex justify-between text-zinc-400">
                        <span>Start:</span>
                        <span className="text-zinc-200">{new Date(segment.startTime).toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between text-zinc-400">
                        <span>End:</span>
                        <span className="text-zinc-200">{new Date(segment.endTime).toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between text-zinc-400">
                        <span>Entry Fee:</span>
                        <span className="text-zinc-200 font-medium">{segment.cost !== undefined ? segment.cost : 10} Links</span>
                      </div>
                      <div className="flex justify-between text-zinc-400">
                        <span>Format:</span>
                        <span className="text-amber-400 font-semibold">{segment.legsCount || 5} Legs (Race by race)</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
