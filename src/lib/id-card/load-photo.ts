import type { SupabaseClient } from '@supabase/supabase-js';
import { extractStoragePath as universalExtractStoragePath } from '@/lib/photo';
import { getS3Config, s3GetObject } from '@/lib/storage/s3';

export function extractStoragePath(input: string): string | null {
  return universalExtractStoragePath(input);
}

/** Load photo as data URL using service role (works when bucket is private or for external images). */
export async function loadPhotoDataUrl(
  supabase: SupabaseClient,
  photoUrl: string | null | undefined
): Promise<string | null> {
  if (!photoUrl || typeof photoUrl !== 'string') return null;
  const trimmed = photoUrl.trim();
  if (!trimmed) return null;

  // 1. If already a base64 data URL, return as-is
  if (trimmed.startsWith('data:')) {
    return trimmed;
  }

  // 2. Extract storage path
  const storagePath = universalExtractStoragePath(trimmed);

  if (storagePath) {
    const cleanPath = storagePath.replace(/^photos\//i, '').split('?')[0].replace(/^[/\\]+/, '');
    const bucketsToTry = ['photos', 'avatars', 'uploads'];
    const candidates = new Set<string>();
    candidates.add(cleanPath);

    // If cleanPath doesn't already have folder prefix, add standard folder candidates
    const folders = ['signatures', 'logos', 'avatars', 'uploads', 'staff', 'students', 'school-logos', 'schools'];
    for (const folder of folders) {
      if (!cleanPath.toLowerCase().startsWith(folder + '/')) {
        candidates.add(`${folder}/${cleanPath}`);
      }
    }

    // Add extension fallbacks (.png <-> .jpg <-> .webp) in case of mismatch
    const baseCandidates = [...candidates];
    for (const c of baseCandidates) {
      if (c.endsWith('.jpg') || c.endsWith('.jpeg')) {
        candidates.add(c.replace(/\.jpe?g$/i, '.png'));
        candidates.add(c.replace(/\.jpe?g$/i, '.webp'));
      } else if (c.endsWith('.png')) {
        candidates.add(c.replace(/\.png$/i, '.jpg'));
        candidates.add(c.replace(/\.png$/i, '.webp'));
      }
    }

    // 2a. Try PipeOps / S3 Object Store first when configured
    const s3Cfg = getS3Config();
    if (s3Cfg) {
      for (const candidate of candidates) {
        try {
          const obj = await s3GetObject(candidate);
          if (obj && obj.buffer.length > 0) {
            const lower = candidate.toLowerCase();
            const mime =
              obj.contentType && obj.contentType.startsWith('image/')
                ? obj.contentType
                : lower.endsWith('.png')
                  ? 'image/png'
                  : lower.endsWith('.webp')
                    ? 'image/webp'
                    : 'image/jpeg';
            return `data:${mime};base64,${obj.buffer.toString('base64')}`;
          }
        } catch {
          // try next candidate
        }
      }
    }

    // 2b. Try public CDN URL fallback if configured
    const cdnBase = (process.env.NEXT_PUBLIC_STORAGE_CDN_URL || '').trim().replace(/\/+$/, '');
    if (cdnBase) {
      for (const candidate of candidates) {
        try {
          const res = await fetch(`${cdnBase}/${candidate.replace(/^\/+/, '')}`, {
            signal: AbortSignal.timeout(4000),
          });
          if (res.ok) {
            const buffer = Buffer.from(await res.arrayBuffer());
            if (buffer.length > 0) {
              const lower = candidate.toLowerCase();
              const ct = res.headers.get('content-type') || '';
              const mime = ct.startsWith('image/')
                ? ct
                : lower.endsWith('.png')
                  ? 'image/png'
                  : lower.endsWith('.webp')
                    ? 'image/webp'
                    : 'image/jpeg';
              return `data:${mime};base64,${buffer.toString('base64')}`;
            }
          }
        } catch {
          // try next candidate
        }
      }
    }

    for (const bucket of bucketsToTry) {
      for (const candidate of candidates) {
        try {
          const { data, error } = await supabase.storage.from(bucket).download(candidate);
          if (!error && data) {
            const buffer = Buffer.from(await data.arrayBuffer());
            const base64 = buffer.toString('base64');
            const lower = candidate.toLowerCase();
            const mime = lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
            return `data:${mime};base64,${base64}`;
          }
        } catch {
          // try next candidate
        }
      }
    }
  }

  // 3. If local static asset path (e.g. /images/landing/school_badge_1.png)
  if (trimmed.startsWith('/')) {
    try {
      const fs = await import('fs');
      const path = await import('path');
      const fullPath = path.join(process.cwd(), 'public', trimmed);
      if (fs.existsSync(fullPath)) {
        const buffer = fs.readFileSync(fullPath);
        const base64 = buffer.toString('base64');
        const lower = trimmed.toLowerCase();
        const mime = lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
        return `data:${mime};base64,${base64}`;
      }
    } catch {
      // ignore
    }
  }

  // 4. If external HTTP/HTTPS URL
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const res = await fetch(trimmed);
      if (res.ok) {
        const blob = await res.blob();
        const buffer = Buffer.from(await blob.arrayBuffer());
        const base64 = buffer.toString('base64');
        const contentType = res.headers.get('content-type') || 'image/jpeg';
        return `data:${contentType};base64,${base64}`;
      }
    } catch (err: any) {
      console.error('[id-card] external image fetch failed:', err?.message, trimmed);
    }
  }

  return null;
}

