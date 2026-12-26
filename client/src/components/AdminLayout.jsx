import React, { useEffect, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Activity,
  CalendarClock,
  Users,
  FileQuestion,
  Archive,
  Settings,
  GraduationCap,
  LogOut,
  ExternalLink,
  Menu,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useApp } from '../context/AppContext';

const NAV_ITEMS = [
  { to: '/admin', label: 'Live Monitor', icon: Activity, end: true },
  { to: '/admin/batches', label: 'Batch Scheduler', icon: CalendarClock },
  { to: '/admin/students', label: 'Students / Roster', icon: Users },
  { to: '/admin/questions', label: 'Question Bank', icon: FileQuestion },
  { to: '/admin/archives', label: 'Post-Exam Archives', icon: Archive },
  { to: '/admin/settings', label: 'Institution Settings', icon: Settings },
];

export default function AdminLayout({
  title,
  subtitle,
  actions,
  children,
  batchSwitcher,
  socketConnected,
}) {
  const { institution, admin, setAdmin } = useApp();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    document.title = title
      ? `${title} — Examiner Portal`
      : 'Examiner Portal — Lab Examination System';
  }, [title]);

  const handleLogout = async () => {
    try {
      await api.post('/admin/logout');
    } catch {
      // ignore
    }
    setAdmin(null);
    navigate('/admin/login');
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-navy text-white">
      <div className="flex items-center gap-3 border-b border-white/10 px-4 py-4">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-white/10 border border-white/15">
          <GraduationCap className="h-5 w-5 text-white" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-bold leading-tight truncate">
            Examiner Console
          </div>
          <div className="text-[11px] leading-tight text-blue-200 line-clamp-2">
            {institution?.college_name || 'Lab Exam Portal'}
          </div>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={() => setSidebarOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-academic text-white border border-white/15 shadow-sm'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
              }`
            }
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="truncate">{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-white/10 p-3 space-y-2">
        <a
          href="/"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-blue-200 hover:bg-white/10 hover:text-white transition-colors"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Open Student Login
        </a>
        <div className="flex items-center justify-between rounded-md bg-navy-dark px-3 py-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">
              {admin?.username || 'admin'}
            </div>
            <div className="text-[10px] text-slate-400 uppercase tracking-wider">
              Examiner
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="rounded p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
            title="Logout"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-canvas flex">
      {/* Desktop fixed sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 fixed inset-y-0 left-0 z-30 border-r border-navy-dark">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over sidebar */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[80vw] h-full shadow-elevated">
            <button
              onClick={() => setSidebarOpen(false)}
              className="absolute top-3 right-3 rounded p-1 text-white/80 hover:text-white"
              aria-label="Close navigation"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 border-b border-borderSubtle bg-white px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden rounded-md border border-borderSubtle p-1.5 text-navy hover:bg-slate-50"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h1 className="text-lg font-bold text-navy truncate">{title}</h1>
                {socketConnected !== undefined && (
                  <span
                    className={`hidden sm:inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                      socketConnected
                        ? 'border-emerald-200 bg-emerald-50 text-emeraldOk'
                        : 'border-amber-200 bg-amber-50 text-amberWarn'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        socketConnected ? 'bg-emeraldOk' : 'bg-amberWarn'
                      }`}
                    />
                    {socketConnected ? 'Live' : 'Polling'}
                  </span>
                )}
              </div>
              {subtitle && <p className="text-xs text-slate-600 truncate">{subtitle}</p>}
            </div>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
            {batchSwitcher}
            {actions}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
