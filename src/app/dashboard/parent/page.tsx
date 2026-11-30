// @ts-nocheck
'use client';

import { useEffect, useState, useRef } from 'react';
import { fetchData, getSession, logout } from '@/lib/api';
import { createClient } from '@/lib/supabase/client';
import {
  Bell,
  Users,
  LogOut,
  CheckCircle,
  Clock,
  AlertTriangle,
  ChevronRight,
  Car,
  Send,
  Calendar,
  MessageSquare,
  X,
  Paperclip,
  CheckCheck,
  ShieldCheck,
  Plus,
  Navigation,
  Bus,
  Phone,
  Shield,
  MapPin,
  Home,
  Settings,
} from 'lucide-react';
import { toast } from 'sonner';
import { showWhatsAppToast } from '@/lib/notifications/whatsapp-toast';
import { formatTimeLagos, formatDateTimeLagos, todayInLagos } from '@/lib/timezone';
import { photoSrc } from '@/lib/photo';
import { DAY_STATUS_LABELS } from '@/lib/attendance/status';
import PickupPersonsManager from '@/components/pickup/PickupPersonsManager';
import { useFileUpload } from '@/hooks/useFileUpload';
import { ChatAttachmentPreview } from '@/components/chat/ChatAttachmentPreview';
import { ChatMediaBubble } from '@/components/chat/ChatMediaBubble';
import { VoiceRecordButton } from '@/components/chat/VoiceRecordButton';
import { AccountSettingsModal } from '@/components/shared/AccountSettingsModal';
import { ProfileSettingsCard } from '@/components/shared/ProfileSettingsCard';
import { AccountSettingsCard } from '@/components/shared/AccountSettingsCard';
import SchoolNoticeBanner from '@/components/shared/SchoolNoticeBanner';
import SchoolNoticesInboxView from '@/components/shared/SchoolNoticesInboxView';
import { CityPricingReadOnlyPanel } from '@/components/shared/CityPricingPanel';

// Revamped Dashboard Components
import ParentHeader from '@/components/parent/ParentHeader';
import ParentSidebar, { ParentTabType } from '@/components/parent/ParentSidebar';
import SafetyConnectView from '@/components/parent/SafetyConnectView';
import ParentReportsOverviewView from '@/components/parent/ParentReportsOverviewView';
import ParentAttendanceView from '@/components/parent/ParentAttendanceView';
import HeroGreetingCard from '@/components/parent/HeroGreetingCard';
import LiveJourneyCard from '@/components/parent/LiveJourneyCard';
import TodaysHighlightsCard, { HighlightItem } from '@/components/parent/TodaysHighlightsCard';
import PromoBanner from '@/components/parent/PromoBanner';
import PickupAuthCard from '@/components/parent/PickupAuthCard';
import WalletCard from '@/components/parent/WalletCard';
import ParentWalletView from '@/components/parent/ParentWalletView';
import ChildrenGridCard from '@/components/parent/ChildrenGridCard';
import CancelTripModal from '@/components/parent/CancelTripModal';
import NotReadyYetModal from '@/components/parent/NotReadyYetModal';
import AttendanceWeekCard from '@/components/parent/AttendanceWeekCard';
import EduChatPreviewCard from '@/components/parent/EduChatPreviewCard';
import QuickActionsGrid from '@/components/parent/QuickActionsGrid';
import SchoolAnnouncementsCard from '@/components/parent/SchoolAnnouncementsCard';
import UpcomingEventsCard from '@/components/parent/UpcomingEventsCard';
import MigoAIFloatingWidget from '@/components/parent/MigoAIFloatingWidget';
import PickupAuthorizationModal from '@/components/parent/PickupAuthorizationModal';
import InteractiveLocationPickerModal from '@/components/shared/InteractiveLocationPickerModal';
import ParentRoutePinningWidget from '@/components/routes/ParentRoutePinningWidget';
import ParentLiveMovementView from '@/components/parent/ParentLiveMovementView';
import ParentMobileBottomNav from '@/components/parent/ParentMobileBottomNav';
import ParentVisitorGatePassModal from '@/components/parent/ParentVisitorGatePassModal';
import ChildProfileAttendanceModal from '@/components/parent/ChildProfileAttendanceModal';
import SchoolAnnouncementDetailModal from '@/components/parent/SchoolAnnouncementDetailModal';
import { showGmailNotificationToast } from '@/lib/notifications/gmail-toast';
import { playNotificationChime } from '@/lib/notifications/sound';

// Helper to sanitize internal technical metadata like [sender_id:...] and [Message from ...]
const cleanNotificationText = (text?: string) => {
  if (!text) return '';
  const cleaned = text
    .replace(/\[sender_id:[^\]]+\]/gi, '')
    .replace(/\[Message from [^\]]+\]:\s*/gi, '')
    .replace(/^\[[^\]]+\]\s*/g, '')
    .trim();
  return cleaned || text;
};

export default function ParentDashboard() {
  const [session, setSession] = useState(null);
  const [userName, setUserName] = useState('');
  const [userPhotoUrl, setUserPhotoUrl] = useState<string | null>(null);
  const [children, setChildren] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<ParentTabType>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get('tab');
      const hasRef =
        params.get('reference') ||
        params.get('ref') ||
        params.get('paymentReference') ||
        params.get('trxref') ||
        params.get('linkingreference');
      if (tabParam === 'wallet' || hasRef) {
        return 'wallet';
      }
      if (tabParam) return tabParam as ParentTabType;
    }
    return 'dashboard';
  });
  const [safetyPillar, setSafetyPillar] = useState<'school_escort' | 'myeduride_escort' | 'edrive'>('school_escort');
  const [searchQuery, setSearchQuery] = useState('');

  // Sidebar Collapse & Mobile Overlay State
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  // Modals state
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showNotifModal, setShowNotifModal] = useState(false);
  const [showPickupModal, setShowPickupModal] = useState(false);
  const [showAttendanceModal, setShowAttendanceModal] = useState(false);
  const [showEduChatModal, setShowEduChatModal] = useState(false);
  const [showMigoAI, setShowMigoAI] = useState(false);
  const [showWalletModal, setShowWalletModal] = useState(false);
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [locationModalChild, setLocationModalChild] = useState<any>(null);
  const [showCancelTripModal, setShowCancelTripModal] = useState(false);
  const [cancelTripChild, setCancelTripChild] = useState<any>(null);
  const [showNotReadyModal, setShowNotReadyModal] = useState(false);
  const [notReadyModalChild, setNotReadyModalChild] = useState<any>(null);
  const [showIdPassModal, setShowIdPassModal] = useState(false);
  const [selectedAnnouncementForModal, setSelectedAnnouncementForModal] = useState<any>(null);
  const [readNoticeIds, setReadNoticeIds] = useState<string[]>([]);
  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const isInitialNotifLoadRef = useRef<boolean>(true);

  // Pickup Form state
  const [pickupForm, setPickupForm] = useState({
    student_id: '',
    pickup_person_name: '',
    pickup_person_phone: '',
    relationship: '',
    notes: '',
    is_self: true,
  });
  const [submittingPickup, setSubmittingPickup] = useState(false);
  const [recentNotices, setRecentNotices] = useState([]);

  // Attendance History state
  const [selectedChild, setSelectedChild] = useState('');
  const [historyType, setHistoryType] = useState('daily');
  const [historyDate, setHistoryDate] = useState(todayInLagos());
  const [historyYear, setHistoryYear] = useState(String(new Date().getFullYear()));
  const [historyTerm, setHistoryTerm] = useState('1');
  const [historyData, setHistoryData] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Chat Form state
  const [messageForm, setMessageForm] = useState({
    student_id: '',
    recipient_type: 'teacher', // 'teacher' | 'school'
    message_text: '',
  });
  const [sendingMessage, setSendingMessage] = useState(false);
  const [chatHistory, setChatHistory] = useState([]);
  const [attachPhoto, setAttachPhoto] = useState(false);
  const [unreadEduChartCount, setUnreadEduChartCount] = useState(0);

  // File & Voice Upload
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { uploadFile, uploading: uploadingFile } = useFileUpload();
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);

  // Wallet State
  const [walletBalance, setWalletBalance] = useState(0);
  const [liveTrackingData, setLiveTrackingData] = useState<any>(null);
  const [schoolAnnouncements, setSchoolAnnouncements] = useState<any[]>([]);
  const [upcomingEvents, setUpcomingEvents] = useState<any[]>([]);
  const [schoolInfo, setSchoolInfo] = useState<{
    id?: string;
    name?: string;
    logo_url?: string | null;
    primary_color?: string | null;
  } | null>(null);

  // Fetch Live Tracking directly from Database
  const fetchLiveTracking = async (childId?: string) => {
    try {
      const url = childId ? `/api/parent/live-tracking?child_id=${childId}` : '/api/parent/live-tracking';
      const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        setLiveTrackingData(json);
      }
    } catch (e) {
      console.error('Failed to fetch live tracking data:', e);
    }
  };

  // Fetch unread chat count
  const fetchUnreadChatTotal = async () => {
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'unread_total' }),
      });
      const data = await res.json();
      if (data && typeof data.unread_total === 'number') {
        setUnreadEduChartCount(data.unread_total || 2);
      }
    } catch (e) {
      console.error('Failed to fetch unread chat count:', e);
    }
  };

  // Load chat history for selected student
  const loadChatHistory = async (studentId: string) => {
    if (!studentId) return;
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action: 'history',
          params: { student_id: studentId },
        }),
      });
      const data = await res.json();
      if (res.ok && !data.error) {
        setChatHistory(data.messages || []);
        fetchUnreadChatTotal();
      }
    } catch (e) {
      console.error('Failed to load chat history:', e);
    }
  };

  // Listen for real-time chat messages
  useEffect(() => {
    const studentId = messageForm.student_id || (children?.[0]?.id || '');
    if (!studentId) return;

    loadChatHistory(studentId);

    const sess = getSession();
    if (!sess?.user_id) return;

    const supabase = createClient();
    const channel = supabase
      .channel(`parent-chat:${studentId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'chat_messages',
          filter: `student_id=eq.${studentId}`,
        },
        (payload) => {
          const newMsg = payload.new;
          const formatted = {
            id: newMsg.id,
            created_at: newMsg.created_at,
            message: newMsg.content,
            content: newMsg.content,
            media_url: newMsg.media_url || null,
            media_type: newMsg.media_type || null,
            sender_id: newMsg.sender_id,
            recipient_type: newMsg.recipient_type,
            sender_name: newMsg.sender_name,
            is_read: true,
            title: newMsg.title || null,
          };

          setChatHistory((prev) => {
            if (prev.some((m) => m.id === formatted.id)) return prev;
            return [...prev, formatted];
          });

          if (newMsg.sender_id !== sess.user_id) {
            fetch('/api/chat', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({
                action: 'mark_read',
                params: { student_id: studentId },
              }),
            }).catch(() => {});
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'chat_messages',
          filter: `student_id=eq.${studentId}`,
        },
        (payload) => {
          const updatedMsg = payload.new;
          setChatHistory((prev) =>
            prev.map((m) => (m.id === updatedMsg.id ? { ...m, is_read: updatedMsg.is_read } : m))
          );
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [messageForm.student_id, children]);

  // Real-time 5-minute Doorstep Proximity Alert Subscription
  useEffect(() => {
    if (!children.length) return;
    const supabase = createClient();
    const channels = children.map((kid: any) => {
      const ch = supabase.channel(`parent:student_${kid.id}`);
      ch.on(
        'broadcast',
        { event: 'escort_proximity_5min' },
        (payload: any) => {
          const alert = payload.payload;
          try {
            if (typeof window !== 'undefined' && 'vibrate' in navigator) {
              navigator.vibrate([200, 100, 200]);
            }
            const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(587.33, audioCtx.currentTime); // D5
            osc.frequency.exponentialRampToValueAtTime(880, audioCtx.currentTime + 0.3); // A5
            gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.5);
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.start();
            osc.stop(audioCtx.currentTime + 0.5);
          } catch {
            // Audio context not allowed or unsupported
          }

          const childName = alert?.student_name || kid.first_name || 'Your child';
          toast.warning(
            `🔔 ${childName}'s escort is ~5 minutes away!`,
            {
              duration: 12000,
              description: `Escort ${alert?.escort_name || 'team'} is approaching your doorstep (${Math.round((alert?.distance_meters || 1200) / 100) * 100}m away). Please get ${childName} ready.`,
            }
          );
        }
      ).subscribe();
      return ch;
    });

    return () => {
      channels.forEach((ch) => supabase.removeChannel(ch));
    };
  }, [children]);

  // Real-time Notification Listener with Chime Alert & Gmail-style Toast
  useEffect(() => {
    const sess = getSession();
    if (!sess?.user_id) return;

    const supabase = createClient();
    const channel = supabase
      .channel(`parent-notifications:${sess.user_id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${sess.user_id}`,
        },
        (payload: any) => {
          const newNotif = payload.new;
          if (!newNotif || seenNotifIdsRef.current.has(newNotif.id)) return;
          seenNotifIdsRef.current.add(newNotif.id);

          setNotifications((prev) => [newNotif, ...(prev || [])]);

          // Pop up Gmail-style notification toast with sound chime!
          showGmailNotificationToast({
            id: newNotif.id,
            title: cleanNotificationText(newNotif.title) || 'New Notification',
            message: cleanNotificationText(newNotif.message) || '',
            tag: (newNotif.type || 'Alert').replace(/_/g, ' '),
            timeStr: 'Just now',
            playSound: true,
            onOpen: () => {
              markRead(newNotif.id);
              setShowNotifModal(true);
            },
            onDismiss: () => {
              markRead(newNotif.id);
            },
          });
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${sess.user_id}`,
        },
        (payload: any) => {
          const updated = payload.new;
          setNotifications((prev) =>
            (prev || []).map((n) => (n.id === updated.id ? { ...n, ...updated } : n))
          );
        }
      )
      .subscribe();

    // Background polling fallback every 20 seconds for new unread notifications
    const pollInterval = setInterval(async () => {
      try {
        const res = await fetchData('get_parent_notifications');
        const latest = res?.notifications || [];
        if (!Array.isArray(latest)) return;

        latest.forEach((n: any) => {
          if (!seenNotifIdsRef.current.has(n.id)) {
            seenNotifIdsRef.current.add(n.id);
            // If it's unread and arrived after initial load, pop up and play chime!
            if (!n.is_read && !isInitialNotifLoadRef.current) {
              showGmailNotificationToast({
                id: n.id,
                title: cleanNotificationText(n.title) || 'New Notification',
                message: cleanNotificationText(n.message) || '',
                tag: (n.type || 'Alert').replace(/_/g, ' '),
                timeStr: 'Just now',
                playSound: true,
                onOpen: () => {
                  markRead(n.id);
                  setShowNotifModal(true);
                },
                onDismiss: () => {
                  markRead(n.id);
                },
              });
            }
          }
        });
        setNotifications(latest);
      } catch {
        // ignore
      }
    }, 20000);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(pollInterval);
    };
  }, [session?.user_id]);

  const formatTimeAgo = (iso?: string) => {
    if (!iso) return '';
    const diff = Date.now() - new Date(iso).getTime();
    if (Number.isNaN(diff)) return '';
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${Math.max(mins, 1)} min ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
    const days = Math.floor(hrs / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
  };

  const mapSchoolNotices = (rows: any[] = []) =>
    rows.slice(0, 4).map((n) => ({
      id: n.id,
      title: n.title || 'School notice',
      desc: n.message || n.body || n.content || '',
      tag: n.category || n.notice_type || 'Notice',
      tagColor: 'emerald' as const,
      timeAgo: formatTimeAgo(n.created_at || n.published_at),
    }));

  const mapCalendarEvents = (rows: any[] = []) => {
    const today = todayInLagos();
    return rows
      .filter((evt) => String(evt.start_date || evt.calendar_date || '') >= today)
      .slice(0, 4)
      .map((evt) => {
        const dateStr = String(evt.start_date || evt.calendar_date || today);
        const d = new Date(`${dateStr}T12:00:00`);
        return {
          id: evt.id || dateStr,
          month: d.toLocaleString('en-US', { month: 'short' }).toUpperCase(),
          day: String(d.getDate()).padStart(2, '0'),
          title: evt.title || 'School event',
          timeRange: evt.description || 'All day',
          tag: String(evt.day_type || 'event').replace(/_/g, ' '),
          tagColor: evt.day_type === 'public_holiday' ? 'orange' : evt.day_type === 'school_event' ? 'blue' : 'purple',
        };
      });
  };

  // Load Parent Data — paint home as soon as children arrive; defer notices/chat/tracking
  const loadData = async () => {
    try {
      const kidsRes = await fetchData('get_parent_children').catch(() => ({ children: [] }));
      const kids = kidsRes?.children || [];
      setChildren(kids);

      const sess = getSession();
      const firstSchool = kids.find((k: any) => k?.school?.name)?.school || kids[0]?.school;
      if (firstSchool) {
        setSchoolInfo({
          id: firstSchool.id,
          name: firstSchool.name,
          logo_url: firstSchool.logo_url || null,
          primary_color: firstSchool.primary_color || null,
        });
      }

      if (kids[0]) {
        const firstId = kids[0].id;
        setSelectedChild((c) => c || firstId);
        setMessageForm((f) => ({ ...f, student_id: f.student_id || firstId }));
        setPickupForm((f) => ({
          ...f,
          student_id: f.student_id || firstId,
          pickup_person_name: f.is_self ? (sess?.full_name || '') : f.pickup_person_name,
        }));
        fetchLiveTracking(firstId);
      } else {
        fetchLiveTracking();
      }

      const schoolId = kids[0]?.school_id || firstSchool?.id || sess?.roles?.find((r: any) => r.school_id)?.school_id;
      if (schoolId) {
        // If logo_url wasn't loaded via student join, fetch school branding directly
        if (!firstSchool?.logo_url) {
          fetch(`/api/public/school-branding?school_id=${encodeURIComponent(schoolId)}`, {
            credentials: 'include',
            cache: 'no-store',
          })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
              if (data?.school?.name) {
                setSchoolInfo((prev) => ({
                  id: data.school.id || prev?.id || schoolId,
                  name: data.school.name || prev?.name || 'School Campus',
                  logo_url: data.school.logo_url || prev?.logo_url || null,
                  primary_color: prev?.primary_color || null,
                }));
              }
            })
            .catch(() => {});
        }
        fetch(`/api/school-notices/active?include_read=true&user_role=parents&school_id=${encodeURIComponent(schoolId)}`, {
          credentials: 'include',
          cache: 'no-store',
        })
          .then((res) => (res.ok ? res.json() : { notices: [], read_notice_ids: [] }))
          .then((payload) => {
            setSchoolAnnouncements(mapSchoolNotices(payload?.notices || []));
            if (Array.isArray(payload?.read_notice_ids) && payload.read_notice_ids.length > 0) {
              setReadNoticeIds((prev) => Array.from(new Set([...prev, ...payload.read_notice_ids])));
            }
          })
          .catch(() => setSchoolAnnouncements([]));

        fetch(`/api/schools/calendar?school_id=${encodeURIComponent(schoolId)}`, {
          credentials: 'include',
          cache: 'no-store',
        })
          .then((res) => (res.ok ? res.json() : { events: [] }))
          .then((payload) => setUpcomingEvents(mapCalendarEvents(payload?.events || payload?.days || [])))
          .catch(() => setUpcomingEvents([]));
      } else {
        setSchoolAnnouncements([]);
        setUpcomingEvents([]);
      }
    } catch (err) {
      console.error('Error loading parent data:', err);
    } finally {
      setLoading(false);
    }

    // Secondary loads after first paint
    Promise.all([
      fetchData('get_parent_notifications').catch(() => ({ notifications: [] })),
      fetchData('get_parent_wallet').catch(() => ({ balance: 0 })),
      fetch('/api/parents/pickup-notice', { credentials: 'include', cache: 'no-store' })
        .then(async (res) => (res.ok ? res.json() : { notices: [] }))
        .catch(() => ({ notices: [] })),
      fetchUnreadChatTotal().catch(() => {}),
    ]).then(([notifRes, walletRes, noticeData]) => {
      const notifs = notifRes?.notifications || [];
      setNotifications(notifs);
      // Register all existing notifications so previously read or existing alerts NEVER pop up on sign-in
      notifs.forEach((n: any) => seenNotifIdsRef.current.add(n.id));
      isInitialNotifLoadRef.current = false;

      setWalletBalance(Number(walletRes?.balance || 0));
      setRecentNotices(noticeData?.notices || []);
    });
  };

  useEffect(() => {
    if (selectedChild) {
      fetchLiveTracking(selectedChild);
    }
  }, [selectedChild]);

  useEffect(() => {
    const sess = getSession();
    setSession(sess);
    if (sess) {
      setUserName(sess.full_name || sess.username || 'Parent');
      setUserPhotoUrl(sess.photo_url || sess.avatar_url || null);
      try {
        const allIds = new Set<string>();
        const s1 = localStorage.getItem(`eduride_read_notices_${sess.user_id || 'parent'}`);
        if (s1) {
          try { JSON.parse(s1).forEach((id: string) => allIds.add(id)); } catch {}
        }
        const s2 = localStorage.getItem(`eduride_dismissed_banners_${sess.user_id}`);
        if (s2) {
          try { JSON.parse(s2).forEach((id: string) => allIds.add(id)); } catch {}
        }
        const s3 = localStorage.getItem('eduride_read_notices_global');
        if (s3) {
          try { JSON.parse(s3).forEach((id: string) => allIds.add(id)); } catch {}
        }
        setReadNoticeIds(Array.from(allIds));
      } catch {
        // ignore
      }
      loadData();
    } else {
      setLoading(false);
    }
  }, []);

  // Synchronize activeTab with URL parameters (?tab=wallet or SeerBit redirect references)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get('tab');
      const hasRef =
        params.get('reference') ||
        params.get('ref') ||
        params.get('paymentReference') ||
        params.get('trxref') ||
        params.get('linkingreference');

      if (tabParam === 'wallet' || hasRef) {
        setActiveTab('wallet');
      } else if (tabParam) {
        setActiveTab(tabParam as ParentTabType);
      }
    }
  }, []);

  const handleTabChange = (tab: ParentTabType, openFund: boolean = false) => {
    setActiveTab(tab);
    if (tab === 'wallet') {
      setShowWalletModal(openFund);
    }
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (tab === 'dashboard') {
        url.searchParams.delete('tab');
      } else {
        url.searchParams.set('tab', tab);
      }
      window.history.replaceState({}, '', url.toString());
    }
  };

  // Send EduChat message
  const handleSendMessage = async () => {
    const studentId = messageForm.student_id || (children?.[0]?.id || '');
    if (!studentId) {
      toast.error('Please link a child first');
      return;
    }
    if (!messageForm.message_text.trim() && !selectedFile) {
      toast.error('Message content or attachment cannot be empty');
      return;
    }

    setSendingMessage(true);
    try {
      let mediaUrl = null;
      let mediaType = null;

      if (selectedFile) {
        const uploadResult = await uploadFile(selectedFile);
        if (!uploadResult) {
          throw new Error('Failed to upload attachment');
        }
        mediaUrl = uploadResult.url;
        mediaType = uploadResult.mediaType;
      }

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action: 'send',
          params: {
            student_id: studentId,
            recipient_type: messageForm.recipient_type,
            message_text: messageForm.message_text,
            attach_profile_photo: attachPhoto,
            media_url: mediaUrl,
            media_type: mediaType,
          },
        }),
      });
      const data = await res.json();
      if (res.ok && !data.error) {
        toast.success('Message sent successfully!');
        setMessageForm((prev) => ({ ...prev, message_text: '' }));
        setAttachPhoto(false);
        setSelectedFile(null);
        await loadChatHistory(studentId);
      } else {
        toast.error(data.error || 'Failed to send message');
      }
    } catch (e: any) {
      toast.error(e?.message || 'An error occurred. Please try again.');
    }
    setSendingMessage(false);
  };

  // Submit pickup authorization notice
  const submitNotifySchool = async () => {
    if (!pickupForm.student_id || !pickupForm.pickup_person_name.trim()) {
      toast.error('Select child and specify pickup person');
      return;
    }
    setSubmittingPickup(true);
    const msg = `Today, ${pickupForm.pickup_person_name.trim()} will pick up my child.${
      pickupForm.pickup_person_phone ? ` Phone: ${pickupForm.pickup_person_phone}` : ''
    }`;
    try {
      const res = await fetch('/api/pickup-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          student_id: pickupForm.student_id,
          pickup_person_name: pickupForm.pickup_person_name.trim(),
          pickup_person_phone: pickupForm.pickup_person_phone,
          message: msg,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);

      await fetch('/api/parents/pickup-notice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          student_id: pickupForm.student_id,
          pickup_person_name: pickupForm.pickup_person_name.trim(),
          pickup_person_phone: pickupForm.pickup_person_phone,
          relationship: pickupForm.relationship,
          notes: pickupForm.notes,
          is_self: pickupForm.is_self,
        }),
      });

      toast.success('School admin and gate officers notified!');
      setPickupForm((f) => ({ ...f, notes: '', relationship: '' }));
      const noticeRes = await fetch('/api/parents/pickup-notice', { credentials: 'include' });
      const noticeData = await noticeRes.json();
      setRecentNotices(noticeData?.notices || []);
      setShowPickupModal(false);
    } catch (e: any) {
      toast.error(e.message || 'Failed to notify school');
    }
    setSubmittingPickup(false);
  };

  // Load attendance history
  const loadAttendanceHistory = async () => {
    if (!selectedChild) return;
    setHistoryLoading(true);
    try {
      const params = new URLSearchParams({
        student_id: selectedChild,
        type: historyType,
        date: historyDate,
      });
      if (historyType === 'yearly') {
        params.set('year', historyYear);
        if (historyTerm) params.set('term', historyTerm);
      }
      const res = await fetch(`/api/parent/attendance-history?${params}`, { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setHistoryData(data);
    } catch (e: any) {
      toast.error(e.message || 'Could not load attendance history');
      setHistoryData(null);
    }
    setHistoryLoading(false);
  };

  useEffect(() => {
    if (showAttendanceModal && selectedChild) {
      loadAttendanceHistory();
    }
  }, [showAttendanceModal, selectedChild, historyType, historyDate, historyYear, historyTerm]);

  const markRead = async (id: string) => {
    try {
      await fetchData('mark_notification_read', { notification_id: id });
    } catch (err) {
      console.error('Error marking notification read in DB:', err);
    }
    setNotifications((prev) => (prev || []).map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    try {
      const sess = getSession();
      const storageKey = `eduride_read_notifs_${sess?.user_id || 'parent'}`;
      const saved = localStorage.getItem(storageKey);
      const existing = saved ? JSON.parse(saved) : [];
      if (!existing.includes(id)) {
        existing.push(id);
        localStorage.setItem(storageKey, JSON.stringify(existing));
      }
    } catch {
      // ignore
    }
  };

  const markAllRead = async () => {
    try {
      await fetchData('mark_all_notifications_read');
    } catch (err) {
      console.error('Error marking all notifications read:', err);
    }
    setNotifications((prev) => (prev || []).map((n: any) => ({ ...n, is_read: true })));

    // Also mark all school announcements as read
    markAllNoticesRead();

    try {
      const sess = getSession();
      if (sess?.user_id) {
        const notifIds = (notifications || []).map((n: any) => n.id);
        localStorage.setItem(`eduride_read_notifs_${sess.user_id}`, JSON.stringify(notifIds));
      }
    } catch {
      // ignore
    }
  };

  const markNoticeRead = (noticeId: string) => {
    setReadNoticeIds((prev) => {
      const updated = Array.from(new Set([...prev, noticeId]));
      try {
        const sess = getSession();
        if (sess?.user_id) {
          localStorage.setItem(`eduride_read_notices_${sess.user_id}`, JSON.stringify(updated));
          localStorage.setItem(`eduride_dismissed_banners_${sess.user_id}`, JSON.stringify(updated));
        }
        if (currentSchool?.id) {
          localStorage.setItem(`eduride_read_notices_parents_${currentSchool.id}`, JSON.stringify(updated));
        }
        localStorage.setItem('eduride_read_notices_parents_all', JSON.stringify(updated));
        localStorage.setItem('eduride_read_notices_global', JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
    fetch('/api/school-notices/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ notice_ids: [noticeId] }),
    }).catch(() => {});
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('eduride:notices-read', { detail: { ids: [noticeId] } }));
    }
  };

  const markAllNoticesRead = () => {
    const allNoticeIds = (schoolAnnouncements || []).map((a: any) => a.id).filter(Boolean);
    setReadNoticeIds((prev) => {
      const updated = Array.from(new Set([...prev, ...allNoticeIds]));
      try {
        const sess = getSession();
        if (sess?.user_id) {
          localStorage.setItem(`eduride_read_notices_${sess.user_id}`, JSON.stringify(updated));
          localStorage.setItem(`eduride_dismissed_banners_${sess.user_id}`, JSON.stringify(updated));
        }
        if (currentSchool?.id) {
          localStorage.setItem(`eduride_read_notices_parents_${currentSchool.id}`, JSON.stringify(updated));
        }
        localStorage.setItem('eduride_read_notices_parents_all', JSON.stringify(updated));
        localStorage.setItem('eduride_read_notices_global', JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
    if (allNoticeIds.length > 0) {
      fetch('/api/school-notices/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ notice_ids: allNoticeIds }),
      }).catch(() => {});
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('eduride:notices-read', { detail: { ids: allNoticeIds } }));
      }
    }
    fetch('/api/notifications/inbox', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mark_all: true, school_id: currentSchool?.id || schoolInfo?.id }),
    }).catch(() => {});
  };

  const safeNotifications = notifications || [];
  const safeChildren = children || [];
  const safeNotices = recentNotices || [];

  const activeChild = safeChildren.find((c: any) => c.id === selectedChild) || safeChildren[0] || null;
  const currentSchool = {
    id: activeChild?.school?.id || schoolInfo?.id,
    name: activeChild?.school?.name || schoolInfo?.name,
    logo_url: activeChild?.school?.logo_url ?? schoolInfo?.logo_url ?? null,
    primary_color: activeChild?.school?.primary_color || schoolInfo?.primary_color || null,
  };

  const unreadNotifsCount = safeNotifications.filter((n) => !n?.is_read).length;

  // Handle Quick Actions
  const handleQuickAction = (key: string) => {
    switch (key) {
      case 'safety_connect':
        setSafetyPillar('school_escort');
        setActiveTab('safety');
        break;
      case 'school_escort':
        setSafetyPillar('school_escort');
        setActiveTab('safety');
        break;
      case 'book_ride':
        setSafetyPillar('myeduride_escort');
        setActiveTab('safety');
        break;
      case 'track_vehicle':
        setActiveTab('live');
        break;
      case 'authorize_pickup':
        setShowPickupModal(true);
        break;
      case 'digital_id_pass':
        setShowIdPassModal(true);
        break;
      case 'pin_house':
        setLocationModalChild(safeChildren[0] || null);
        setShowLocationModal(true);
        break;
      case 'chat_school':
        setShowEduChatModal(true);
        break;
      case 'fund_wallet':
        setActiveTab('wallet');
        setShowWalletModal(true);
        break;
      case 'journey_history':
        setActiveTab('live');
        break;
      case 'attendance_report':
        setActiveTab('attendance');
        break;
      case 'ask_migo':
        setShowMigoAI(true);
        break;
      default:
        break;
    }
  };

  // Safe time formatting helper
  const safeFormatTime = (timeStr?: string) => {
    if (!timeStr) return '—';
    try {
      return formatTimeLagos(timeStr);
    } catch {
      return '—';
    }
  };

  // Map real notifications or highlights for Today's Highlights card (with sanitized clean text)
  // Only display unread updates or updates that actually occurred today, eliminating stale read notices
  const todayDateStr = todayInLagos();
  const todaysActiveNotifications = safeNotifications.filter((n: any) => {
    if (!n?.is_read) return true;
    const notifDate = n?.created_at ? String(n.created_at).slice(0, 10) : '';
    return notifDate === todayDateStr;
  });

  const highlightsList: HighlightItem[] = todaysActiveNotifications.slice(0, 5).map((n: any) => ({
    id: n.id,
    time: safeFormatTime(n.created_at),
    text: cleanNotificationText(n.message || n.title || 'Child update logged'),
    type:
      n.type === 'arrival'
        ? 'checkin'
        : n.type === 'departure'
        ? 'escort'
        : n.type === 'late'
        ? 'announcement'
        : 'checkin',
  }));

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-3 border-emerald-600 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-bold text-slate-500 tracking-wide uppercase">
            Loading MyEduRide Dashboard...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-slate-50/80 text-slate-900 flex font-sans selection:bg-emerald-500 selection:text-white">
      {/* Sticky Left Sidebar Navigation (Stretches Full Height h-screen) */}
      <div className="hidden lg:block">
        <ParentSidebar
          activeTab={activeTab}
          setActiveTab={(tab) => {
            handleTabChange(tab);
            if (tab === 'children') setSelectedChild(safeChildren[0]?.id || '');
            if (tab === 'educhat') setShowEduChatModal(true);
            if (tab === 'edrive') {
              setSafetyPillar('edrive');
              setActiveTab('safety');
            }
            if (tab === 'migoai') setShowMigoAI(true);
            if (tab === 'settings') setShowAccountModal(true);
          }}
          activeSafetyPillar={safetyPillar}
          onSelectSafetyPillar={(pillar) => {
            setSafetyPillar(pillar);
            handleTabChange('safety');
          }}
          unreadChatCount={unreadEduChartCount}
          onOpenIdPass={() => setShowIdPassModal(true)}
          onOpenAccountSettings={() => setShowAccountModal(true)}
          isCollapsed={isSidebarCollapsed}
          onToggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
          schoolInfo={currentSchool}
        />
      </div>

      {/* Mobile Sidebar Overlay Drawer */}
      {isMobileSidebarOpen && (
        <ParentSidebar
          activeTab={activeTab}
          setActiveTab={(tab) => {
            handleTabChange(tab);
            if (tab === 'children') setSelectedChild(safeChildren[0]?.id || '');
            if (tab === 'educhat') setShowEduChatModal(true);
            if (tab === 'edrive') {
              setSafetyPillar('edrive');
              setActiveTab('safety');
            }
            if (tab === 'migoai') setShowMigoAI(true);
            if (tab === 'settings') setShowAccountModal(true);
          }}
          activeSafetyPillar={safetyPillar}
          onSelectSafetyPillar={(pillar) => {
            setSafetyPillar(pillar);
            handleTabChange('safety');
          }}
          unreadChatCount={unreadEduChartCount}
          onOpenIdPass={() => setShowIdPassModal(true)}
          onOpenAccountSettings={() => setShowAccountModal(true)}
          isMobileDrawer={true}
          onCloseMobileDrawer={() => setIsMobileSidebarOpen(false)}
          schoolInfo={currentSchool}
        />
      )}

      {/* Right Column: Top Navbar Header + Main Content Dashboard Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {/* Top Navbar Header */}
        <ParentHeader
          userName={userName}
          userPhotoUrl={userPhotoUrl}
          unreadNotifsCount={unreadNotifsCount}
          unreadChatCount={unreadEduChartCount}
          onOpenNotifications={() => setShowNotifModal(true)}
          onOpenChat={() => setShowEduChatModal(true)}
          onOpenMigoAI={() => setShowMigoAI(!showMigoAI)}
          onOpenAccountSettings={() => setShowAccountModal(true)}
          onOpenIdPass={() => setShowIdPassModal(true)}
          onToggleMobileSidebar={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          schoolInfo={currentSchool}
        />
        {/* Main Content Dashboard - EXACT 9-COL / 3-COL STRUCTURE */}
        <main className="flex-1 min-w-0 p-3 sm:p-5 lg:p-6 pb-24 lg:pb-6 overflow-y-auto">
          {activeTab === 'live' ? (
            <div className="max-w-[1600px] mx-auto space-y-5">
              <ParentLiveMovementView
                childrenList={safeChildren}
                initialChildId={selectedChild || safeChildren[0]?.id}
                onOpenChat={() => setShowEduChatModal(true)}
                onOpenPinHouse={(ch) => {
                  setLocationModalChild(ch || safeChildren[0] || null);
                  setShowLocationModal(true);
                }}
                onNotReadyYet={(ch) => {
                  setNotReadyModalChild(ch || safeChildren.find((c) => c.id === selectedChild) || safeChildren[0] || null);
                  setShowNotReadyModal(true);
                }}
              />
            </div>
          ) : activeTab === 'notices' ? (
            <div className="max-w-[1600px] mx-auto space-y-5">
              <SchoolNoticesInboxView role="parents" schoolId={currentSchool?.id || schoolInfo?.id || ''} />
            </div>
          ) : activeTab === 'safety' || activeTab === 'edrive' ? (
            <div className="max-w-[1600px] mx-auto space-y-5">
              <SafetyConnectView
                initialTab={activeTab === 'edrive' ? 'edrive' : safetyPillar}
                childrenList={safeChildren}
                initialChildId={selectedChild || safeChildren[0]?.id}
                onClose={() => setActiveTab('dashboard')}
              />
            </div>
          ) : activeTab === 'reports' ? (
            <div className="max-w-[1600px] mx-auto space-y-5">
              <ParentReportsOverviewView
                childrenList={safeChildren}
                onSelectTab={(tab) => setActiveTab(tab as any)}
              />
            </div>
          ) : activeTab === 'attendance' ? (
            <div className="max-w-[1600px] mx-auto space-y-5">
              <ParentAttendanceView childrenList={safeChildren} />
            </div>
          ) : activeTab === 'pricing' ? (
            <div className="max-w-5xl mx-auto space-y-5">
              <CityPricingReadOnlyPanel title="City Transport Pricing" />
            </div>
          ) : activeTab === 'wallet' ? (
            <div className="max-w-[1600px] mx-auto space-y-5">
              <ParentWalletView
                onBalanceUpdated={(newBal) => setWalletBalance(newBal)}
                openFundOnMount={showWalletModal}
              />
            </div>
          ) : activeTab === 'settings' ? (
            <div className="max-w-3xl mx-auto space-y-6">
              <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200/80 shadow-xs space-y-6">
                <div className="flex items-center gap-3.5 pb-5 border-b border-slate-100">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center font-black shrink-0">
                    <Settings size={24} />
                  </div>
                  <div>
                    <h1 className="text-xl font-black text-slate-900 tracking-tight">Account Settings</h1>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      Manage your personal profile, email, phone number, login credentials, and security preferences.
                    </p>
                  </div>
                </div>

                <div className="space-y-8">
                  <div>
                    <ProfileSettingsCard
                      onSuccess={() => {
                        const s = getSession();
                        if (s?.full_name) setUserName(s.full_name);
                        if (s?.photo_url || (s as any)?.avatar_url) setUserPhotoUrl(s?.photo_url || (s as any)?.avatar_url);
                      }}
                    />
                  </div>

                  <div className="pt-6 border-t border-slate-100">
                    <AccountSettingsCard />
                  </div>
                </div>
              </div>
            </div>
          ) : activeTab === 'children' || activeTab === 'pin_house' ? (
            <div className="max-w-[1600px] mx-auto space-y-6">
              {/* Children Section Header */}
              <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-teal-100 text-teal-800 flex items-center justify-center font-black shrink-0">
                    <MapPin size={24} />
                  </div>
                  <div>
                    <h1 className="text-xl font-black text-slate-900 tracking-tight">
                      My Children &amp; House Pickup Locations
                    </h1>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      Pin doorstep house coordinates for each child so assigned school escorts, bus drivers, and school admins have exact turn-by-turn navigation.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setLocationModalChild(safeChildren[0] || null);
                    setShowLocationModal(true);
                  }}
                  className="px-5 py-3 rounded-2xl bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer shrink-0"
                >
                  <MapPin size={16} />
                  <span>📍 Pin Child House Location</span>
                </button>
              </div>

              {/* Children Grid with Direct Pin Action */}
              <ChildrenGridCard
                childrenList={safeChildren}
                onOpenChildProfile={(childId) => {
                  setSelectedChild(childId);
                  setShowAttendanceModal(true);
                }}
                onPinHouseLocation={(ch) => {
                  setLocationModalChild(ch);
                  setShowLocationModal(true);
                }}
                onCancelTrip={(ch) => {
                  setCancelTripChild(ch);
                  setShowCancelTripModal(true);
                }}
                onNotReadyYet={(ch) => {
                  setNotReadyModalChild(ch);
                  setShowNotReadyModal(true);
                }}
              />

              {/* Transit Corridors Widget */}
              <ParentRoutePinningWidget studentId={safeChildren[0]?.id} />
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 max-w-[1600px] mx-auto">
              
              {/* LEFT & CENTER MAIN AREA (9 COLUMNS out of 12) */}
              <div className="lg:col-span-9 space-y-5 min-w-0">
                
                {/* OFFICIAL SCHOOL NOTICES & PUBLIC HOLIDAY ADVISORIES */}
                <SchoolNoticeBanner
                  role="parents"
                  schoolId={currentSchool?.id || schoolInfo?.id || ''}
                  readNoticeIds={readNoticeIds}
                  onDismissNotice={markNoticeRead}
                  onDismissAll={markAllNoticesRead}
                />

                {/* PROMINENT CHILD HOUSE LOCATION PINNING CARD */}
                <div className="bg-gradient-to-r from-teal-900 via-[#0d2830] to-slate-900 rounded-3xl p-5 sm:p-6 text-white border border-teal-500/30 shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-teal-500/20 border border-teal-400/40 text-teal-300 flex items-center justify-center shrink-0 font-black">
                      <MapPin size={24} />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-extrabold text-base tracking-tight text-white">
                          Child House Location Pinning
                        </span>
                        {safeChildren.some((c) => c.house_lat && c.house_lng) ? (
                          <span className="px-2.5 py-0.5 rounded-full bg-teal-500/30 text-teal-200 border border-teal-400/40 font-bold text-[11px] flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-teal-400" />
                            GPS Doorstep Active
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full bg-amber-500/30 text-amber-200 border border-amber-400/40 font-bold text-[11px] flex items-center gap-1 animate-pulse">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                            Doorstep Pin Missing — Tap to Set
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-300 max-w-xl">
                        Pin your child&apos;s house doorstep location on the map so assigned escorts, shuttle buses, and school administrators navigate directly to your house.
                      </p>
                      {safeChildren.length > 0 && safeChildren[0]?.house_address && (
                        <p className="text-[11px] text-teal-300 font-medium">
                          📍 Current Pinned Address: {safeChildren[0].house_address}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-stretch md:self-auto shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setLocationModalChild(safeChildren[0] || null);
                        setShowLocationModal(true);
                      }}
                      className="w-full md:w-auto px-5 py-3 rounded-2xl bg-teal-400 hover:bg-teal-300 text-slate-950 font-black text-xs flex items-center justify-center gap-2 shadow-lg transition-all cursor-pointer"
                    >
                      <MapPin size={16} />
                      <span>{safeChildren.some((c) => c.house_lat) ? 'Update House Pin' : '📍 Pin House Location Now'}</span>
                    </button>
                  </div>
                </div>

                {/* ROW 1: Hero Greeting (2/3) + Live Journey (1/3) */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
                  <div className="md:col-span-7 lg:col-span-7">
                    <HeroGreetingCard
                      userName={userName}
                      childrenList={safeChildren}
                      onOpenSafetyConnect={() => {
                        setSafetyPillar('school_escort');
                        setActiveTab('safety');
                      }}
                      schoolInfo={currentSchool}
                    />
                  </div>
                  <div className="md:col-span-5 lg:col-span-5">
                    <LiveJourneyCard
                      childName={liveTrackingData?.child?.name || (safeChildren[0] ? `${safeChildren[0].first_name || ''} ${safeChildren[0].last_name || ''}`.trim() : '')}
                      schoolName={liveTrackingData?.child?.schoolName || safeChildren[0]?.school?.name || (safeChildren[0] as any)?.schools?.name || ''}
                      schoolAddress={liveTrackingData?.child?.schoolAddress || safeChildren[0]?.school?.address || safeChildren[0]?.school?.location_address || ''}
                      schoolLat={liveTrackingData?.child?.schoolLat ?? (safeChildren[0]?.school?.gps_lat ? Number(safeChildren[0].school.gps_lat) : null)}
                      schoolLng={liveTrackingData?.child?.schoolLng ?? (safeChildren[0]?.school?.gps_lng ? Number(safeChildren[0].school.gps_lng) : null)}
                      houseAddress={liveTrackingData?.child?.houseAddress || safeChildren[0]?.house_address}
                      houseLat={liveTrackingData?.child?.houseLat ?? (safeChildren[0]?.house_lat ? Number(safeChildren[0].house_lat) : null)}
                      houseLng={liveTrackingData?.child?.houseLng ?? (safeChildren[0]?.house_lng ? Number(safeChildren[0].house_lng) : null)}
                      hasActiveJourney={Boolean(liveTrackingData?.hasActiveJourney)}
                      journeyStage={liveTrackingData?.journeyStage || 'scheduled'}
                      escortName={liveTrackingData?.escort?.name || liveTrackingData?.route?.escortName || ''}
                      escortCode={liveTrackingData?.escort?.code || liveTrackingData?.route?.escortCode || ''}
                      escortPhone={liveTrackingData?.escort?.phone || liveTrackingData?.route?.escortPhone || ''}
                      vehicleModel={liveTrackingData?.vehicle?.model || liveTrackingData?.route?.vehicleModel || ''}
                      licensePlate={liveTrackingData?.vehicle?.licensePlate || liveTrackingData?.route?.licensePlate || ''}
                      routeName={liveTrackingData?.route?.name || ''}
                      studentsCount={liveTrackingData?.route?.stopsCount || 0}
                      etaMinutes={liveTrackingData?.hasActiveJourney ? liveTrackingData?.etaMinutes || 0 : 0}
                      etaTime={liveTrackingData?.hasActiveJourney ? liveTrackingData?.etaTime || '—' : '—'}
                      sessionId={liveTrackingData?.sessionId}
                      targetStopName={liveTrackingData?.targetStop?.name || liveTrackingData?.route?.stops?.[0]?.name || liveTrackingData?.child?.schoolName || safeChildren[0]?.school?.name || ''}
                      targetStopLat={liveTrackingData?.targetStop?.lat ?? liveTrackingData?.route?.stops?.[0]?.lat ?? liveTrackingData?.child?.schoolLat}
                      targetStopLng={liveTrackingData?.targetStop?.lng ?? liveTrackingData?.route?.stops?.[0]?.lng ?? liveTrackingData?.child?.schoolLng}
                      stops={liveTrackingData?.route?.stops || []}
                      onOpenLiveJourney={() => setActiveTab('live')}
                      onNotReadyYet={() => {
                        const targetChild = safeChildren.find((c) => c.id === (liveTrackingData?.child?.id || selectedChild)) || safeChildren[0] || null;
                        if (targetChild) {
                          setNotReadyModalChild(targetChild);
                          setShowNotReadyModal(true);
                        }
                      }}
                    />
                  </div>
                </div>

                {/* ROW 2: 20% OFF Promo Banner (2/3) + Pickup Authorization (1/3) */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
                  <div className="md:col-span-7 lg:col-span-7">
                    <PromoBanner />
                  </div>
                  <div className="md:col-span-5 lg:col-span-5">
                    <PickupAuthCard
                      personName={safeNotices[0]?.pickup_person_name || (pickupForm.is_self ? session?.full_name : '') || ''}
                      relationship={safeNotices[0]?.relationship || pickupForm.relationship || ''}
                      onOpenPickupManager={() => setShowPickupModal(true)}
                    />
                  </div>
                </div>

                {/* ROW 3: My Children Grid (2/3) + Attendance This Week (1/3) */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
                  <div className="md:col-span-7 lg:col-span-7">
                    <ChildrenGridCard
                      childrenList={safeChildren}
                      onOpenChildProfile={(childId) => {
                        setSelectedChild(childId);
                        setShowAttendanceModal(true);
                      }}
                      onPinHouseLocation={(ch) => {
                        setLocationModalChild(ch);
                        setShowLocationModal(true);
                      }}
                      onCancelTrip={(ch) => {
                        setCancelTripChild(ch);
                        setShowCancelTripModal(true);
                      }}
                      onNotReadyYet={(ch) => {
                        setNotReadyModalChild(ch);
                        setShowNotReadyModal(true);
                      }}
                    />
                  </div>
                  <div className="md:col-span-5 lg:col-span-5">
                    <AttendanceWeekCard
                      presentCount={safeChildren.filter((c) => c?.present_today).length}
                      lateCount={0}
                      absentCount={
                        [0, 6].includes(new Date().getDay())
                          ? 0
                          : safeChildren.filter((c) => !c?.present_today).length
                      }
                      attendanceRate={
                        [0, 6].includes(new Date().getDay())
                          ? 100
                          : safeChildren.length > 0
                            ? Math.round(
                                (safeChildren.filter((c) => c?.present_today).length / safeChildren.length) * 100
                              )
                            : 0
                      }
                      onViewAll={() => setActiveTab('attendance')}
                    />
                  </div>
                </div>

                {/* PINNED TRANSIT CORRIDORS & HOUSE DOORSTEP WIDGET */}
                <ParentRoutePinningWidget studentId={safeChildren[0]?.id} />

                {/* ROW 4: Quick Actions Grid (4 cols) + School Announcements (4 cols) + Upcoming Events (4 cols) */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  <QuickActionsGrid onActionClick={handleQuickAction} />
                  <SchoolAnnouncementsCard
                    announcements={schoolAnnouncements}
                    readNoticeIds={readNoticeIds}
                    onViewAll={() => setActiveTab('notices')}
                    onMarkAllRead={markAllNoticesRead}
                    onSelectAnnouncement={(item) => {
                      markNoticeRead(item.id);
                      setSelectedAnnouncementForModal(item);
                    }}
                  />
                  <UpcomingEventsCard events={upcomingEvents} onViewAll={() => setActiveTab('notices')} />
                </div>

              </div>

              {/* RIGHT SIDEBAR COLUMN (3 COLUMNS out of 12) */}
              <div className="lg:col-span-3 space-y-5 min-w-0">
                {/* Card 1: Today's Highlights */}
                <TodaysHighlightsCard
                  highlights={highlightsList}
                  onViewAll={() => setShowNotifModal(true)}
                />

                {/* Card 2: Wallet Balance */}
                <WalletCard
                  balanceAmount={walletBalance}
                  onFundWallet={() => {
                    setActiveTab('wallet');
                    setShowWalletModal(true);
                  }}
                  onViewWalletHistory={() => setActiveTab('wallet')}
                />

                {/* Card 3: EduChat Preview */}
                <EduChatPreviewCard
                  onOpenChat={() => setShowEduChatModal(true)}
                  onSeeAll={() => setShowEduChatModal(true)}
                />
              </div>

            </div>
          )}
        </main>
      </div>

      {/* Floating Migo AI Smart Assistant Widget */}
      <MigoAIFloatingWidget
        userName={userName}
        childrenList={safeChildren}
        isOpen={showMigoAI}
        onToggle={() => setShowMigoAI(!showMigoAI)}
        onOpenAbsenceNotice={() => setShowPickupModal(true)}
        onOpenAttendanceHistory={() => setShowAttendanceModal(true)}
      />

      {/* Account Settings Modal */}
      {showAccountModal && (
        <AccountSettingsModal onClose={() => setShowAccountModal(false)} />
      )}

      {/* Notifications Drawer / Modal */}
      {showNotifModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex justify-end">
          <div className="w-full max-w-md bg-white h-full shadow-2xl p-6 overflow-y-auto flex flex-col justify-between animate-in slide-in-from-right duration-200">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
                <div className="flex items-center gap-2">
                  <Bell className="w-5 h-5 text-emerald-600" />
                  <h2 className="text-base font-extrabold text-slate-900">Notifications</h2>
                  {unreadNotifsCount > 0 && (
                    <span className="text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-full">
                      {unreadNotifsCount} unread
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {unreadNotifsCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllRead}
                      className="text-[11px] font-bold text-emerald-600 hover:text-emerald-700 underline cursor-pointer"
                    >
                      Mark all read
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowNotifModal(false)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {safeNotifications.length === 0 ? (
                <div className="py-16 text-center text-slate-400">
                  <Bell className="w-10 h-10 mx-auto mb-2 opacity-40" />
                  <p className="text-sm font-bold text-slate-600">No notifications yet</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Check-in logs and school alerts will appear here.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {safeNotifications.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => !n.is_read && markRead(n.id)}
                      className={`p-3.5 rounded-2xl border text-xs cursor-pointer transition-all ${
                        !n.is_read
                          ? 'bg-emerald-50/60 border-emerald-200 font-medium'
                          : 'bg-white border-slate-100 text-slate-600'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-extrabold text-slate-900">{cleanNotificationText(n.title)}</p>
                        <span className="text-[9px] font-mono text-slate-400 shrink-0">
                          {formatDateTimeLagos(n.created_at)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1 leading-snug">{cleanNotificationText(n.message)}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 5-Step Guaranteed Pickup Authorization Modal (Max 3 Slots) */}
      <PickupAuthorizationModal
        isOpen={showPickupModal}
        onClose={() => setShowPickupModal(false)}
        childId={selectedChild || safeChildren[0]?.id || ''}
        childName={
          (safeChildren.find((c) => c.id === selectedChild) || safeChildren[0])
            ? `${(safeChildren.find((c) => c.id === selectedChild) || safeChildren[0]).first_name} ${(safeChildren.find((c) => c.id === selectedChild) || safeChildren[0]).last_name}`
            : 'Child'
        }
        childrenList={safeChildren}
        onUpdated={() => {
          loadData();
        }}
      />

      {/* Interactive Child House Location Pinning Modal */}
      <InteractiveLocationPickerModal
        isOpen={showLocationModal}
        onClose={() => setShowLocationModal(false)}
        mode="parent"
        child={
          locationModalChild
            ? {
                id: locationModalChild.id,
                name: `${locationModalChild.first_name} ${locationModalChild.last_name || ''}`.trim(),
                class_name: locationModalChild.class?.name,
              }
            : null
        }
        childrenList={safeChildren.map((c) => ({
          id: c.id,
          name: `${c.first_name} ${c.last_name || ''}`.trim(),
          class_name: c.class?.name,
        }))}
        initialAddress={locationModalChild?.house_address}
        initialLat={locationModalChild?.house_lat || locationModalChild?.school?.gps_lat}
        initialLng={locationModalChild?.house_lng || locationModalChild?.school?.gps_lng}
        initialLandmark={locationModalChild?.house_landmark}
        initialNotes={locationModalChild?.house_notes}
        onLocationSaved={(result) => {
          if (result?.location) {
            setChildren((prev: any[]) =>
              (prev || []).map((c) =>
                result.target_students_count > 1 || !locationModalChild || c.id === locationModalChild.id
                  ? {
                      ...c,
                      house_address: result.location.address,
                      house_lat: result.location.lat,
                      house_lng: result.location.lng,
                      house_landmark: result.location.landmark,
                      house_notes: result.location.notes,
                    }
                  : c
              )
            );
          }
          loadData();
        }}
      />

      {/* Comprehensive Child Profile & Full Detailed Attendance Record Modal */}
      <ChildProfileAttendanceModal
        isOpen={showAttendanceModal}
        onClose={() => setShowAttendanceModal(false)}
        child={safeChildren.find((c) => c.id === selectedChild) || safeChildren[0]}
        allChildren={safeChildren}
        onSelectChild={(childId) => setSelectedChild(childId)}
        onPhotoUpdated={(childId, newPhotoUrl) => {
          setChildren((prev) =>
            (prev || []).map((c) => (c.id === childId ? { ...c, photo_url: newPhotoUrl } : c))
          );
        }}
      />

      {/* School Announcement Reader & Full Detail Modal */}
      <SchoolAnnouncementDetailModal
        isOpen={Boolean(selectedAnnouncementForModal)}
        onClose={() => setSelectedAnnouncementForModal(null)}
        announcement={selectedAnnouncementForModal}
      />

      {/* EduChat Live Modal */}
      {showEduChatModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-950 text-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-800 overflow-y-auto max-h-[90vh] space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-emerald-400" />
                EduChat – Direct School & Teacher Messaging
              </h2>
              <button
                type="button"
                onClick={() => setShowEduChatModal(false)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {safeChildren.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-6">Link a child first</p>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMessageForm((f) => ({ ...f, recipient_type: 'teacher' }))}
                    className={`py-2.5 text-xs font-bold rounded-xl border transition-all ${
                      messageForm.recipient_type === 'teacher'
                        ? 'bg-emerald-600 border-emerald-500 text-white shadow-md'
                        : 'bg-slate-900 border-slate-800 text-slate-400'
                    }`}
                  >
                    Class Teacher
                  </button>
                  <button
                    type="button"
                    onClick={() => setMessageForm((f) => ({ ...f, recipient_type: 'school' }))}
                    className={`py-2.5 text-xs font-bold rounded-xl border transition-all ${
                      messageForm.recipient_type === 'school'
                        ? 'bg-emerald-600 border-emerald-500 text-white shadow-md'
                        : 'bg-slate-900 border-slate-800 text-slate-400'
                    }`}
                  >
                    School Office
                  </button>
                </div>

                <div className="border border-slate-800 rounded-2xl bg-slate-900/80 p-4 max-h-[350px] overflow-y-auto space-y-3">
                  {chatHistory.length === 0 ? (
                    <p className="text-center text-xs text-slate-500 py-10">No messages yet.</p>
                  ) : (
                    chatHistory.map((m: any) => {
                      const isOutbound = m.sender_id === session?.user_id;
                      return (
                        <div
                          key={m.id}
                          className={`p-3 rounded-2xl text-xs max-w-[85%] ${
                            isOutbound
                              ? 'bg-emerald-600 text-white ml-auto rounded-tr-none'
                              : 'bg-slate-800 text-slate-100 mr-auto rounded-tl-none'
                          }`}
                        >
                          <p>{cleanNotificationText(m.message || m.content)}</p>
                          <span className="text-[9px] font-mono text-slate-300 block mt-1 text-right">
                            {formatDateTimeLagos(m.created_at)}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="flex gap-2 items-center">
                  <input
                    type="text"
                    value={messageForm.message_text}
                    onChange={(e) => setMessageForm((f) => ({ ...f, message_text: e.target.value }))}
                    placeholder="Write a message..."
                    className="flex-1 bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={handleSendMessage}
                    disabled={sendingMessage || !messageForm.message_text.trim()}
                    className="px-5 py-3 bg-emerald-600 hover:bg-emerald-500 font-bold text-xs text-white rounded-xl shadow-md transition-all disabled:opacity-40"
                  >
                    Send
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}





      {/* Parent Digital Visitor & Gate Pass Modal (Non-printable on-screen pass with linked children) */}
      {showIdPassModal && (
        <ParentVisitorGatePassModal
          isOpen={showIdPassModal}
          onClose={() => setShowIdPassModal(false)}
          parent={{
            id: (session as any)?.user_id || 'PARENT',
            full_name: userName || (session as any)?.full_name || 'Verified Parent / Legal Guardian',
            phone: (session as any)?.phone || (session as any)?.user_metadata?.phone || '',
            photo_url: userPhotoUrl,
          }}
          schoolName={currentSchool?.name || (safeChildren[0] as any)?.school?.name || (safeChildren[0] as any)?.schools?.name || 'MyEduRide Partner Campus'}
          schoolLogoUrl={currentSchool?.logo_url}
          childrenList={safeChildren}
        />
      )}

      {/* "Not Going Today" Trip Cancellation Modal */}
      {showCancelTripModal && cancelTripChild && (
        <CancelTripModal
          isOpen={showCancelTripModal}
          onClose={() => {
            setShowCancelTripModal(false);
            setCancelTripChild(null);
          }}
          child={cancelTripChild}
          onTripCanceled={(childId, reason) => {
            setChildren((prev) =>
              (prev || []).map((c) =>
                c.id === childId
                  ? {
                      ...c,
                      is_canceled_today: true,
                      cancellation_reason: reason,
                      today_status_label: 'Not Going Today',
                      present_today: false,
                    }
                  : c
              )
            );
          }}
        />
      )}

      {/* "Not Ready Yet" Smart Shift Modal */}
      {showNotReadyModal && notReadyModalChild && (
        <NotReadyYetModal
          isOpen={showNotReadyModal}
          onClose={() => {
            setShowNotReadyModal(false);
            setNotReadyModalChild(null);
          }}
          child={notReadyModalChild}
          onTripShifted={(childId, delayMins, shiftedTime) => {
            setChildren((prev) =>
              (prev || []).map((c) =>
                c.id === childId
                  ? {
                      ...c,
                      is_not_ready_yet: true,
                      delayed_minutes: delayMins,
                      shifted_pickup_time: shiftedTime,
                      today_status_label: `Not Ready (+${delayMins}m)`,
                    }
                  : c
              )
            );
            loadData();
          }}
        />
      )}

      {/* Mobile Ergonomic Bottom Navigation Bar */}
      <ParentMobileBottomNav
        activeTab={activeTab}
        setActiveTab={handleTabChange}
        onOpenMobileMenu={() => setIsMobileSidebarOpen(true)}
        unreadChatCount={unreadEduChartCount}
      />
    </div>
  );
}
