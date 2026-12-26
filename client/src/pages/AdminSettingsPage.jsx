import React, { useEffect, useState, useCallback } from 'react';
import {
  Save,
  Building2,
  Network,
  Loader2,
  Copy,
  Check,
  KeyRound,
  ShieldAlert,
  ClipboardList,
  RefreshCw,
} from 'lucide-react';
import AdminLayout from '../components/AdminLayout';
import { api, getApiError } from '../api/client';
import { useApp } from '../context/AppContext';
import { useToast } from '../context/ToastContext';
import { formatDateTime } from '../utils/timeSync';

export default function AdminSettingsPage() {
  const { setInstitution, admin, setAdmin } = useApp();
  const toast = useToast();

  const [form, setForm] = useState({
    college_name: '',
    department_name: '',
    default_reg_prefix: '2609',
    default_max_upload_mb: 250,
  });
  const [lanAddresses, setLanAddresses] = useState([]);
  const [port, setPort] = useState(3000);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState('');

  const [pwForm, setPwForm] = useState({
    current_password: '',
    new_password: '',
    confirm_password: '',
  });
  const [changingPw, setChangingPw] = useState(false);

  const [logs, setLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(false);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const res = await api.get('/admin/audit-logs', { params: { limit: 50 } });
      setLogs(res.data?.logs || []);
    } catch {
      // ignore
    } finally {
      setLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await api.get('/admin/settings');
        const s = res.data?.settings;
        if (s) {
          setForm({
            college_name: s.college_name || '',
            department_name: s.department_name || '',
            default_reg_prefix: s.default_reg_prefix || '2609',
            default_max_upload_mb: s.default_max_upload_mb || 250,
          });
        }
        setLanAddresses(res.data?.lanAddresses || []);
        setPort(res.data?.port || 3000);
        await loadLogs();
      } catch (err) {
        toast.error(getApiError(err, 'Failed to load settings.'));
      } finally {
        setLoading(false);
      }
    })();
  }, [toast, loadLogs]);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.put('/admin/settings', {
        ...form,
        default_max_upload_mb: Number(form.default_max_upload_mb),
      });
      if (res.data?.settings) {
        setInstitution(res.data.settings);
      }
      toast.success('Institution settings updated successfully.');
      loadLogs();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to update settings.'));
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    if (pwForm.new_password.length < 8) {
      toast.error('New password must be at least 8 characters long.');
      return;
    }
    if (pwForm.new_password !== pwForm.confirm_password) {
      toast.error('New password and confirmation do not match.');
      return;
    }
    setChangingPw(true);
    try {
      const res = await api.post('/admin/change-password', {
        current_password: pwForm.current_password,
        new_password: pwForm.new_password,
      });
      if (res.data?.admin) setAdmin(res.data.admin);
      setPwForm({ current_password: '', new_password: '', confirm_password: '' });
      toast.success('Examiner password updated and prior sessions revoked.');
      loadLogs();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to update password.'));
    } finally {
      setChangingPw(false);
    }
  };

  const copyUrl = async (url) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl(''), 2000);
    } catch {
      // ignore clipboard errors on non-HTTPS origins
    }
  };

  return (
    <AdminLayout
      title="Institution Settings"
      subtitle="Configure college branding, Examiner password, upload limits, and review audit logs"
    >
      {loading ? (
        <div className="card p-12 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-academic" /> Loading settings...
        </div>
      ) : (
        <div className="space-y-5">
          {admin?.using_default_password && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              <ShieldAlert className="h-5 w-5 text-amberWarn shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Default Examiner Password In Use</div>
                <p className="text-xs text-amber-900 mt-0.5">
                  You are currently using the default password (<code className="font-mono">Admin@2026</code>). Change it below before starting a live examination.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 space-y-5">
              {/* Institutional Identity */}
              <form onSubmit={handleSave} className="card overflow-hidden">
                <div className="border-b border-borderSubtle bg-slate-50 px-5 py-3.5 flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-navy" />
                  <h2 className="text-sm font-bold text-navy">Institutional Identity &amp; Defaults</h2>
                </div>

                <div className="p-5 space-y-4">
                  <div>
                    <label className="form-label">College / University Name</label>
                    <input
                      type="text"
                      required
                      maxLength={200}
                      className="form-input"
                      value={form.college_name}
                      onChange={(e) => setForm({ ...form, college_name: e.target.value })}
                    />
                  </div>

                  <div>
                    <label className="form-label">Department Name</label>
                    <input
                      type="text"
                      required
                      maxLength={200}
                      className="form-input"
                      value={form.department_name}
                      onChange={(e) => setForm({ ...form, department_name: e.target.value })}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="form-label">Default Registration Prefix</label>
                      <input
                        type="text"
                        required
                        maxLength={10}
                        className="form-input font-mono uppercase"
                        value={form.default_reg_prefix}
                        onChange={(e) =>
                          setForm({ ...form, default_reg_prefix: e.target.value.toUpperCase() })
                        }
                      />
                      <p className="mt-1 text-[11px] text-slate-500">
                        Used for roster validation and new batches (default: 2609).
                      </p>
                    </div>

                    <div>
                      <label className="form-label">Default Max Upload Size (MB)</label>
                      <input
                        type="number"
                        min={1}
                        max={2048}
                        required
                        className="form-input font-mono"
                        value={form.default_max_upload_mb}
                        onChange={(e) => setForm({ ...form, default_max_upload_mb: e.target.value })}
                      />
                      <p className="mt-1 text-[11px] text-slate-500">
                        Per-file upload ceiling pre-filled when creating new batches (1–2048 MB).
                      </p>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex justify-end">
                    <button type="submit" className="btn-primary" disabled={saving}>
                      {saving ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" /> Saving...
                        </>
                      ) : (
                        <>
                          <Save className="h-4 w-4" /> Save Settings
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </form>

              {/* Change Examiner Password */}
              <form onSubmit={handlePasswordChange} className="card overflow-hidden">
                <div className="border-b border-borderSubtle bg-slate-50 px-5 py-3.5 flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-navy" />
                  <h2 className="text-sm font-bold text-navy">Change Examiner Password</h2>
                </div>
                <div className="p-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div>
                      <label className="form-label">Current Password</label>
                      <input
                        type="password"
                        required
                        className="form-input"
                        value={pwForm.current_password}
                        onChange={(e) => setPwForm({ ...pwForm, current_password: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="form-label">New Password</label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        className="form-input"
                        value={pwForm.new_password}
                        onChange={(e) => setPwForm({ ...pwForm, new_password: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="form-label">Confirm New Password</label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        className="form-input"
                        value={pwForm.confirm_password}
                        onChange={(e) => setPwForm({ ...pwForm, confirm_password: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <span className="text-[11px] text-slate-500">
                      Minimum 8 characters. Updating revokes all other signed-in Examiner sessions.
                    </span>
                    <button type="submit" className="btn-secondary shrink-0" disabled={changingPw}>
                      {changingPw ? 'Updating...' : 'Update Password'}
                    </button>
                  </div>
                </div>
              </form>
            </div>

            {/* Detected LAN Access Info */}
            <div className="card overflow-hidden h-fit">
              <div className="border-b border-borderSubtle bg-slate-50 px-5 py-3.5 flex items-center gap-2">
                <Network className="h-4 w-4 text-academic" />
                <h2 className="text-sm font-bold text-navy">Lab LAN Access URLs</h2>
              </div>
              <div className="p-5 space-y-3 text-xs text-slate-600">
                <p>
                  Share one of these URLs with students over your local Ethernet LAN so every terminal opens the same examination portal.
                </p>
                {lanAddresses.length === 0 ? (
                  <div className="rounded border border-slate-200 bg-slate-50 p-3 font-mono text-navy">
                    http://localhost:{port}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {lanAddresses.map((addr) => {
                      const url = `http://${addr.address}:${port}`;
                      return (
                        <div
                          key={url}
                          className="flex items-center justify-between gap-2 rounded border border-borderSubtle bg-slate-50 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="text-[10px] font-semibold uppercase text-slate-500">
                              {addr.interface}
                            </div>
                            <div className="font-mono font-bold text-navy truncate">{url}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyUrl(url)}
                            className="rounded border border-borderSubtle bg-white p-1.5 text-slate-600 hover:text-navy"
                            title="Copy LAN URL"
                          >
                            {copiedUrl === url ? (
                              <Check className="h-3.5 w-3.5 text-emeraldOk" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
                <p className="text-[11px] text-slate-500 pt-1">
                  See <code className="font-mono">deploy/LAN_SETUP.md</code> for static IP, firewall, and optional Nginx HTTPS/TLS setup.
                </p>
              </div>
            </div>
          </div>

          {/* Examiner Audit Log */}
          <div className="card overflow-hidden">
            <div className="border-b border-borderSubtle bg-slate-50 px-5 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ClipboardList className="h-4 w-4 text-navy" />
                <h2 className="text-sm font-bold text-navy">Recent Examiner Audit Log</h2>
              </div>
              <button
                type="button"
                onClick={loadLogs}
                className="btn-secondary !py-1 !px-2.5 !text-xs"
                disabled={logsLoading}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${logsLoading ? 'animate-spin' : ''}`} /> Refresh
              </button>
            </div>
            <div className="overflow-x-auto max-h-72">
              {logs.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">No audit events recorded yet.</div>
              ) : (
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr>
                      <th className="table-header-cell">Timestamp</th>
                      <th className="table-header-cell">Action</th>
                      <th className="table-header-cell">Examiner</th>
                      <th className="table-header-cell">IP</th>
                      <th className="table-header-cell">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {logs.map((l) => (
                      <tr key={l.id} className="hover:bg-slate-50">
                        <td className="table-cell font-mono whitespace-nowrap text-[11px]">
                          {formatDateTime(l.created_at)}
                        </td>
                        <td className="table-cell font-mono font-semibold text-navy whitespace-nowrap text-[11px]">
                          {l.action}
                        </td>
                        <td className="table-cell whitespace-nowrap">{l.admin_username || '—'}</td>
                        <td className="table-cell font-mono whitespace-nowrap text-[11px]">
                          {l.ip_address || '—'}
                        </td>
                        <td className="table-cell text-slate-600">{l.details || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
