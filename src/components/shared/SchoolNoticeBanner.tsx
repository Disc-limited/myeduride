// @ts-nocheck
'use client';

import { useEffect, useState, useMemo } from 'react';
import {
  Megaphone,
  Calendar,
  AlertTriangle,
  Sparkles,
  ShieldAlert,
  X,
  ChevronRight,
  ChevronLeft,
  Paperclip,
  ExternalLink,
  Check,
  CheckCheck,
  Info
} from 'lucide-react';
import { getSession } from '@/lib/api';

interface SchoolNoticeBannerProps {
  role?: string;
  schoolId?: string;
  className?: string;
  readNoticeIds?: string[];
  onDismissNotice?: (id: string) => void;
  onDismissAll?: () => void;
}

const CATEGORY_STYLES: Record<string, { label: string; bg: string; text: string; border: string; icon: any }> = {
  public_holiday: {
    label: 'Public Holiday Announcement',
    bg: 'bg-amber-500/10',
    text: 'text-amber-700',
    border: 'border-amber-400/40',
    icon: Calendar,
  },
  urgent: {
    label: 'Urgent Advisory',
    bg: 'bg-rose-500/10',
    text: 'text-rose-700',
    border: 'border-rose-400/40',
    icon: AlertTriangle,
  },
  event: {
    label: 'School Event',
    bg: 'bg-emerald-500/10',
    text: 'text-emerald-700',
    border: 'border-emerald-400/40',
    icon: Sparkles,
  },
  emergency: {
    label: 'Emergency Safety Alert',
    bg: 'bg-purple-500/10',
    text: 'text-purple-700',
    border: 'border-purple-400/40',
    icon: ShieldAlert,
  },
  general: {
    label: 'School Notice',
    bg: 'bg-sky-500/10',
    text: 'text-sky-700',
    border: 'border-sky-400/40',
    icon: Megaphone,
  },
  pricing: {
    label: 'City Fare Update',
    bg: 'bg-emerald-500/10',
    text: 'text-emerald-800',
    border: 'border-emerald-400/40',
    icon: Megaphone,
  },
};

export default function SchoolNoticeBanner({
  role = 'parents',
  schoolId,
  className = '',
  readNoticeIds = [],
  onDismissNotice,
  onDismissAll,
}: SchoolNoticeBannerProps) {
  const [notices, setNotices] = useState<any[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  // Helper to persist dismissed IDs across all potential namespaces
  const persistDismissedIds = (newIds: string[]) => {
    try {
      const sess = getSession();
      if (sess?.user_id) {
        localStorage.setItem(`eduride_read_notices_${sess.user_id}`, JSON.stringify(newIds));
        localStorage.setItem(`eduride_dismissed_banners_${sess.user_id}`, JSON.stringify(newIds));
      }
      if (schoolId) {
        localStorage.setItem(`eduride_read_notices_${role}_${schoolId}`, JSON.stringify(newIds));
      }
      localStorage.setItem(`eduride_read_notices_${role}_all`, JSON.stringify(newIds));
      localStorage.setItem('eduride_read_notices_global', JSON.stringify(newIds));
    } catch {
      // ignore
    }
  };

  // Restore previously read/dismissed notices from persistent storage
  useEffect(() => {
    try {
      const allRead = new Set<string>();
      const sess = getSession();
      if (sess?.user_id) {
        const u1 = localStorage.getItem(`eduride_read_notices_${sess.user_id}`);
        if (u1) {
          try { JSON.parse(u1).forEach((id: string) => allRead.add(id)); } catch {}
        }
        const u2 = localStorage.getItem(`eduride_dismissed_banners_${sess.user_id}`);
        if (u2) {
          try { JSON.parse(u2).forEach((id: string) => allRead.add(id)); } catch {}
        }
      }
      if (schoolId) {
        const s1 = localStorage.getItem(`eduride_read_notices_${role}_${schoolId}`);
        if (s1) {
          try { JSON.parse(s1).forEach((id: string) => allRead.add(id)); } catch {}
        }
      }
      const s2 = localStorage.getItem(`eduride_read_notices_${role}_all`);
      if (s2) {
        try { JSON.parse(s2).forEach((id: string) => allRead.add(id)); } catch {}
      }
      const g = localStorage.getItem('eduride_read_notices_global');
      if (g) {
        try { JSON.parse(g).forEach((id: string) => allRead.add(id)); } catch {}
      }
      if (Array.isArray(readNoticeIds)) {
        readNoticeIds.forEach((id) => allRead.add(id));
      }
      setDismissedIds(Array.from(allRead));
    } catch {
      // ignore
    }
  }, [role, schoolId, readNoticeIds]);

  useEffect(() => {
    fetchActiveNotices();
    const interval = setInterval(fetchActiveNotices, 8000);
    return () => clearInterval(interval);
  }, [schoolId, role]);

  const fetchActiveNotices = async () => {
    try {
      const url = `/api/school-notices/active?user_role=${encodeURIComponent(role)}${
        schoolId ? `&school_id=${encodeURIComponent(schoolId)}` : ''
      }&_t=${Date.now()}`;
      const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data.notices) {
        setNotices((prev) => {
          if (data.notices.length > prev.length) {
            setCurrentIndex(0);
          }
          return data.notices;
        });
      }
    } catch (err) {
      console.warn('[SchoolNoticeBanner] fetch error:', err);
    } finally {
      setLoading(false);
    }
  };

  // Merge internal dismissed IDs with parent-provided readNoticeIds
  const allDismissedSet = useMemo(() => {
    const s = new Set<string>(dismissedIds);
    if (Array.isArray(readNoticeIds)) {
      readNoticeIds.forEach((id) => s.add(id));
    }
    return s;
  }, [dismissedIds, readNoticeIds]);

  const activeNotices = notices.filter((n) => !allDismissedSet.has(n.id));

  if (loading || activeNotices.length === 0) return null;

  const currentNotice = activeNotices[currentIndex] || activeNotices[0];
  const catConfig = CATEGORY_STYLES[currentNotice.category] || CATEGORY_STYLES.general;
  const CategoryIcon = catConfig.icon;

  const handleDismiss = (id: string) => {
    const updated = Array.from(new Set([...dismissedIds, id]));
    setDismissedIds(updated);
    persistDismissedIds(updated);
    if (onDismissNotice) {
      onDismissNotice(id);
    }
    if (currentIndex >= activeNotices.length - 1) {
      setCurrentIndex(Math.max(0, activeNotices.length - 2));
    }
  };

  const handleDismissAll = () => {
    const currentActiveIds = activeNotices.map((n) => n.id);
    const updated = Array.from(new Set([...dismissedIds, ...currentActiveIds]));
    setDismissedIds(updated);
    persistDismissedIds(updated);
    if (onDismissAll) {
      onDismissAll();
    }
  };

  return (
    <div
      className={`rounded-3xl border ${catConfig.border} ${catConfig.bg} p-5 md:p-6 shadow-sm transition-all relative overflow-hidden ${className}`}
    >
      {/* Decorative Accent Glow */}
      <div className="absolute top-0 right-0 -mt-8 -mr-8 w-32 h-32 rounded-full bg-current opacity-[0.03] pointer-events-none" />

      <div className="flex items-start justify-between gap-4">
        
        {/* LEFT: Category Icon & Content */}
        <div className="flex items-start gap-4 flex-1 min-w-0">
          <div
            className={`w-11 h-11 rounded-2xl ${catConfig.bg} ${catConfig.text} border ${catConfig.border} flex items-center justify-center shrink-0 shadow-xs mt-0.5`}
          >
            <CategoryIcon size={22} />
          </div>

          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${catConfig.border} ${catConfig.bg} ${catConfig.text}`}
              >
                {catConfig.label}
              </span>
              <span className="text-[11px] text-slate-500 font-mono font-medium">
                {new Date(currentNotice.created_at).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>

            <h3 className="text-sm md:text-base font-extrabold text-slate-900 leading-tight">
              {currentNotice.title}
            </h3>

            <p className="text-xs md:text-sm text-slate-700 font-medium leading-relaxed whitespace-pre-line break-words">
              {currentNotice.message}
            </p>

            <div className="pt-2 flex flex-wrap items-center gap-3">
              {currentNotice.media_url && (
                <a
                  href={currentNotice.media_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 hover:text-emerald-800 underline bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200"
                >
                  <Paperclip size={14} />
                  <span>View Notice Attachment / Document</span>
                  <ExternalLink size={12} />
                </a>
              )}
              <button
                type="button"
                onClick={() => handleDismiss(currentNotice.id)}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:text-emerald-800 bg-white/90 hover:bg-white px-3 py-1 rounded-xl border border-emerald-300 shadow-2xs transition-all cursor-pointer"
              >
                <Check size={13} className="text-emerald-600" />
                <span>Mark as read</span>
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT: Navigation & Dismiss Controls */}
        <div className="flex items-center gap-2 shrink-0 pt-0.5">
          {activeNotices.length > 1 && (
            <div className="flex items-center gap-1 bg-white/80 backdrop-blur rounded-xl p-1 border border-slate-200 text-xs font-bold text-slate-700">
              <button
                type="button"
                onClick={() => setCurrentIndex((prev) => (prev > 0 ? prev - 1 : activeNotices.length - 1))}
                className="p-1 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                title="Previous Notice"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="px-1 text-[11px] font-mono">
                {currentIndex + 1}/{activeNotices.length}
              </span>
              <button
                type="button"
                onClick={() => setCurrentIndex((prev) => (prev < activeNotices.length - 1 ? prev + 1 : 0))}
                className="p-1 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                title="Next Notice"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}

          {activeNotices.length > 1 && (
            <button
              type="button"
              onClick={handleDismissAll}
              className="px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:text-rose-600 bg-white/80 hover:bg-white rounded-xl border border-slate-200 transition-colors cursor-pointer"
              title="Dismiss all active notices"
            >
              Dismiss all
            </button>
          )}

          <button
            type="button"
            onClick={() => handleDismiss(currentNotice.id)}
            className="w-7 h-7 rounded-full bg-white/80 hover:bg-white text-slate-400 hover:text-slate-700 border border-slate-200 flex items-center justify-center transition-colors cursor-pointer"
            title="Dismiss notice"
          >
            <X size={14} />
          </button>
        </div>

      </div>
    </div>
  );
}
