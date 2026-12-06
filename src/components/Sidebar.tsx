import React from 'react';
import {
  CheckSquare,
  DollarSign,
  Eye,
  Flame,
  LayoutGrid,
  Settings,
  Users,
} from 'lucide-react';
import { NavPage, TeamMember } from '../types';

interface SidebarProps {
  activePage: NavPage;
  onSelectPage: (page: NavPage) => void;
  pendingApprovalCount: number;
  actor: TeamMember;
  teamMembers: TeamMember[];
  actorId: number;
  onChangeActor: (id: number) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activePage,
  onSelectPage,
  pendingApprovalCount,
  actor,
  teamMembers,
  actorId,
  onChangeActor,
}) => {
  const navItems: { id: NavPage; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'Overview', label: 'Overview', icon: <LayoutGrid size={17} /> },
    { id: 'Feed', label: 'Ranked Feed', icon: <Flame size={17} /> },
    {
      id: 'Approval Queue',
      label: 'Approval Queue',
      icon: <CheckSquare size={17} />,
      badge: pendingApprovalCount || undefined,
    },
    { id: 'Watchlist', label: 'Watchlist', icon: <Eye size={17} /> },
    { id: 'Accounts & Team', label: 'Accounts & Team', icon: <Users size={17} /> },
    { id: 'API Cost', label: 'API Cost & Limits', icon: <DollarSign size={17} /> },
    { id: 'Admin & Audit', label: 'Settings & Audit', icon: <Settings size={17} /> },
  ];

  const cycleActor = () => {
    const next = (actorId + 1) % teamMembers.length;
    onChangeActor(next);
  };

  return (
    <aside className="atlas-rail" aria-label="Primary navigation">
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

      <nav className="atlas-rail-nav">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`atlas-rail-btn ${activePage === item.id ? 'active' : ''}`}
            onClick={() => onSelectPage(item.id)}
            title={item.label}
            aria-label={item.label}
          >
            {item.icon}
            {item.badge !== undefined && <span className="rail-dot-badge">{item.badge}</span>}
          </button>
        ))}
      </nav>

      <button
        type="button"
        className="atlas-avatar-btn"
        style={{ background: actor.avatarColor }}
        onClick={cycleActor}
        title={`Acting as ${actor.name} (${actor.roleTitle}) — click to switch team member`}
        aria-label={`Switch user (current: ${actor.name})`}
      >
        {actor.initials}
      </button>
    </aside>
  );
};
