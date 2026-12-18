import { NextRequest } from 'next/server';
import {
  authenticateGateApiKey,
  gateApiJson,
  gateApiError,
  logGateApiRequest,
} from '@/lib/gate/api-key-auth';
import { deliverSingleWebhook } from '@/lib/gate/webhook-dispatcher';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/gate/webhooks/test
 * Scope: gate:webhooks:manage
 * Sends a signed test webhook event to this API key's configured webhook_url.
 */
export async function POST(request: NextRequest) {
  const auth = await authenticateGateApiKey(request, 'gate:webhooks:manage');
  if (!auth.ok) return auth.response;

  if (!auth.key.webhook_url) {
    logGateApiRequest(auth, request, 400, 'webhook_not_configured');
    return gateApiError(
      auth.requestId,
      'webhook_not_configured',
      'No webhook_url is configured on this API key. Ask a MyEduRide Super Admin to add one.',
      400
    );
  }

  const delivery = await deliverSingleWebhook({
    apiKeyId: auth.key.id,
    schoolId: auth.schoolId,
    webhookUrl: auth.key.webhook_url,
    webhookSecret: auth.key.webhook_secret || 'whsec_unconfigured',
    eventType: 'gate.webhook.test',
    data: {
      message: 'MyEduRide Gate API webhook connectivity test',
      api_key_prefix: auth.key.key_prefix,
    },
  });

  logGateApiRequest(auth, request, delivery.delivered ? 200 : 502, delivery.delivered ? null : 'webhook_failed');
  return gateApiJson(auth, delivery, delivery.delivered ? 200 : 502);
}
