import crypto from 'crypto';

export interface S3Config {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  cdnUrl: string;
}

export function getS3Config(): S3Config | null {
  const endpoint = (process.env.S3_ENDPOINT || '').trim().replace(/\/+$/, '');
  const bucket = (process.env.S3_BUCKET || '').trim();
  const accessKeyId = (process.env.S3_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.S3_SECRET_ACCESS_KEY || '').trim();
  const region = (process.env.S3_REGION || 'auto').trim();
  const cdnUrl = (process.env.NEXT_PUBLIC_STORAGE_CDN_URL || '').trim().replace(/\/+$/, '');

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  return { endpoint, bucket, accessKeyId, secretAccessKey, region, cdnUrl };
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmac(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeS3Key(key: string): string {
  return key
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function signS3Request(params: {
  config: S3Config;
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
  key: string;
  contentType?: string;
  payloadHash: string;
  extraHeaders?: Record<string, string>;
}): { url: string; headers: Record<string, string> } {
  const { config, method, key, contentType, payloadHash, extraHeaders = {} } = params;
  const encodedKey = encodeS3Key(key);
  const canonicalUri = `/${encodeURIComponent(config.bucket)}/${encodedKey}`;
  const fullUrl = `${config.endpoint}${canonicalUri}`;
  const parsedUrl = new URL(fullUrl);
  const host = parsedUrl.host;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const headersToSign: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) {
    headersToSign['content-type'] = contentType;
  }
  for (const [k, v] of Object.entries(extraHeaders)) {
    headersToSign[k.toLowerCase()] = v.trim();
  }

  const sortedKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersToSign[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, config.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders: Record<string, string> = {
    ...headersToSign,
    Authorization: authorization,
  };
  delete outHeaders.host;

  return { url: fullUrl, headers: outHeaders };
}

export async function s3PutObject(
  key: string,
  body: Buffer,
  contentType: string
): Promise<{ publicUrl: string }> {
  const config = getS3Config();
  if (!config) {
    throw new Error('S3 storage is not configured');
  }

  const payloadHash = sha256Hex(body);
  const { url, headers } = signS3Request({
    config,
    method: 'PUT',
    key,
    contentType,
    payloadHash,
  });

  const res = await fetch(url, {
    method: 'PUT',
    headers,
    body: new Uint8Array(body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`S3 PUT failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const cleanKey = key.replace(/^\/+/, '');
  const publicUrl = config.cdnUrl
    ? `${config.cdnUrl}/${cleanKey}`
    : `${config.endpoint}/${config.bucket}/${cleanKey}`;

  return { publicUrl };
}

export async function s3GetObject(
  key: string
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const config = getS3Config();
  if (!config) return null;

  const payloadHash = sha256Hex('');
  const { url, headers } = signS3Request({
    config,
    method: 'GET',
    key,
    payloadHash,
  });

  const res = await fetch(url, {
    method: 'GET',
    headers,
    cache: 'no-store',
  });

  if (!res.ok) return null;

  const arrayBuffer = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    contentType: res.headers.get('content-type') || 'application/octet-stream',
  };
}
