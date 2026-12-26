import React, { useEffect, useState } from 'react';
import { Save, Building2, Network, Loader2, Copy, Check } from 'lucide-react';
import AdminLayout from '../components/AdminLayout';
import { api, getApiError } from '../api/client';
import { useApp } from '../context/AppContext';
import { useToast } from '../context/ToastContext';

export default function AdminSettingsPage() {
  const { setInstitution } = useApp();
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
      } catch (err) {
        toast.error(getApiError(err, 'Failed to load settings.'));
      } finally {
        setLoading(false);
      }
    })();
  }, [toast]);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.put('/admin/settings', {
        ...form,
        default_max_upload_mb: Number(form.default_max_upload_mb) || 250,
      });
      if (res.data?.settings) {
        setInstitution(res.data.settings);
      }
      toast.success('Institution settings updated successfully.');
    } catch (err) {
      toast.error(getApiError(err, 'Failed to update settings.'));
    } finally {
      setSaving(false);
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
      subtitle="Configure college branding, default registration prefix, and lab upload limits"
    >
      {loading ? (
        <div className="card p-12 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-academic" /> Loading settings...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleSave} className="lg:col-span-2 card overflow-hidden">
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
                    className="form-input font-mono uppercase"
                    value={form.default_reg_prefix}
                    onChange={(e) =>
                      setForm({ ...form, default_reg_prefix: e.target.value.toUpperCase() })
                    }
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Used for roster spreadsheet validation and new batches (default: 2609).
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
                    Per-file upload ceiling pre-filled when creating new batches.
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
                See <code className="font-mono">deploy/LAN_SETUP.md</code> for static IP, Windows/Linux firewall, and optional Nginx port 80 setup.
              </p>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
