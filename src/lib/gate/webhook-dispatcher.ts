import crypto from 'crypto';
import { getAdminClient } from '@/lib/supabase/admin';

export type GateWebhookEventType =
  | 'gate.student.checked_in'
  | 'gate.student.checked_out'
  | 'gate.staff.clocked_in'
  | 'gate.staff.clocked_out'
  | 'gate.visitor.arrived'
  | 'gate.visitor.approved'
  | 'gate.visitor.departed'
  | 'gate.credits.low'
  | 'gate.webhook.test';

export function signWebhookPayload(timestampSec: string, rawBody: string, secret: string): string {
  const hmac = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
  return `sha256=${hmac}`;
}

export async function deliverSingleWebhook(params: {
  apiKeyId: string;
  schoolId: string;
  webhookUrl: string;
  webhookSecret: string;
  eventType: GateWebhookEventType;
  data: Record<string, unknown>;
}): Promise<{ delivered: boolean; status: number | null; latency_ms: number; error?: string }> {
  const started = Date.now();
  const timestampSec = String(Math.floor(started / 1000));
  const payload = {
    event: params.eventType,
    school_id: params.schoolId,
    timestamp: new Date(started).toISOString(),
    data: params.data,
  };
  const rawBody = JSON.stringify(payload);
  const signature = signWebhookPayload(timestampSec, rawBody, params.webhookSecret);

  let status: number | null = null;
  let responseBody = '';
  let delivered = false;
  let errorMsg: string | undefined;

  try {
    const res = await fetch(params.webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MyEduRide-Gate-Webhooks/1.0',
        'X-MyEduRide-Event': params.eventType,
        'X-MyEduRide-Timestamp': timestampSec,
        'X-MyEduRide-Signature': signature,
      },
      body: rawBody,
      signal: AbortSignal.timeout(5000),
    });
    status = res.status;
    delivered = res.ok;
    responseBody = (await res.text().catch(() => '')).slice(0, 500);
    if (!res.ok) errorMsg = `HTTP ${res.status}`;
  } catch (err: any) {
    const msg = err?.message || 'Webhook delivery failed';
    errorMsg = msg;
    responseBody = msg.slice(0, 500);
  }

  const latencyMs = Math.max(0, Date.now() - started);

  try {
    const supabase = getAdminClient();
    await supabase.from('gate_webhook_deliveries').insert({
      api_key_id: params.apiKeyId,
      school_id: params.schoolId,
      event_type: params.eventType,
      webhook_url: params.webhookUrl,
      payload,
      response_status: status,
      response_body: responseBody,
      latency_ms: latencyMs,
      delivered,
      attempts: 1,
    });
  } catch {
    // Non-blocking audit log write
  }

  return { delivered, status, latency_ms: latencyMs, error: errorMsg };
}

/**
 * Dispatches a signed webhook event to all active API keys for `schoolId` that have a webhook_url configured.
 * Designed to be called non-blockingly (`void dispatchGateWebhook(...)`).
 */
export async function dispatchGateWebhook(
  schoolId: string,
  eventType: GateWebhookEventType,
  data: Record<string, unknown>
): Promise<void> {
  try {
    const supabase = getAdminClient();
    const { data: keys } = await supabase
      .from('gate_api_keys')
      .select('id, school_id, webhook_url, webhook_secret')
      .eq('school_id', schoolId)
      .eq('is_active', true)
      .not('webhook_url', 'is', null);

    if (!keys || keys.length === 0) return;

    await Promise.allSettled(
      keys
        .filter((k: any) => k.webhook_url && k.webhook_url.startsWith('http'))
        .map((k: any) =>
          deliverSingleWebhook({
            apiKeyId: k.id,
            schoolId: k.school_id,
            webhookUrl: k.webhook_url,
            webhookSecret: k.webhook_secret || 'whsec_unconfigured',
            eventType,
            data,
          })
        )
    );
  } catch {
    // Non-blocking
  }
}
