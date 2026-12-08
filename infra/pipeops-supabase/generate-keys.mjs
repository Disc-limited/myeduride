#!/usr/bin/env node
/**
 * Generates self-hosted Supabase ANON_KEY and SERVICE_ROLE_KEY JWTs
 * signed with your PipeOps `Black Darkness` JWT_SECRET (zero dependencies).
 *
 * Usage:
 *   node infra/pipeops-supabase/generate-keys.mjs "<YOUR_PIPEOPS_JWT_SECRET>"
 */
import crypto from 'crypto';

const secret = process.argv[2] || process.env.JWT_SECRET;
if (!secret || secret.length < 32) {
  console.error('Usage: node infra/pipeops-supabase/generate-keys.mjs "<JWT_SECRET (min 32 chars)>"');
  process.exit(1);
}

function base64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function signJwt(payload, jwtSecret) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const h = base64url(JSON.stringify(header));
  const p = base64url(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', jwtSecret)
    .update(`${h}.${p}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${h}.${p}.${sig}`;
}

const iat = Math.floor(Date.now() / 1000);
const exp = iat + 60 * 60 * 24 * 365 * 10; // 10 years

const anonKey = signJwt({ role: 'anon', iss: 'supabase', iat, exp }, secret);
const serviceRoleKey = signJwt({ role: 'service_role', iss: 'supabase', iat, exp }, secret);
const realtimeSecretBase = crypto.randomBytes(48).toString('base64');

console.log('\n=== Copy these into PipeOps `Myedurideapp` Environment Variables ===\n');
console.log(`NEXT_PUBLIC_SUPABASE_ANON_KEY=${anonKey}`);
console.log(`SUPABASE_SERVICE_ROLE_KEY=${serviceRoleKey}`);
console.log('\n=== Copy this into PipeOps Supabase API Stack (Realtime) ===\n');
console.log(`REALTIME_SECRET_KEY_BASE=${realtimeSecretBase}\n`);

