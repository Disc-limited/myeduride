'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
    ShieldCheck,
    KeyRound,
    Webhook,
    Copy,
    Check,
    Download,
    Terminal,
    Lock,
    Zap,
    BookOpen,
    ArrowLeft,
    ExternalLink,
} from 'lucide-react';

type CodeLang = 'curl' | 'javascript' | 'python' | 'php';

const BASE_URL = 'https://myeduride.com/api/v1/gate';

const SCOPES = [
    { scope: 'gate:status:read', access: 'Read school gate open/closed status and remaining Gate Credit Units.' },
    { scope: 'gate:scan', access: 'Validate QR/RFID badges (`POST /scan`) and commit check-in/check-out (`POST /accept`).' },
    { scope: 'gate:logs:read', access: 'Query paginated `gate_activity_logs` for the school.' },
    { scope: 'gate:visitors:read', access: 'List school visitors and active check-ins.' },
    { scope: 'gate:visitors:write', access: 'Register visitor arrivals and check out visitors.' },
    { scope: 'gate:roster:read', access: 'Sync paginated student and staff directories.' },
    { scope: 'gate:roster:write', access: 'Push/upsert external ERP students and QR ID card tokens (`POST /roster/sync`).' },
    { scope: 'gate:webhooks:manage', access: 'Trigger signed `gate.webhook.test` webhook pings.' },
];

const WEBHOOK_EVENTS = [
    { event: 'gate.student.checked_in', desc: 'Fired when a student arrival is committed via `/accept`.' },
    { event: 'gate.student.checked_out', desc: 'Fired when a student departure is committed via `/accept`.' },
    { event: 'gate.staff.clocked_in', desc: 'Fired when a staff member clocks in via `/accept`.' },
    { event: 'gate.staff.clocked_out', desc: 'Fired when a staff member clocks out via `/accept`.' },
    { event: 'gate.visitor.arrived', desc: 'Fired when a visitor is registered via `POST /visitors`.' },
    { event: 'gate.visitor.departed', desc: 'Fired when a visitor is checked out via `PATCH /visitors/{id}/checkout`.' },
    { event: 'gate.credits.low', desc: 'Fired when remaining Gate Credit Units drop to 5 or below.' },
    { event: 'gate.webhook.test', desc: 'Test event sent from Super Admin dashboard or `POST /webhooks/test`.' },
];

interface EndpointDoc {
    method: 'GET' | 'POST' | 'PATCH';
    path: string;
    scope: string;
    summary: string;
    details: string;
    snippets: Record<CodeLang, string>;
    sampleResponse: string;
}

const ENDPOINTS: EndpointDoc[] = [
    {
        method: 'GET',
        path: '/status',
        scope: 'gate:status:read',
        summary: 'Get Gate Status & Credit Units',
        details: 'Returns school metadata, whether the gate is currently open for the day, and remaining Gate Credit Units. Cash wallet balances are never exposed.',
        snippets: {
            curl: `curl -X GET "${BASE_URL}/status" \\
  -H "Authorization: Bearer mrd_live_YOUR_API_KEY"`,
            javascript: `const res = await fetch('${BASE_URL}/status', {
  headers: { Authorization: 'Bearer mrd_live_YOUR_API_KEY' },
});
const data = await res.json();
console.log(data);`,
            python: `import requests

res = requests.get(
    "${BASE_URL}/status",
    headers={"Authorization": "Bearer mrd_live_YOUR_API_KEY"},
    timeout=10,
)
print(res.json())`,
            php: `<?php
$ch = curl_init("${BASE_URL}/status");
curl_setopt($ch, CURLOPT_HTTPHEADER, [
    "Authorization: Bearer mrd_live_YOUR_API_KEY"
]);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
echo curl_exec($ch);`,
        },
        sampleResponse: `{
  "ok": true,
  "data": {
    "school": { "id": "uuid", "name": "Fortune Spring Academy", "code": "FSA" },
    "gate_day": { "is_open": true, "reason": null },
    "credits": {
      "remaining_units": 142.5,
      "cost_per_scan": 0.5,
      "can_scan": true
    }
  },
  "meta": { "request_id": "req_...", "environment": "live" }
}`,
    },
    {
        method: 'POST',
        path: '/scan',
        scope: 'gate:scan',
        summary: 'Validate Badge / QR Code',
        details: 'Resolves a student or staff QR/RFID badge strictly inside the key’s school, checks gate day rules, duplicate scans, and Gate Credit eligibility. Does not deduct credits.',
        snippets: {
            curl: `curl -X POST "${BASE_URL}/scan" \\
  -H "Authorization: Bearer mrd_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"qr_code":"STU-2026-0041","action":"auto","device_id":"TURNSTILE-01"}'`,
            javascript: `const res = await fetch('${BASE_URL}/scan', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer mrd_live_YOUR_API_KEY',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    qr_code: 'STU-2026-0041',
    action: 'auto',
    device_id: 'TURNSTILE-01',
  }),
});
const data = await res.json();`,
            python: `import requests

res = requests.post(
    "${BASE_URL}/scan",
    headers={"Authorization": "Bearer mrd_live_YOUR_API_KEY"},
    json={"qr_code": "STU-2026-0041", "action": "auto", "device_id": "TURNSTILE-01"},
    timeout=10,
)
print(res.json())`,
            php: `<?php
$ch = curl_init("${BASE_URL}/scan");
curl_setopt($ch, CURLOPT_POST, true);
curl_setopt($ch, CURLOPT_HTTPHEADER, [
    "Authorization: Bearer mrd_live_YOUR_API_KEY",
    "Content-Type: application/json"
]);
curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode([
    "qr_code" => "STU-2026-0041",
    "action" => "auto",
    "device_id" => "TURNSTILE-01"
]));
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
echo curl_exec($ch);`,
        },
        sampleResponse: `{
  "ok": true,
  "data": {
    "entity_type": "student",
    "entity_id": "uuid",
    "name": "Adaeze Obi",
    "class_name": "Grade 5A",
    "photo_url": "https://myeduride-storage.objects.pipeops.run/...",
    "recommended_action": "arrival",
    "allowed": true,
    "credits_required": 0.5
  }
}`,
    },
    {
        method: 'POST',
        path: '/accept',
        scope: 'gate:scan',
        summary: 'Commit Check-In / Check-Out (0.5 Unit)',
        details: 'Commits the student or staff gate event, deducts 0.5 Gate Credit Unit (for `live` keys; skipped for `test` keys), notifies parents, writes `gate_activity_logs`, and fires signed webhooks.',
        snippets: {
            curl: `curl -X POST "${BASE_URL}/accept" \\
  -H "Authorization: Bearer mrd_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"entity_type":"student","entity_id":"STUDENT_UUID","action":"arrival","gate_name":"Main Gate","device_id":"TURNSTILE-01"}'`,
            javascript: `const res = await fetch('${BASE_URL}/accept', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer mrd_live_YOUR_API_KEY',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    entity_type: 'student',
    entity_id: 'STUDENT_UUID',
    action: 'arrival',
    gate_name: 'Main Gate',
    device_id: 'TURNSTILE-01',
  }),
});`,
            python: `import requests

res = requests.post(
    "${BASE_URL}/accept",
    headers={"Authorization": "Bearer mrd_live_YOUR_API_KEY"},
    json={
        "entity_type": "student",
        "entity_id": "STUDENT_UUID",
        "action": "arrival",
        "gate_name": "Main Gate",
        "device_id": "TURNSTILE-01",
    },
    timeout=10,
)`,
            php: `<?php
$ch = curl_init("${BASE_URL}/accept");
curl_setopt($ch, CURLOPT_POST, true);
curl_setopt($ch, CURLOPT_HTTPHEADER, [
    "Authorization: Bearer mrd_live_YOUR_API_KEY",
    "Content-Type: application/json"
]);
curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode([
    "entity_type" => "student",
    "entity_id" => "STUDENT_UUID",
    "action" => "arrival",
    "gate_name" => "Main Gate"
]));
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
echo curl_exec($ch);`,
        },
        sampleResponse: `{
  "ok": true,
  "data": {
    "recorded": true,
    "entity_type": "student",
    "entity_id": "STUDENT_UUID",
    "action": "arrival",
    "credits_deducted": 0.5,
    "remaining_units": 142.0,
    "parent_notified": true
  }
}`,
    },
    {
        method: 'GET',
        path: '/activity-logs',
        scope: 'gate:logs:read',
        summary: 'Query Gate Activity Logs',
        details: 'Retrieve paginated gate activity logs filtered by `date` (`YYYY-MM-DD`) and `event_type`.',
        snippets: {
            curl: `curl -X GET "${BASE_URL}/activity-logs?date=2026-12-16&limit=25" \\
  -H "Authorization: Bearer mrd_live_YOUR_API_KEY"`,
            javascript: `const res = await fetch('${BASE_URL}/activity-logs?date=2026-12-16&limit=25', {
  headers: { Authorization: 'Bearer mrd_live_YOUR_API_KEY' },
});`,
            python: `res = requests.get(
    "${BASE_URL}/activity-logs",
    params={"date": "2026-12-16", "limit": 25},
    headers={"Authorization": "Bearer mrd_live_YOUR_API_KEY"},
)`,
            php: `<?php
$ch = curl_init("${BASE_URL}/activity-logs?date=2026-12-16&limit=25");
curl_setopt($ch, CURLOPT_HTTPHEADER, ["Authorization: Bearer mrd_live_YOUR_API_KEY"]);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
echo curl_exec($ch);`,
        },
        sampleResponse: `{
  "ok": true,
  "data": {
    "logs": [ ... ],
    "pagination": { "limit": 25, "offset": 0, "total": 118 }
  }
}`,
    },
    {
        method: 'POST',
        path: '/visitors',
        scope: 'gate:visitors:write',
        summary: 'Register Visitor Entry',
        details: 'Creates a visitor check-in record for the school and emits `gate.visitor.arrived`. Use `GET /visitors` (scope `gate:visitors:read`) to list visitors and `PATCH /visitors/{id}/checkout` to log exits.',
        snippets: {
            curl: `curl -X POST "${BASE_URL}/visitors" \\
  -H "Authorization: Bearer mrd_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"visitor_name":"Chinedu Okafor","phone":"+2348012345678","purpose":"Facility Maintenance","host_name":"Principal"}'`,
            javascript: `const res = await fetch('${BASE_URL}/visitors', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer mrd_live_YOUR_API_KEY',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    visitor_name: 'Chinedu Okafor',
    phone: '+2348012345678',
    purpose: 'Facility Maintenance',
    host_name: 'Principal',
  }),
});`,
            python: `res = requests.post(
    "${BASE_URL}/visitors",
    headers={"Authorization": "Bearer mrd_live_YOUR_API_KEY"},
    json={
        "visitor_name": "Chinedu Okafor",
        "phone": "+2348012345678",
        "purpose": "Facility Maintenance",
        "host_name": "Principal",
    },
)`,
            php: `<?php
$ch = curl_init("${BASE_URL}/visitors");
curl_setopt($ch, CURLOPT_POST, true);
curl_setopt($ch, CURLOPT_HTTPHEADER, [
    "Authorization: Bearer mrd_live_YOUR_API_KEY",
    "Content-Type: application/json"
]);
curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode([
    "visitor_name" => "Chinedu Okafor",
    "purpose" => "Facility Maintenance"
]));
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
echo curl_exec($ch);`,
        },
        sampleResponse: `{
  "ok": true,
  "data": {
    "id": "visitor_uuid",
    "visitor_name": "Chinedu Okafor",
    "status": "checked_in",
    "check_in_time": "2026-12-16T08:15:00.000Z"
  }
}`,
    },
    {
        method: 'GET',
        path: '/roster/students',
        scope: 'gate:roster:read',
        summary: 'Sync Student & Staff Rosters',
        details: 'Paginated school student directory (`GET /roster/students`) and staff directory (`GET /roster/staff`) with optional `?search=` filtering.',
        snippets: {
            curl: `curl -X GET "${BASE_URL}/roster/students?limit=50&offset=0" \\
  -H "Authorization: Bearer mrd_live_YOUR_API_KEY"`,
            javascript: `const res = await fetch('${BASE_URL}/roster/students?limit=50&offset=0', {
  headers: { Authorization: 'Bearer mrd_live_YOUR_API_KEY' },
});`,
            python: `res = requests.get(
    "${BASE_URL}/roster/students",
    params={"limit": 50, "offset": 0},
    headers={"Authorization": "Bearer mrd_live_YOUR_API_KEY"},
)`,
            php: `<?php
$ch = curl_init("${BASE_URL}/roster/students?limit=50&offset=0");
curl_setopt($ch, CURLOPT_HTTPHEADER, ["Authorization: Bearer mrd_live_YOUR_API_KEY"]);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
echo curl_exec($ch);`,
        },
        sampleResponse: `{
  "ok": true,
  "data": {
    "students": [ ... ],
    "pagination": { "limit": 50, "offset": 0, "total": 521 }
  }
}`,
    },
];

function methodColor(method: EndpointDoc['method']) {
    if (method === 'GET') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    if (method === 'POST') return 'bg-blue-500/15 text-blue-300 border-blue-500/30';
    return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
}

export default function GateApiDocsPage() {
    const [lang, setLang] = useState<CodeLang>('curl');
    const [copiedId, setCopiedId] = useState<string | null>(null);

    const copyText = (id: string, text: string) => {
        navigator.clipboard?.writeText(text);
        setCopiedId(id);
        setTimeout(() => setCopiedId(null), 1800);
    };

    const webhookVerifyNode = `import crypto from 'crypto';

export function verifyMyEduRideWebhook(rawBody, headers, webhookSecret) {
  const timestamp = headers['x-myeduride-timestamp'];
  const signature = headers['x-myeduride-signature']; // "sha256=..."
  if (!timestamp || !signature) return false;

  // Optional replay protection: reject payloads older than 5 minutes
  const ageSeconds = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (ageSeconds > 300) return false;

  const expected =
    'sha256=' +
    crypto
      .createHmac('sha256', webhookSecret)
      .update(\`\${timestamp}.\${rawBody}\`)
      .digest('hex');

  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}`;

    return (
        <div className="min-h-screen bg-slate-950 text-slate-100">
            {/* Top Bar */}
            <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
                <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
                    <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
                            <ShieldCheck className="h-5 w-5" />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <span className="text-base font-bold tracking-tight text-white">
                                    MyEduRide Gate API
                                </span>
                                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-300">
                                    v1.0
                                </span>
                            </div>
                            <p className="text-xs text-slate-400">External Partner & Hardware Integration Docs</p>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <a
                            href="/api/v1/gate/openapi.json"
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/50 hover:text-white"
                        >
                            <Download className="h-3.5 w-3.5 text-emerald-400" />
                            OpenAPI 3.1 JSON
                            <ExternalLink className="h-3 w-3 opacity-60" />
                        </a>
                        <Link
                            href="/dashboard/super-admin/api-keys"
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
                        >
                            <KeyRound className="h-3.5 w-3.5" />
                            Super Admin Key Portal
                        </Link>
                    </div>
                </div>
            </header>

            <main className="mx-auto max-w-6xl space-y-12 px-4 py-10 sm:px-6">
                {/* Hero */}
                <section className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/30 p-6 sm:p-8">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-emerald-400">
                        <BookOpen className="h-4 w-4" />
                        <span>Developer Reference</span>
                    </div>
                    <h1 className="mt-3 text-2xl font-bold tracking-tight text-white sm:text-3xl">
                        Integrate External Platforms with MyEduRide Gate Management
                    </h1>
                    <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-300">
                        Connect school ERPs, biometric turnstiles, RFID/QR gate scanners, and estate security
                        systems directly to MyEduRide. Every API key is issued exclusively by a MyEduRide Super
                        Admin, strictly isolated to a single school, and billed against that school&apos;s
                        existing <strong>Gate Credit Units</strong>.
                    </p>

                    <div className="mt-6 grid gap-4 sm:grid-cols-3">
                        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                                <Terminal className="h-4 w-4 text-emerald-400" /> Base URL
                            </div>
                            <code className="mt-2 block break-all text-xs font-mono text-emerald-300">
                                {BASE_URL}
                            </code>
                        </div>
                        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                                <Lock className="h-4 w-4 text-blue-400" /> Authentication
                            </div>
                            <p className="mt-2 text-xs text-slate-300">
                                <code>Authorization: Bearer mrd_live_...</code> or <code>X-API-Key</code> header.
                            </p>
                        </div>
                        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                                <Zap className="h-4 w-4 text-amber-400" /> Billing & Rate Limits
                            </div>
                            <p className="mt-2 text-xs text-slate-300">
                                <strong>0.5 Gate Credit Unit</strong> per live <code>/accept</code>. Test keys (
                                <code>mrd_test_*</code>) do not deduct units. Default 60 req/min.
                            </p>
                        </div>
                    </div>
                </section>

                {/* Scopes Table */}
                <section className="space-y-4">
                    <h2 className="text-xl font-bold text-white">Permission Scopes</h2>
                    <p className="text-sm text-slate-400">
                        Keys follow least-privilege access. Request only the scopes required by your integration
                        from your MyEduRide Super Admin.
                    </p>
                    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
                        <table className="w-full text-left text-sm">
                            <thead className="border-b border-slate-800 bg-slate-900 text-xs uppercase text-slate-400">
                                <tr>
                                    <th className="px-4 py-3">Scope</th>
                                    <th className="px-4 py-3">Capabilities</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/80">
                                {SCOPES.map((item) => (
                                    <tr key={item.scope}>
                                        <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-emerald-300">
                                            {item.scope}
                                        </td>
                                        <td className="px-4 py-3 text-slate-300">{item.access}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>

                {/* Endpoints */}
                <section className="space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                            <h2 className="text-xl font-bold text-white">REST API Endpoints</h2>
                            <p className="text-sm text-slate-400">
                                All responses return JSON with <code>ok</code>, <code>data</code> (or{' '}
                                <code>error</code>), and <code>meta.request_id</code>.
                            </p>
                        </div>
                        <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900 p-1">
                            {(['curl', 'javascript', 'python', 'php'] as CodeLang[]).map((l) => (
                                <button
                                    key={l}
                                    type="button"
                                    onClick={() => setLang(l)}
                                    className={`rounded-md px-3 py-1 text-xs font-semibold capitalize transition ${
                                        lang === l
                                            ? 'bg-emerald-600 text-white'
                                            : 'text-slate-400 hover:text-white'
                                    }`}
                                >
                                    {l}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="space-y-6">
                        {ENDPOINTS.map((ep) => {
                            const snippet = ep.snippets[lang];
                            const copyKey = `${ep.method}-${ep.path}-${lang}`;
                            return (
                                <article
                                    key={`${ep.method}-${ep.path}`}
                                    className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60"
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-5 py-4">
                                        <div className="flex flex-wrap items-center gap-2.5">
                                            <span
                                                className={`rounded-md border px-2 py-0.5 font-mono text-xs font-bold ${methodColor(
                                                    ep.method
                                                )}`}
                                            >
                                                {ep.method}
                                            </span>
                                            <code className="font-mono text-sm font-semibold text-white">
                                                {ep.path}
                                            </code>
                                            <span className="text-sm text-slate-400">— {ep.summary}</span>
                                        </div>
                                        <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-xs text-emerald-300">
                                            {ep.scope}
                                        </span>
                                    </div>

                                    <div className="grid gap-5 p-5 lg:grid-cols-2">
                                        <div className="space-y-3">
                                            <p className="text-sm leading-relaxed text-slate-300">
                                                {ep.details}
                                            </p>
                                            <div className="relative rounded-xl border border-slate-800 bg-slate-950 p-4">
                                                <div className="mb-2 flex items-center justify-between">
                                                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                                        Request ({lang})
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => copyText(copyKey, snippet)}
                                                        className="inline-flex items-center gap-1 rounded-md border border-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:border-slate-700 hover:text-white"
                                                    >
                                                        {copiedId === copyKey ? (
                                                            <>
                                                                <Check className="h-3 w-3 text-emerald-400" />
                                                                Copied
                                                            </>
                                                        ) : (
                                                            <>
                                                                <Copy className="h-3 w-3" />
                                                                Copy
                                                            </>
                                                        )}
                                                    </button>
                                                </div>
                                                <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-slate-200">
                                                    <code>{snippet}</code>
                                                </pre>
                                            </div>
                                        </div>

                                        <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
                                            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                                Sample JSON Response
                                            </div>
                                            <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-emerald-200/90">
                                                <code>{ep.sampleResponse}</code>
                                            </pre>
                                        </div>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                </section>

                {/* Webhooks */}
                <section className="space-y-5">
                    <div className="flex items-center gap-2">
                        <Webhook className="h-5 w-5 text-emerald-400" />
                        <h2 className="text-xl font-bold text-white">Real-Time Webhooks & HMAC Verification</h2>
                    </div>
                    <p className="text-sm text-slate-300">
                        Configure a HTTPS <code>webhook_url</code> on your API key to receive real-time POST
                        notifications. Every request includes <code>X-MyEduRide-Event</code>,{' '}
                        <code>X-MyEduRide-Timestamp</code>, and <code>X-MyEduRide-Signature</code> (
                        <code>sha256=&lt;hex&gt;</code> computed over <code>timestamp + &quot;.&quot; + rawBody</code>).
                    </p>

                    <div className="grid gap-6 lg:grid-cols-2">
                        <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/50">
                            <table className="w-full text-left text-xs">
                                <thead className="border-b border-slate-800 bg-slate-900 uppercase text-slate-400">
                                    <tr>
                                        <th className="px-4 py-3">Event</th>
                                        <th className="px-4 py-3">Trigger</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-800/80">
                                    {WEBHOOK_EVENTS.map((ev) => (
                                        <tr key={ev.event}>
                                            <td className="whitespace-nowrap px-4 py-2.5 font-mono text-emerald-300">
                                                {ev.event}
                                            </td>
                                            <td className="px-4 py-2.5 text-slate-300">{ev.desc}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        <div className="relative rounded-xl border border-slate-800 bg-slate-950 p-4">
                            <div className="mb-2 flex items-center justify-between">
                                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                    Node.js Signature Verification
                                </span>
                                <button
                                    type="button"
                                    onClick={() => copyText('webhook-node', webhookVerifyNode)}
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:text-white"
                                >
                                    {copiedId === 'webhook-node' ? (
                                        <>
                                            <Check className="h-3 w-3 text-emerald-400" />
                                            Copied
                                        </>
                                    ) : (
                                        <>
                                            <Copy className="h-3 w-3" />
                                            Copy
                                        </>
                                    )}
                                </button>
                            </div>
                            <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-slate-200">
                                <code>{webhookVerifyNode}</code>
                            </pre>
                        </div>
                    </div>
                </section>

                {/* Footer */}
                <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-6 text-xs text-slate-500">
                    <span>MyEduRide External Gate Management API v1</span>
                    <Link
                        href="/"
                        className="inline-flex items-center gap-1 text-slate-400 hover:text-white"
                    >
                        <ArrowLeft className="h-3.5 w-3.5" /> Back to MyEduRide
                    </Link>
                </footer>
            </main>
        </div>
    );
}
