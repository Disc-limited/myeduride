// @ts-nocheck
'use client';

import { useEffect, useState, useMemo, useCallback } from 'react';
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

const CATEGORY_STYLES: Record<
  string,
  { label: string; bg: string; iconBg: string; text: string; border: string; pillBg: string; icon: any }
> = {
  public_holiday: {
    label: 'Public Holiday',
    bg: 'bg-amber-50/90',
    iconBg: 'bg-amber-100',
    text: 'text-amber-800',
    border: 'border-amber-300/70',
    pillBg: 'bg-amber-100/90 text-amber-800 border-amber-300/80',
    icon: Calendar,
  },
  urgent: {
    label: 'Urgent Advisory',
    bg: 'bg-rose-50/90',
    iconBg: 'bg-rose-100',
    text: 'text-rose-800',
    border: 'border-rose-300/70',
    pillBg: 'bg-rose-100/90 text-rose-800 border-rose-300/80',
    icon: AlertTriangle,
  },
  event: {
    label: 'School Event',
    bg: 'bg-emerald-50/90',
    iconBg: 'bg-emerald-100',
    text: 'text-emerald-800',
    border: 'border-emerald-300/70',
    pillBg: 'bg-emerald-100/90 text-emerald-800 border-emerald-300/80',
    icon: Sparkles,
  },
  emergency: {
    label: 'Emergency Alert',
    bg: 'bg-purple-50/90',
    iconBg: 'bg-purple-100',
    text: 'text-purple-800',
    border: 'border-purple-300/70',
    pillBg: 'bg-purple-100/90 text-purple-800 border-purple-300/80',
    icon: ShieldAlert,
  },
  general: {
    label: 'School Notice',
    bg: 'bg-sky-50/90',
    iconBg: 'bg-sky-100',
    text: 'text-sky-800',
    border: 'border-sky-300/70',
    pillBg: 'bg-sky-100/90 text-sky-800 border-sky-300/80',
    icon: Megaphone,
  },
  pricing: {
    label: 'City Fare Update',
    bg: 'bg-emerald-50/90',
    iconBg: 'bg-emerald-100',
    text: 'text-emerald-800',
    border: 'border-emerald-300/70',
    pillBg: 'bg-emerald-100/90 text-emerald-800 border-emerald-300/80',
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

  const persistLocalDismissedIds = useCallback(
    (newIds: string[]) => {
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
        // ignore storage quota errors
      }
    },
    [role, schoolId]
  );

  // Restore locally cached dismissed IDs on mount (fast optimistic hydration before server responds)
  useEffect(() => {
    try {
      const allRead = new Set<string>();
      const sess = getSession();
      const keys = [
        sess?.user_id ? `eduride_read_notices_${sess.user_id}` : '',
        sess?.user_id ? `eduride_dismissed_banners_${sess.user_id}` : '',
        schoolId ? `eduride_read_notices_${role}_${schoolId}` : '',
        `eduride_read_notices_${role}_all`,
        'eduride_read_notices_global',
      ].filter(Boolean);

      for (const k of keys) {
        const raw = localStorage.getItem(k);
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) parsed.forEach((id: string) => allRead.add(String(id)));
          } catch {}
        }
      }
      if (Array.isArray(readNoticeIds)) {
        readNoticeIds.forEach((id) => allRead.add(String(id)));
      }
      setDismissedIds(Array.from(allRead));
    } catch {
      // ignore
    }
  }, [role, schoolId, readNoticeIds]);

  // Listen for cross-component read/dismiss events (keeps sibling banners & inbox in instant sync)
  useEffect(() => {
    const onNoticesRead = (evt: Event) => {
      const ids = (evt as CustomEvent<{ ids?: string[] }>)?.detail?.ids;
      if (Array.isArray(ids) && ids.length > 0) {
        setDismissedIds((prev) => Array.from(new Set([...prev, ...ids.map(String)])));
      }
    };
    window.addEventListener('eduride:notices-read', onNoticesRead);
    return () => window.removeEventListener('eduride:notices-read', onNoticesRead);
  }, []);

  const fetchActiveNotices = useCallback(async () => {
    try {
      const url = `/api/school-notices/active?user_role=${encodeURIComponent(role)}${
        schoolId ? `&school_id=${encodeURIComponent(schoolId)}` : ''
      }&_t=${Date.now()}`;
      const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
      const data = await res.json();
      if (res.ok) {
        if (Array.isArray(data.read_notice_ids) && data.read_notice_ids.length > 0) {
          setDismissedIds((prev) => {
            const merged = Array.from(new Set([...prev, ...data.read_notice_ids.map(String)]));
            persistLocalDismissedIds(merged);
            return merged;
          });
        }
        if (Array.isArray(data.notices)) {
          setNotices(data.notices);
        }
      }
    } catch (err) {
      console.warn('[SchoolNoticeBanner] fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, [role, schoolId, persistLocalDismissedIds]);

  useEffect(() => {
    fetchActiveNotices();
    const interval = setInterval(fetchActiveNotices, 15000);
    return () => clearInterval(interval);
  }, [fetchActiveNotices]);

  const allDismissedSet = useMemo(() => {
    const s = new Set<string>(dismissedIds.map(String));
    if (Array.isArray(readNoticeIds)) {
      readNoticeIds.forEach((id) => s.add(String(id)));
    }
    return s;
  }, [dismissedIds, readNoticeIds]);

  const activeNotices = useMemo(
    () => notices.filter((n) => !n?.is_read && !allDismissedSet.has(String(n.id))),
    [notices, allDismissedSet]
  );

  // Clamp index safely whenever activeNotices shrinks
  useEffect(() => {
    if (currentIndex >= activeNotices.length && activeNotices.length > 0) {
      setCurrentIndex(activeNotices.length - 1);
    }
  }, [activeNotices.length, currentIndex]);

  if (loading || activeNotices.length === 0) return null;

  const safeIndex = Math.min(currentIndex, activeNotices.length - 1);
  const currentNotice = activeNotices[safeIndex] || activeNotices[0];
  const catConfig = CATEGORY_STYLES[currentNotice.category] || CATEGORY_STYLES.general;
  const CategoryIcon = catConfig.icon;

  const persistServerRead = (ids: string[]) => {
    if (!ids.length) return;
    fetch('/api/school-notices/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ notice_ids: ids }),
    }).catch((err) => console.warn('[SchoolNoticeBanner] persist read failed:', err));

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('eduride:notices-read', { detail: { ids } }));
    }
  };

  const handleDismiss = (id: string) => {
    const updated = Array.from(new Set([...dismissedIds, String(id)]));
    setDismissedIds(updated);
    persistLocalDismissedIds(updated);
    persistServerRead([String(id)]);
    if (onDismissNotice) {
      onDismissNotice(id);
    }
    if (safeIndex >= activeNotices.length - 1) {
      setCurrentIndex(Math.max(0, activeNotices.length - 2));
    }
  };

  const handleDismissAll = () => {
    const currentActiveIds = activeNotices.map((n) => String(n.id)).filter(Boolean);
    const updated = Array.from(new Set([...dismissedIds, ...currentActiveIds]));
    setDismissedIds(updated);
    persistLocalDismissedIds(updated);
    persistServerRead(currentActiveIds);
    if (onDismissAll) {
      onDismissAll();
    }
  };

  const formattedDate = currentNotice.created_at
    ? new Date(currentNotice.created_at).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

  return (
    <article
      aria-label={catConfig.label}
      className={`rounded-2xl sm:rounded-3xl border ${catConfig.border} ${catConfig.bg} p-4 sm:p-5 shadow-xs transition-all relative overflow-hidden ${className}`}
    >
      {/* Subtle decorative corner glow */}
      <div
        aria-hidden="true"
        className="absolute top-0 right-0 -mt-8 -mr-8 w-28 h-28 rounded-full bg-current opacity-[0.04] pointer-events-none"
      />

      {/* HEADER ROW: Category Icon + Pill + Timestamp on left; Close X anchored top-right */}
      <header className="flex items-start justify-between gap-2.5 relative z-10">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div
            aria-hidden="true"
            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl ${catConfig.iconBg} ${catConfig.text} border ${catConfig.border} flex items-center justify-center shrink-0`}
          >
            <CategoryIcon size={18} />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span
                className={`inline-flex items-center text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full border whitespace-nowrap ${catConfig.pillBg}`}
              >
                {catConfig.label}
              </span>
              {formattedDate && (
                <time
                  dateTime={currentNotice.created_at}
                  className="text-[11px] text-slate-500 font-medium whitespace-nowrap"
                >
                  {formattedDate}
                </time>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => handleDismiss(currentNotice.id)}
          className="w-8 h-8 rounded-full bg-white/90 hover:bg-white text-slate-500 hover:text-slate-800 border border-slate-200/90 flex items-center justify-center transition-colors cursor-pointer shrink-0 shadow-2xs"
          title="Dismiss notice"
          aria-label="Dismiss notice"
        >
          <X size={15} />
        </button>
      </header>

      {/* BODY: Full-width readable title and message (never crushed on mobile) */}
      <div className="mt-3 sm:pl-[50px] space-y-1.5 relative z-10 min-w-0">
        <h3 className="text-sm sm:text-base font-extrabold text-slate-900 leading-snug [text-wrap:balance] break-words">
          {currentNotice.title}
        </h3>

        <p className="text-xs sm:text-sm text-slate-700 font-medium leading-relaxed whitespace-pre-line break-words [text-wrap:pretty]">
          {currentNotice.message}
        </p>

        {currentNotice.media_url && (
          <div className="pt-1.5">
            <a
              href={currentNotice.media_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 hover:text-emerald-800 bg-white/90 hover:bg-white px-3 py-2 rounded-xl border border-emerald-200 shadow-2xs transition-colors"
            >
              <Paperclip size={14} className="shrink-0" />
              <span>View Attachment</span>
              <ExternalLink size={12} className="shrink-0" />
            </a>
          </div>
        )}
      </div>

      {/* FOOTER: Touch-friendly actions & pagination (wraps cleanly on 320px-375px screens) */}
      <footer className="mt-3.5 pt-3 sm:ml-[50px] border-t border-slate-900/10 flex flex-wrap items-center justify-between gap-2 relative z-10">
        <button
          type="button"
          onClick={() => handleDismiss(currentNotice.id)}
          className="inline-flex items-center justify-center gap-1.5 min-h-[36px] text-xs font-bold text-emerald-800 bg-white hover:bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-300 shadow-2xs transition-colors cursor-pointer"
        >
          <Check size={14} className="text-emerald-600 shrink-0" />
          <span>Mark as read</span>
        </button>

        {activeNotices.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-0.5 bg-white/95 rounded-xl p-0.5 border border-slate-200 text-xs font-bold text-slate-700 shadow-2xs">
              <button
                type="button"
                onClick={() =>
                  setCurrentIndex((prev) => (prev > 0 ? prev - 1 : activeNotices.length - 1))
                }
                className="w-8 h-8 flex items-center justify-center hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                title="Previous Notice"
                aria-label="Previous notice"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="px-1.5 text-[11px] font-mono tabular-nums whitespace-nowrap">
                {safeIndex + 1}/{activeNotices.length}
              </span>
              <button
                type="button"
                onClick={() =>
                  setCurrentIndex((prev) => (prev < activeNotices.length - 1 ? prev + 1 : 0))
                }
                className="w-8 h-8 flex items-center justify-center hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                title="Next Notice"
                aria-label="Next notice"
              >
                <ChevronRight size={15} />
              </button>
            </div>

            <button
              type="button"
              onClick={handleDismissAll}
              className="inline-flex items-center justify-center gap-1 min-h-[36px] px-3 py-1.5 text-xs font-bold text-slate-700 hover:text-rose-700 bg-white/95 hover:bg-rose-50 rounded-xl border border-slate-200 hover:border-rose-200 transition-colors cursor-pointer whitespace-nowrap shadow-2xs"
              title="Dismiss all active notices"
            >
              <CheckCheck size={14} className="shrink-0" />
              <span>Dismiss all</span>
            </button>
          </div>
        )}
      </footer>
    </article>
  );
}
