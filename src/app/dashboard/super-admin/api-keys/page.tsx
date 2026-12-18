'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  KeyRound,
  Plus,
  Copy,
  Check,
  RefreshCw,
  Trash2,
  ShieldCheck,
  Webhook,
  Activity,
  ExternalLink,
  AlertTriangle,
  Power,
  Send,
  BookOpen,
} from 'lucide-react';
import { toast } from 'sonner';

const SCOPE_LABELS: Record<string, string> = {
  'gate:status:read': 'Gate Status & Credit Balance',
  'gate:scan': 'Scan & Check-In / Check-Out (Consumes Gate Credits)',
  'gate:visitors:read': 'Read Visitors',
  'gate:visitors:write': 'Register & Checkout Visitors',
  'gate:logs:read': 'Read Gate Activity Logs',
  'gate:roster:read': 'Read Student & Staff Rosters',
  'gate:roster:write': 'Sync / Upsert External Student & Staff Rosters',
  'gate:webhooks:manage': 'Test & Manage Webhooks',
};

export default function SuperAdminGateApiKeysPage() {
  const [keys, setKeys] = useState<any[]>([]);
  const [schools, setSchools] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'keys' | 'logs' | 'webhooks'>('keys');

  // Create modal state
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    key_mode: 'partner_multi_school' as 'single_school' | 'partner_multi_school',
    partner_slug: 'ugbekun',
    school_id: '',
    name: '',
    description: '',
    environment: 'live' as 'live' | 'test',
    rate_limit_per_min: 120,
    webhook_url: '',
    allowed_ips: '',
    scopes: [
      'gate:status:read',
      'gate:scan',
      'gate:visitors:read',
      'gate:visitors:write',
      'gate:logs:read',
      'gate:roster:read',
      'gate:roster:write',
    ],
  });

  // One-time revealed key modal
  const [revealedKey, setRevealedKey] = useState<{ rawKey: string; webhookSecret?: string; name: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/super-admin/gate-api-keys', { credentials: 'include', cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load API keys');
      setKeys(data.keys || []);
      setSchools(data.schools || []);
      setLogs(data.request_logs || []);
      setWebhooks(data.webhook_deliveries || []);
    } catch (err: any) {
      toast.error(err.message || 'Could not load Gate API keys');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const toggleScope = (scope: string) => {
    setForm((prev) => ({
      ...prev,
      scopes: prev.scopes.includes(scope)
        ? prev.scopes.filter((s) => s !== scope)
        : [...prev.scopes, scope],
    }));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || (form.key_mode === 'single_school' && !form.school_id)) {
      toast.error(
        form.key_mode === 'single_school'
          ? 'Please select a school and enter a key name'
          : 'Please enter a key name'
      );
      return;
    }
    setCreating(true);
    try {
      const res = await fetch('/api/super-admin/gate-api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to issue key');
      setShowCreate(false);
      setRevealedKey({
        rawKey: data.raw_key,
        webhookSecret: data.webhook_secret,
        name: form.name,
      });
      setForm((prev) => ({ ...prev, name: '', description: '', webhook_url: '', allowed_ips: '' }));
      toast.success('Gate API key issued successfully');
      loadData();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (key: any) => {
    try {
      const res = await fetch('/api/super-admin/gate-api-keys', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id: key.id, is_active: !key.is_active }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update key');
      toast.success(key.is_active ? 'API key paused/revoked' : 'API key re-activated');
      loadData();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleRotate = async (key: any) => {
    if (!confirm(`Rotate "${key.name}"? The old secret key will stop working immediately.`)) return;
    try {
      const res = await fetch('/api/super-admin/gate-api-keys', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id: key.id, action: 'rotate' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Rotation failed');
      setRevealedKey({ rawKey: data.raw_key, name: `${key.name} (Rotated)` });
      toast.success('API key rotated');
      loadData();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleTestWebhook = async (key: any) => {
    try {
      const res = await fetch('/api/super-admin/gate-api-keys', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id: key.id, action: 'test_webhook' }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(`Webhook delivered (HTTP ${data.delivery?.status} in ${data.delivery?.latency_ms}ms)`);
      } else {
        toast.error(`Webhook failed: ${data.delivery?.error || data.error}`);
      }
      loadData();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleDelete = async (key: any) => {
    if (!confirm(`Permanently delete "${key.name}" (${key.key_prefix}...)?`)) return;
    try {
      const res = await fetch(`/api/super-admin/gate-api-keys?id=${encodeURIComponent(key.id)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Delete failed');
      toast.success('API key deleted');
      loadData();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const copyText = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    toast.success('Copied to clipboard');
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-6 p-4 sm:p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="bg-gradient-to-r from-[#0A1128] via-slate-900 to-emerald-950 rounded-3xl p-6 text-white shadow-lg border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold uppercase tracking-wider">
            <ShieldCheck size={13} />
            <span>Super Admin Exclusively</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight">Gate Management External API Keys</h1>
          <p className="text-xs sm:text-sm text-slate-300 max-w-2xl">
            Issue school-scoped API keys (<code className="text-emerald-300">mrd_live_*</code>) so external ERPs, turnstiles, and partner apps can integrate with MyEduRide Gate Management using each school&apos;s existing Gate Credit Units.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link
            href="/docs/gate-api"
            target="_blank"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/15 transition-colors"
          >
            <BookOpen size={15} />
            <span>Developer Docs</span>
            <ExternalLink size={12} />
          </Link>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black shadow-md transition-colors cursor-pointer"
          >
            <Plus size={16} />
            <span>Issue New API Key</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'keys', label: `Issued Keys (${keys.length})`, icon: KeyRound },
          { id: 'logs', label: `API Request Logs (${logs.length})`, icon: Activity },
          { id: 'webhooks', label: `Webhook Deliveries (${webhooks.length})`, icon: Webhook },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as any)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                activeTab === t.id
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon size={14} />
              <span>{t.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={loadData}
          className="ml-auto inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          <span>Refresh</span>
        </button>
      </div>

      {/* KEYS TAB */}
      {activeTab === 'keys' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-sm text-slate-500">Loading Gate API keys...</div>
          ) : keys.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <KeyRound className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-700">No External Gate API Keys Issued Yet</p>
              <p className="text-xs text-slate-500">
                Click &ldquo;Issue New API Key&rdquo; above to grant an external platform scoped access to a school&apos;s gate.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase text-slate-500">
                  <tr>
                    <th className="p-3.5">Key &amp; School</th>
                    <th className="p-3.5">Prefix &amp; Mode</th>
                    <th className="p-3.5">Scopes</th>
                    <th className="p-3.5">Usage &amp; Limit</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {keys.map((k) => (
                    <tr key={k.id} className="hover:bg-slate-50/70">
                      <td className="p-3.5">
                        <p className="font-extrabold text-slate-900">{k.name}</p>
                        <p className="text-[11px] text-emerald-700 font-semibold">{k.school_name}</p>
                        {k.webhook_url && (
                          <p className="text-[10px] text-slate-400 font-mono truncate max-w-[220px]" title={k.webhook_url}>
                            WH: {k.webhook_url}
                          </p>
                        )}
                      </td>
                      <td className="p-3.5 font-mono">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold">
                          {k.key_prefix}••••••••
                        </span>
                        <span
                          className={`ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                            k.environment === 'live'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {k.environment}
                        </span>
                      </td>
                      <td className="p-3.5">
                        <div className="flex flex-wrap gap-1 max-w-[260px]">
                          {(k.scopes || []).map((s: string) => (
                            <span key={s} className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-mono">
                              {s}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="p-3.5 text-slate-600">
                        <p className="font-bold text-slate-900">{Number(k.total_requests || 0).toLocaleString()} calls</p>
                        <p className="text-[10px] text-slate-500">{k.rate_limit_per_min}/min cap</p>
                        {k.last_used_at && (
                          <p className="text-[10px] text-slate-400">
                            Last: {new Date(k.last_used_at).toLocaleString()}
                          </p>
                        )}
                      </td>
                      <td className="p-3.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black ${
                            k.is_active
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-700'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${k.is_active ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                          {k.is_active ? 'ACTIVE' : 'REVOKED'}
                        </span>
                      </td>
                      <td className="p-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {k.webhook_url && (
                            <button
                              type="button"
                              onClick={() => handleTestWebhook(k)}
                              className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                              title="Send test webhook"
                            >
                              <Send size={13} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRotate(k)}
                            className="p-1.5 rounded-lg border border-slate-200 hover:bg-amber-50 text-amber-700 cursor-pointer"
                            title="Rotate API Key"
                          >
                            <RefreshCw size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(k)}
                            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                            title={k.is_active ? 'Revoke / Pause' : 'Activate'}
                          >
                            <Power size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(k)}
                            className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-600 cursor-pointer"
                            title="Delete permanently"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* LOGS TAB */}
      {activeTab === 'logs' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase text-slate-500">
              <tr>
                <th className="p-3">Time</th>
                <th className="p-3">Method &amp; Path</th>
                <th className="p-3">Status</th>
                <th className="p-3">Latency</th>
                <th className="p-3">IP</th>
                <th className="p-3">Request ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-slate-400 font-sans">
                    No external API requests logged yet.
                  </td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id}>
                    <td className="p-3 text-slate-500">{new Date(l.created_at).toLocaleString()}</td>
                    <td className="p-3 font-bold text-slate-800">
                      {l.method} {l.path}
                    </td>
                    <td className="p-3">
                      <span
                        className={`px-2 py-0.5 rounded font-bold ${
                          l.status_code < 300
                            ? 'bg-emerald-100 text-emerald-800'
                            : l.status_code < 500
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {l.status_code}
                      </span>
                    </td>
                    <td className="p-3 text-slate-600">{l.latency_ms}ms</td>
                    <td className="p-3 text-slate-500">{l.ip_address}</td>
                    <td className="p-3 text-slate-400">{l.request_id}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* WEBHOOKS TAB */}
      {activeTab === 'webhooks' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase text-slate-500">
              <tr>
                <th className="p-3">Time</th>
                <th className="p-3">Event</th>
                <th className="p-3">Endpoint</th>
                <th className="p-3">Result</th>
                <th className="p-3">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[11px]">
              {webhooks.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-slate-400">
                    No webhook deliveries yet.
                  </td>
                </tr>
              ) : (
                webhooks.map((w) => (
                  <tr key={w.id}>
                    <td className="p-3 text-slate-500 font-mono">{new Date(w.created_at).toLocaleString()}</td>
                    <td className="p-3 font-mono font-bold text-slate-800">{w.event_type}</td>
                    <td className="p-3 font-mono text-slate-600 truncate max-w-[260px]">{w.webhook_url}</td>
                    <td className="p-3">
                      <span
                        className={`px-2 py-0.5 rounded font-bold ${
                          w.delivered ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {w.delivered ? `HTTP ${w.response_status}` : `FAILED (${w.response_status || 'NET'})`}
                      </span>
                    </td>
                    <td className="p-3 font-mono text-slate-500">{w.latency_ms}ms</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* CREATE KEY MODAL */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreate}
            className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <h2 className="text-lg font-black text-slate-900">Issue Gate API Key</h2>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Key Scope Mode *</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, key_mode: 'partner_multi_school', school_id: '' })}
                    className={`rounded-xl border px-3 py-2 text-left transition ${
                      form.key_mode === 'partner_multi_school'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-900 font-bold'
                        : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div>Partner / Multi-School</div>
                    <div className="text-[10px] font-normal opacity-80">e.g. Ugbekun 2.0 (auto-creates schools)</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, key_mode: 'single_school' })}
                    className={`rounded-xl border px-3 py-2 text-left transition ${
                      form.key_mode === 'single_school'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-900 font-bold'
                        : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div>Single School</div>
                    <div className="text-[10px] font-normal opacity-80">Locked to one MyEduRide school</div>
                  </button>
                </div>
              </div>

              {form.key_mode === 'partner_multi_school' ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-[11px] text-emerald-900">
                  <strong>Auto-Provisioning Enabled:</strong> Use this single key in Ugbekun&apos;s Global Settings. Each Ugbekun branch will automatically create its own school record and separate Gate Credit balance in MyEduRide on first connection.
                </div>
              ) : (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Target School *</label>
                  <select
                    required
                    value={form.school_id}
                    onChange={(e) => setForm({ ...form, school_id: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 font-medium"
                  >
                    <option value="">-- Select School --</option>
                    {schools.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Key Label *</label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Main Gate Turnstile"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Environment</label>
                  <select
                    value={form.environment}
                    onChange={(e) => setForm({ ...form, environment: e.target.value as any })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  >
                    <option value="live">Live (mrd_live_*)</option>
                    <option value="test">Test (mrd_test_*)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1.5">Granted Scopes</label>
                <div className="grid grid-cols-1 gap-1.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  {Object.entries(SCOPE_LABELS).map(([scope, label]) => (
                    <label key={scope} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.scopes.includes(scope)}
                        onChange={() => toggleScope(scope)}
                        className="rounded text-emerald-600"
                      />
                      <span className="font-mono text-[11px] font-bold text-slate-800">{scope}</span>
                      <span className="text-[11px] text-slate-500">— {label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Rate Limit (req/min)</label>
                  <input
                    type="number"
                    min={10}
                    max={1000}
                    value={form.rate_limit_per_min}
                    onChange={(e) => setForm({ ...form, rate_limit_per_min: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Allowed IPs (optional CSV)</label>
                  <input
                    value={form.allowed_ips}
                    onChange={(e) => setForm({ ...form, allowed_ips: e.target.value })}
                    placeholder="Leave blank for any IP"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Partner Webhook URL (optional)</label>
                <input
                  type="url"
                  value={form.webhook_url}
                  onChange={(e) => setForm({ ...form, webhook_url: e.target.value })}
                  placeholder="https://partner-erp.com/webhooks/myeduride"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                {creating ? 'Generating...' : 'Generate Secret Key'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ONE-TIME KEY REVEAL MODAL */}
      {revealedKey && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-emerald-200 space-y-4">
            <div className="flex items-center gap-2.5 text-amber-700 bg-amber-50 border border-amber-200 rounded-2xl p-3 text-xs font-bold">
              <AlertTriangle size={18} className="shrink-0" />
              <span>Copy this API key now — for security, it is hashed with SHA-256 and cannot be viewed again.</span>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-bold text-slate-500 uppercase">API Key ({revealedKey.name})</p>
              <div className="flex items-center gap-2 bg-slate-900 text-emerald-300 p-3 rounded-xl font-mono text-xs break-all">
                <span className="flex-1">{revealedKey.rawKey}</span>
                <button
                  type="button"
                  onClick={() => copyText(revealedKey.rawKey)}
                  className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white shrink-0 cursor-pointer"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </div>
            </div>

            {revealedKey.webhookSecret && (
              <div className="space-y-1">
                <p className="text-xs font-bold text-slate-500 uppercase">Webhook Signing Secret (HMAC-SHA256)</p>
                <div className="flex items-center gap-2 bg-slate-100 text-slate-800 p-2.5 rounded-xl font-mono text-xs break-all">
                  <span className="flex-1">{revealedKey.webhookSecret}</span>
                  <button
                    type="button"
                    onClick={() => copyText(revealedKey.webhookSecret!)}
                    className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 shrink-0 cursor-pointer"
                  >
                    <Copy size={13} />
                  </button>
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setRevealedKey(null)}
                className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black cursor-pointer"
              >
                I Have Saved This Key
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
