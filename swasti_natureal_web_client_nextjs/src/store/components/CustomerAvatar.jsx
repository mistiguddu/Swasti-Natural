'use client';

import { useState } from 'react';

const initials = (name = '') => name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';

/** Only https photos from Google's or Facebook's image hosts are shown (the API stores nothing else). */
const safePhoto = (url) => (typeof url === 'string' && /^https:\/\/([a-z0-9-]+\.)*(googleusercontent\.com|fbcdn\.net|fbsbx\.com)\//i.test(url) ? url : '');

/**
 * Customer profile photo with an initials fallback (no photo, or the image fails to load).
 * size: Tailwind size classes; ring: extra ring classes.
 */
export default function CustomerAvatar({ user, size = 'h-9 w-9', text = 'text-sm', className = '' }) {
  const [failed, setFailed] = useState(false);
  const src = safePhoto(user?.avatar);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
        className={`${size} shrink-0 rounded-full bg-emerald-50 object-cover ${className}`}
      />
    );
  }
  return (
    <span aria-hidden="true" className={`${size} ${text} grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-emerald-600 to-emerald-900 font-semibold text-white ${className}`}>
      {initials(user?.name)}
    </span>
  );
}
