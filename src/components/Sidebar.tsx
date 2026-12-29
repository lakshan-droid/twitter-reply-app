import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bot, CalendarCheck, ChevronDown, Compass, LayoutGrid, PanelLeftClose, PanelLeftOpen, PenSquare, Settings, UsersRound } from 'lucide-react';
import { NavPage, TeamMember } from '../types';

interface NavItem { id: NavPage; label: string; badge?: number }
interface NavGroup { label: string; icon: React.ReactNode; items: NavItem[] }

const NARROW = '(max-width: 760px)';

interface SidebarProps {
  activePage: NavPage;
  onSelectPage: (page: NavPage) => void;
  pendingApprovalCount: number;
  actor: TeamMember;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activePage,
  onSelectPage,
  pendingApprovalCount,
  actor,
  collapsed,
  onToggleCollapse,
}) => {
  const isAdmin = actor.role === 'Admin';
  const groups: NavGroup[] = [
    { label: 'Overview', icon: <LayoutGrid size={17} />, items: [{ id: 'Overview', label: 'Overview' }] },
    { label: 'Daily Recommendations', icon: <CalendarCheck size={17} />, items: [{ id: 'Daily Recommendations', label: 'Daily Recommendations' }] },
    { label: 'Discover', icon: <Compass size={17} />, items: [
      { id: 'Feed', label: 'Ranked Feed' },
      { id: 'World Feed', label: 'World Feed' },
      { id: 'Regional Trends', label: 'Trends' },
      { id: 'News Signals', label: 'News Signals' },
      { id: 'Watchlist', label: 'Watchlist & Stars' },
    ] },
    { label: 'Posts', icon: <PenSquare size={17} />, items: [
      { id: 'New Post', label: 'New Post' },
      { id: 'My Drafts', label: 'My Drafts' },
      { id: 'Approval Queue', label: 'Approval Queue', badge: pendingApprovalCount || undefined },
      { id: 'Posted Links', label: 'Post History' },
    ] },
    { label: 'Team', icon: <UsersRound size={17} />, items: [
      { id: 'Team Feed', label: 'Team Feed' },
      { id: 'Activity', label: isAdmin ? 'Activity Manager' : 'My Activity' },
      { id: 'Accounts & Team', label: 'Accounts & Team' },
    ] },
    { label: 'AI Engine', icon: <Bot size={17} />, items: [
      { id: 'Engine Insights', label: 'Engine Insights' },
      { id: 'Agent', label: 'Agent' },
      ...(isAdmin ? [{ id: 'Brain' as NavPage, label: 'Talk to the Brain' }] : []),
    ] },
    { label: 'Settings', icon: <Settings size={17} />, items: [
      ...(isAdmin ? [{ id: 'API Cost' as NavPage, label: 'API Cost & Limits' }] : []),
      { id: 'Admin & Audit', label: 'Settings & Audit' },
    ] },
  ];
  const activeGroup = groups.find((g) => g.items.some((i) => i.id === activePage))?.label || '';

  // Wide sidebar: the group opens in place, one at a time. Icons only, or a phone: it opens as a small menu.
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  const asMenu = collapsed || narrow;
  const [open, setOpen] = useState(activeGroup);
  const [menu, setMenu] = useState<{ label: string; top: number; left: number } | null>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const query = window.matchMedia(NARROW);
    const update = () => setNarrow(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => { setOpen(activeGroup); }, [activeGroup]);
  useEffect(() => { setMenu(null); }, [asMenu, activePage]);
  useEffect(() => {
    if (!menu) return;
    menuBox.current?.querySelector('button')?.focus({ preventScroll: true });
    const close = () => setMenu(null);
    const outside = (e: Event) => {
      const target = e.target as Node;
      if (!menuBox.current?.contains(target) && !opener.current?.contains(target)) close();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); opener.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', key);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', key);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  const toggle = (label: string, button: HTMLButtonElement) => {
    if (!asMenu) { setOpen(open === label ? '' : label); return; }
    if (menu?.label === label) { setMenu(null); return; }
    const r = button.getBoundingClientRect();
    opener.current = button;
    setMenu(narrow
      ? { label, top: r.bottom + 10, left: Math.max(8, Math.min(r.left, window.innerWidth - 228)) }
      : { label, top: Math.max(8, Math.min(r.top - 6, window.innerHeight - 250)), left: r.right + 14 });
  };

  const showLabels = !collapsed || narrow;
  const badgeOf = (count?: number) => count !== undefined && <span className={showLabels ? 'rail-inline-badge' : 'rail-dot-badge'}>{count}</span>;
  const pageButton = (item: NavItem) => (
    <button key={item.id} type="button" className={`rail-sub-btn ${activePage === item.id ? 'active' : ''}`} aria-current={activePage === item.id ? 'page' : undefined}
      onClick={() => { setMenu(null); onSelectPage(item.id); }}>
      <span className="rail-btn-label">{item.label}</span>
      {item.badge !== undefined && <span className="rail-inline-badge">{item.badge}</span>}
    </button>
  );
  const menuGroup = menu && groups.find((g) => g.label === menu.label);

  return (
    <aside
      className={`atlas-rail ${collapsed ? 'collapsed' : 'expanded'}`}
      aria-label="Primary navigation"
    >
      <div className="atlas-rail-top">
        <button
          type="button"
          className="atlas-brand-btn"
          style={{ padding: 0, overflow: 'hidden', background: 'transparent' }}
          onClick={() => onSelectPage('Overview')}
          title="Echo — Home Overview"
          aria-label="Echo Home"
        >
          <img
            src="/echo-logo.jpg"
            alt="Echo"
            style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 12 }}
          />
        </button>

        {!collapsed && (
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: '-0.3px', lineHeight: 1.1 }}>
              Echo
            </div>
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>X Viral Ops</div>
          </div>
        )}

        <button
          type="button"
          className="atlas-collapse-btn"
          onClick={onToggleCollapse}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>
      </div>

      <nav className="atlas-rail-nav">
        {groups.map((group) => {
          const only = group.items.length === 1 ? group.items[0] : null;
          const isOpen = !only && (asMenu ? menu?.label === group.label : open === group.label);
          const waiting = group.items.find((i) => i.badge !== undefined)?.badge;
          const label = only ? only.label : group.label;
          return (
            <React.Fragment key={group.label}>
              <button
                type="button"
                className={`atlas-rail-btn ${activeGroup === group.label && (asMenu || !isOpen) ? 'active' : ''} ${isOpen ? 'open' : ''}`}
                onClick={(e) => (only ? onSelectPage(only.id) : toggle(group.label, e.currentTarget))}
                title={showLabels ? undefined : label}
                aria-label={waiting && !isOpen ? `${label}, ${waiting} waiting for approval` : label}
                aria-expanded={only ? undefined : isOpen}
                aria-current={only && activePage === only.id ? 'page' : undefined}
              >
                <span className="rail-btn-icon">{group.icon}</span>
                {showLabels && <span className="rail-btn-label">{label}</span>}
                {(asMenu || !isOpen) && badgeOf(waiting)}
                {!only && showLabels && <ChevronDown className="rail-chevron" size={15} aria-hidden="true" />}
              </button>
              {isOpen && !asMenu && <div className="rail-sub" role="group" aria-label={group.label}>{group.items.map(pageButton)}</div>}
            </React.Fragment>
          );
        })}
      </nav>
      {menu && menuGroup && createPortal(
        <div ref={menuBox} className="rail-menu" role="group" aria-label={menuGroup.label} style={{ top: menu.top, left: menu.left }}>
          <strong>{menuGroup.label}</strong>
          {menuGroup.items.map(pageButton)}
        </div>,
        document.body
      )}

      <div
        className={`atlas-actor-pill ${collapsed ? 'collapsed' : 'expanded'}`}
        style={{ cursor: 'default' }}
        title={`Signed in as ${actor.name} (${actor.roleTitle})`}
      >
        <span className="atlas-avatar-btn" style={{ background: actor.avatarColor, flexShrink: 0 }}>
          {actor.initials}
        </span>
        {!collapsed && (
          <span style={{ textAlign: 'left', minWidth: 0, flex: 1 }}>
            <span style={{ display: 'block', fontWeight: 700, fontSize: 12.5, lineHeight: 1.2 }}>
              {actor.name}
            </span>
            <span style={{ display: 'block', fontSize: 10.5, color: 'var(--muted)' }}>
              {actor.role}
            </span>
          </span>
        )}
      </div>
    </aside>
  );
};
