import { UserRound } from 'lucide-react';
import styles from './account-avatar.module.css';

const characters = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });

export function AccountAvatar({ src, name, className, label }: {
  src?: string | null;
  name?: string;
  className?: string;
  label?: string;
}) {
  const initial = characters.segment(name?.trim() ?? '')[Symbol.iterator]().next().value?.segment.toUpperCase();

  return <span className={className ? `${styles.avatar} ${className}` : styles.avatar}
    role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
    {src ? <img src={src} alt="" /> : initial || <UserRound size={19} aria-hidden="true" />}
  </span>;
}
