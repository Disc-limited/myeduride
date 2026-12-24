'use client';

import { useState } from 'react';
import { photoSrc } from '@/lib/photo';

interface StudentPhotoAvatarProps {
  src?: string | null;
  name?: string | null;
  className?: string;
}

export function StudentPhotoAvatar({
  src,
  name,
  className = 'w-12 h-12 rounded-2xl border-2 border-emerald-500/30',
}: StudentPhotoAvatarProps) {
  const [failed, setFailed] = useState(false);
  const resolved = photoSrc(src);
  const initials = String(name || 'ST')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'ST';

  if (resolved && !failed) {
    return (
      <img
        src={resolved}
        alt={name || 'Student'}
        onError={() => setFailed(true)}
        className={`${className} object-cover shrink-0 bg-slate-100`}
      />
    );
  }

  return (
    <div
      aria-label={name || 'Student'}
      className={`${className} shrink-0 bg-emerald-100 text-emerald-800 font-black flex items-center justify-center text-xs select-none`}
    >
      {initials}
    </div>
  );
}

