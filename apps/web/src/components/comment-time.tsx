'use client';

import { useEffect, useState } from 'react';
import { commentTime } from '@/lib/comment-time';

export function CommentTime({ value }: { value: string | number }) {
  const [now, setNow] = useState(Date.now);
  const date = new Date(value);
  const { label, full, next } = commentTime(date, now);
  useEffect(() => {
    if (next === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, now + next - Date.now()));
    return () => clearTimeout(timer);
  }, [next, now]);
  return <time dateTime={date.toISOString()} title={full}>{label}</time>;
}
