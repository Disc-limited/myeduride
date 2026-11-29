import { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  ShieldAlert,
  Car,
  Wallet,
  BarChart3,
  MessageSquare,
  Bot,
  Settings,
  Phone,
  Gift,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  X,
  UserCheck,
  Sparkles,
  Navigation,
  Megaphone,
  CheckCircle2,
  MapPin,
  Clock,
  Camera,
  ArrowDownRight,
  CalendarCheck,
  CreditCard,
  Radio,
  BadgePercent,
  Building2,
} from 'lucide-react';
import { toast } from 'sonner';
import { photoSrc } from '@/lib/photo';

export type ParentTabType =
  | 'dashboard'
  | 'live'
  | 'notices'
  | 'children'
  | 'pin_house'
  | 'attendance'
  | 'safety'
  | 'edrive'
  | 'wallet'
  | 'pricing'
  | 'reports'
  | 'educhat'
  | 'migoai'
  | 'settings';

export type SafetyPillarTab = 'school_escort' | 'myeduride_escort' | 'shared_ride_escort' | 'edrive';

interface ParentSidebarProps {
  activeTab: ParentTabType;
  setActiveTab: (tab: ParentTabType) => void;
  activeSafetyPillar?: SafetyPillarTab;
  onSelectSafetyPillar?: (pillar: SafetyPillarTab) => void;
  unreadChatCount?: number;
  unreadNoticesCount?: number;
  onOpenIdPass?: () => void;
  onOpenAccountSettings?: () => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  isMobileDrawer?: boolean;
  onCloseMobileDrawer?: () => void;
  schoolInfo?: {
    id?: string;
    name?: string;
    logo_url?: string | null;
    primary_color?: string | null;
  } | null;
}

export default function ParentSidebar({
  activeTab,
  setActiveTab,
  activeSafetyPillar = 'school_escort',
  onSelectSafetyPillar,
  unreadChatCount = 0,
  unreadNoticesCount = 1,
  onOpenIdPass,
  onOpenAccountSettings,
  isCollapsed = false,
  onToggleCollapse,
  isMobileDrawer = false,
  onCloseMobileDrawer,
  schoolInfo,
}: ParentSidebarProps) {
  const [safetySubmenuOpen, setSafetySubmenuOpen] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);

  const schoolLogoSrc = schoolInfo?.logo_url ? photoSrc(schoolInfo.logo_url) || schoolInfo.logo_url : null;
  const schoolInitials = (schoolInfo?.name || 'School')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');

  const menuSections = [
    {
      section: 'OPERATIONS & RADAR',
      items: [
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'live', label: 'Live Movement', icon: Radio, badge: 'LIVE', isLive: true },
        {
          id: 'safety',
          label: 'Safety Connect',
          icon: ShieldAlert,
          children: [
            { id: 'school_escort', label: 'School Escort', pillar: 'school_escort' as SafetyPillarTab, icon: UserCheck },
            { id: 'myeduride_escort', label: 'MyEduRide Escort', pillar: 'myeduride_escort' as SafetyPillarTab, icon: Sparkles },
            { id: 'shared_ride_escort', label: 'Shared Ride Escort', pillar: 'shared_ride_escort' as SafetyPillarTab, icon: Car },
            { id: 'edrive', label: 'E-Drive Tracking', pillar: 'edrive' as SafetyPillarTab, icon: Navigation },
          ],
        },
      ],
    },
    {
      section: 'FAMILY & LOGISTICS',
      items: [
        { id: 'children', label: 'My Children', icon: Users },
        { id: 'id_pass', label: 'Gate ID Pass', icon: CreditCard, badge: 'QR' },
        { id: 'pin_house', label: '📍 Doorstep Pin', icon: MapPin, badge: 'GPS' },
        { id: 'attendance', label: 'Attendance Logs', icon: CalendarCheck },
        { id: 'notices', label: 'School Notices', icon: Megaphone, badge: unreadNoticesCount > 0 ? unreadNoticesCount : undefined },
      ],
    },
    {
      section: 'INTELLIGENCE & REPORTS',
      items: [
        { id: 'reports', label: 'Reports & History', icon: BarChart3 },
        { id: 'educhat', label: 'EduChat', icon: MessageSquare, badge: unreadChatCount },
        { id: 'migoai', label: 'Migo AI Assistant', icon: Bot, badge: 'AI' },
      ],
    },
    {
      section: 'FINANCIAL & SETTINGS',
      items: [
        { id: 'pricing', label: 'Pricing', icon: BadgePercent },
        { id: 'wallet', label: 'Transport Wallet', icon: Wallet },
        { id: 'settings', label: 'Account Settings', icon: Settings },
      ],
    },
  ];

  const handleItemClick = (id: string, label: string) => {
    if (id === 'id_pass') {
      if (onOpenIdPass) onOpenIdPass();
      if (isMobileDrawer && onCloseMobileDrawer) onCloseMobileDrawer();
      return;
    }
    if (id === 'settings') {
      if (onOpenAccountSettings) onOpenAccountSettings();
      setActiveTab('settings');
      if (isMobileDrawer && onCloseMobileDrawer) onCloseMobileDrawer();
      return;
    }
    if (id === 'safety') {
      setActiveTab('safety');
      setSafetySubmenuOpen(!safetySubmenuOpen);
      if (isMobileDrawer && onCloseMobileDrawer) onCloseMobileDrawer();
      return;
    }
    setActiveTab(id as ParentTabType);
    if (isMobileDrawer && onCloseMobileDrawer) onCloseMobileDrawer();
  };

  const handlePillarClick = (pillar: SafetyPillarTab) => {
    setActiveTab('safety');
    if (onSelectSafetyPillar) {
      onSelectSafetyPillar(pillar);
    }
    if (isMobileDrawer && onCloseMobileDrawer) onCloseMobileDrawer();
  };

  const content = (
    <aside
      className={`bg-[#061121] text-slate-300 h-screen max-h-screen overflow-y-auto sticky top-0 flex flex-col justify-between p-3 border-r border-slate-800/80 transition-all duration-300 relative z-30 shrink-0 ${
        isCollapsed ? 'w-20' : 'w-64'
      }`}
    >
      {/* Sidebar Top: Official Brand Logo & School Header */}
      <div>
        <div className="pb-3 mb-1.5 border-b border-slate-800/80">
          {!isCollapsed ? (
            <div className="flex items-center justify-between gap-2 px-1">
              <img
                src="/images/eduride_logo.png"
                alt="MyEduRide Brand Logo"
                className="h-8 w-auto object-contain shrink-0 filter drop-shadow-sm"
              />
              <span className="text-[9px] font-black tracking-wider uppercase px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-800/60">
                School Safety
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-center">
              <img
                src="/images/eduride_logo.png"
                alt="MyEduRide Brand Logo"
                className="h-7 w-7 object-contain filter drop-shadow-sm"
              />
            </div>
          )}

          {/* School Campus Identity Badge */}
          {schoolInfo?.name && (
            <div className="mt-2.5 pt-2 border-t border-slate-800/60">
              {!isCollapsed ? (
                <div className="bg-slate-900/95 border border-slate-800/90 rounded-2xl p-2 flex items-center gap-2.5 shadow-xs">
                  <div className="w-8 h-8 rounded-xl bg-white border border-slate-700 flex items-center justify-center p-0.5 shrink-0 overflow-hidden shadow-xs ring-1 ring-white/10">
                    {schoolLogoSrc && !logoFailed ? (
                      <img
                        src={schoolLogoSrc}
                        alt={schoolInfo.name}
                        className="w-full h-full object-contain"
                        onError={() => setLogoFailed(true)}
                      />
                    ) : (
                      <div className="w-full h-full rounded-lg bg-emerald-700 text-white flex items-center justify-center font-black text-[11px]">
                        {schoolInitials || <Building2 className="w-4 h-4 text-white" />}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-white truncate leading-tight">
                      {schoolInfo.name}
                    </p>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                      <p className="text-[10px] text-emerald-300 font-semibold truncate leading-none">
                        School Platform
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  className="flex justify-center"
                  title={`${schoolInfo.name} — Official School Platform`}
                >
                  <div className="w-8 h-8 rounded-xl bg-white border border-slate-700 flex items-center justify-center p-0.5 overflow-hidden shadow-xs">
                    {schoolLogoSrc && !logoFailed ? (
                      <img
                        src={schoolLogoSrc}
                        alt={schoolInfo.name}
                        className="w-full h-full object-contain"
                        onError={() => setLogoFailed(true)}
                      />
                    ) : (
                      <div className="w-full h-full rounded-lg bg-emerald-700 text-white flex items-center justify-center font-black text-[10px]">
                        {schoolInitials || <Building2 className="w-3.5 h-3.5 text-white" />}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Floating Collapse Toggle Button */}
        {onToggleCollapse && !isMobileDrawer && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="absolute -right-3.5 top-14 z-40 w-7 h-7 rounded-xl bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 hover:text-white flex items-center justify-center shadow-lg transition-transform hover:scale-110"
            title={isCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
          >
            {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        )}

        {/* Mobile Drawer Close Button */}
        {isMobileDrawer && (
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800/80">
            <span className="text-xs font-extrabold text-white">Menu Navigation</span>
            <button
              type="button"
              onClick={onCloseMobileDrawer}
              className="p-1 rounded-lg text-slate-400 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        )}

        {/* Navigation Sections */}
        <div className="space-y-3 pt-1">
          {menuSections.map((sectionGroup) => (
            <div key={sectionGroup.section} className="space-y-1">
              {!isCollapsed && (
                <p className="px-3 pt-1 text-[9px] font-black uppercase tracking-wider text-slate-400/80">
                  {sectionGroup.section}
                </p>
              )}
              {sectionGroup.items.map((item: any) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                const hasChildren = Boolean(item.children && item.children.length > 0);
                const isSubOpen = item.id === 'safety' ? safetySubmenuOpen : false;

                return (
                  <div key={item.id} className="space-y-1">
                    <button
                      type="button"
                      onClick={() => handleItemClick(item.id, item.label)}
                      className={`w-full flex items-center ${
                        isCollapsed ? 'justify-center px-0 py-2.5' : 'justify-between px-3 py-2'
                      } rounded-xl font-medium text-xs transition-all group cursor-pointer ${
                        isActive
                          ? 'bg-emerald-600 text-white font-bold shadow-md shadow-emerald-900/40'
                          : 'hover:bg-slate-800/80 hover:text-white text-slate-300'
                      }`}
                      title={isCollapsed ? item.label : undefined}
                    >
                      <div className={`flex items-center gap-2.5 ${isCollapsed ? 'justify-center' : ''}`}>
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-white' : item.isLive ? 'text-emerald-400' : 'text-slate-400 group-hover:text-white'
                          }`}
                        />
                        {!isCollapsed && <span>{item.label}</span>}
                      </div>
                      {!isCollapsed && (
                        <div className="flex items-center gap-1.5">
                          {item.badge ? (
                            typeof item.badge === 'number' ? (
                              item.badge > 0 ? (
                                <span className="bg-red-500 text-white text-[9px] font-extrabold px-1.5 py-0.5 rounded-full">
                                  {item.badge}
                                </span>
                              ) : null
                            ) : (
                              <span
                                className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full border ${
                                  item.isLive
                                    ? 'bg-emerald-500 text-slate-950 border-emerald-400 animate-pulse font-black'
                                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
                                }`}
                              >
                                {item.badge}
                              </span>
                            )
                          ) : null}
                          {hasChildren && (
                            isSubOpen ? <ChevronDown className="w-3.5 h-3.5 text-slate-400" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                          )}
                        </div>
                      )}
                      {isCollapsed && item.badge ? (
                        <span className="absolute top-1 right-2 w-2 h-2 rounded-full bg-emerald-400" />
                      ) : null}
                    </button>

                    {/* Submenu for Safety Connect */}
                    {hasChildren && isSubOpen && !isCollapsed && (
                      <div className="ml-5 pl-2.5 border-l border-slate-800 space-y-0.5 py-1">
                        {item.children?.map((child: any) => {
                          const ChildIcon = child.icon;
                          const isPillarSelected = child.pillar
                            ? activeTab === 'safety' && activeSafetyPillar === child.pillar
                            : activeTab === item.id;

                          return (
                            <button
                              key={child.id}
                              type="button"
                              onClick={() => {
                                if (child.pillar) {
                                  handlePillarClick(child.pillar);
                                } else {
                                  setActiveTab(item.id as ParentTabType);
                                  if (onCloseMobileDrawer) onCloseMobileDrawer();
                                }
                              }}
                              className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                                isPillarSelected
                                  ? 'bg-slate-800/90 text-emerald-400 font-bold'
                                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-850'
                              }`}
                            >
                              <ChildIcon className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{child.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Sidebar Bottom Widgets */}
      <div className="space-y-2 pt-3 pb-1">
        {!isCollapsed ? (
          <>
            {/* Refer & Earn Banner Box */}
            <div className="bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950/80 border border-slate-800 rounded-2xl p-3 relative overflow-hidden shadow-sm">
              <div className="flex items-start justify-between">
                <div>
                  <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">
                    Refer & Earn
                  </span>
                  <p className="text-[10px] text-slate-300 font-medium mt-0.5 leading-snug">
                    Invite another family and earn ₦1,000 wallet credit.
                  </p>
                </div>
                <Gift className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              </div>
              <button
                type="button"
                onClick={() => {
                  toast.info('Refer & Earn Wallet feature is currently undergoing development');
                }}
                className="mt-2.5 w-full bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold py-1.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition-all shadow-sm"
              >
                <span>Invite Now</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {/* 24/7 Support Box */}
            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-2.5 flex items-center justify-between">
              <div>
                <p className="text-[9px] font-bold text-slate-400 uppercase">Need Help?</p>
                <p className="text-[10px] font-bold text-slate-200 mt-0.5">24/7 Support</p>
                <p className="text-[10px] font-extrabold text-emerald-400">0700 123 4567</p>
              </div>
              <a
                href="tel:07001234567"
                className="w-7 h-7 rounded-full bg-emerald-600/20 hover:bg-emerald-600 text-emerald-400 hover:text-white flex items-center justify-center transition-all"
                title="Call Support"
              >
                <Phone className="w-3.5 h-3.5" />
              </a>
            </div>
          </>
        ) : (
          /* Collapsed Mini Icons */
          <div className="space-y-2 flex flex-col items-center">
            <button
              type="button"
              onClick={() => {
                toast.info('Refer & Earn Wallet feature is currently undergoing development');
              }}
              className="w-9 h-9 rounded-xl bg-slate-800 text-emerald-400 flex items-center justify-center hover:bg-slate-700 transition-colors"
              title="Refer & Earn (₦1,000 Credit)"
            >
              <Gift className="w-4 h-4" />
            </button>
            <a
              href="tel:07001234567"
              className="w-9 h-9 rounded-xl bg-slate-800 text-emerald-400 flex items-center justify-center hover:bg-slate-700 transition-colors"
              title="Support: 0700 123 4567"
            >
              <Phone className="w-3.5 h-3.5" />
            </a>
          </div>
        )}
      </div>
    </aside>
  );

  // If Mobile Drawer, wrap with Dark Backdrop Overlay!
  if (isMobileDrawer) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex animate-in fade-in duration-200">
        <div className="relative w-64 max-w-[80vw] h-full shadow-2xl animate-in slide-in-from-left duration-200">
          {content}
        </div>
        <div className="flex-1" onClick={onCloseMobileDrawer} />
      </div>
    );
  }

  return content;
}
