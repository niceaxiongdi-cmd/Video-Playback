const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const pad = (n: number) => String(n).padStart(2, '0');

export function commentTime(date: Date, now = Date.now()) {
  const age = Math.max(0, now - date.getTime());
  const full = date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
    ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  if (age > 3 * day) return { full, label: full, next: null };
  const unit = age < hour ? minute : age < day ? hour : day;
  const count = Math.floor(age / unit);
  const label = !count ? '刚刚' : count + (unit === minute ? '分钟前' : unit === hour ? '小时前' : '天前');
  return { full, label, next: Math.min((count + 1) * unit, 3 * day + 1) - age };
}
