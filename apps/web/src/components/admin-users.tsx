'use client';

import type { PageResult, PublicUser } from '@platform/shared';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { accountStatusText } from '@/lib/account-status';
import { api } from '@/lib/api';
import { AccountAvatar } from './account-avatar';
import { ConfirmAction } from './confirm-action';
import styles from './admin-users.module.css';

export function AdminUsers({ viewerUid }: { viewerUid: string }) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<{ query: string; value: PageResult<PublicUser> }>();
  const [target, setTarget] = useState<PublicUser>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function search(value: string, page = 1) {
    if (!value || busy) return;
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams({ q: value, page: String(page), limit: '20' });
      setResult({ query: value, value: await api<PageResult<PublicUser>>(`/users/search?${params}`) });
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void search(query.trim()); }

  async function moderate() {
    if (!target || busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await api<PublicUser>(`/admin/users/${target.uid}/status`, { method: 'PATCH', body: { banned: target.status === 'ACTIVE' } });
      setResult((current) => current && { ...current, value: { ...current.value,
        items: current.value.items.map((item) => item.uid === updated.uid ? updated : item) } });
    } catch (cause) { setError((cause as Error).message); }
    finally { setTarget(undefined); setBusy(false); }
  }

  const page = result?.value.page ?? 1;
  const more = result && page * result.value.pageSize < result.value.total;
  return <section aria-label="账号管理">
    <form className="inline-search" role="search" onSubmit={submit}>
      <input type="search" aria-label="账号昵称或 UID" placeholder="输入账号昵称或 UID" value={query} maxLength={80}
        onChange={(event) => setQuery(event.target.value)} required />
      <button type="submit" className="button button-primary" disabled={busy}>查询</button>
    </form>
    {error && <p className="form-status" role="alert">{error}</p>}
    {result && (result.value.items.length ? <div className="panel table-panel">
      <table className={styles.table}>
        <colgroup><col className={styles.avatarColumn} /><col span={4} /></colgroup>
        <thead><tr>
          <th scope="col"><span className="sr-only">头像</span></th>
          <th scope="col">昵称</th>
          <th scope="col">UID</th>
          <th scope="col">账号状态</th>
          <th scope="col" className={styles.action}>操作</th>
        </tr></thead>
        <tbody>{result.value.items.map((user) => {
          const banned = user.status === 'BANNED';
          const status = accountStatusText[user.status] || '正常';
          return <tr key={user.uid}>
            <td colSpan={4} className={styles.profileCell}>
              <Link className={styles.profileLink} href={`/users/${user.uid}`}
                aria-label={`查看 ${user.displayName} 的详情，UID ${user.uid}，账号状态 ${status}`}>
                <span><AccountAvatar className={styles.avatar} src={user.avatarUrl} name={user.displayName} /></span>
                <span>{user.displayName}</span>
                <span>{user.uid}</span>
                <span>{status}</span>
              </Link>
            </td>
            <td className={styles.action}>{user.uid !== viewerUid && user.status !== 'CLOSED' &&
              <button type="button" className={`button button-subtle${banned ? '' : ` ${styles.banButton}`}`}
                onClick={() => setTarget(user)} disabled={busy}>{banned ? '解除封禁' : '封禁'}</button>}
            </td>
          </tr>;
        })}</tbody>
      </table>
    </div> : <p className="empty-state">没有找到匹配的账号。</p>)}
    {result && (page > 1 || more) && <div className="form-actions">
      <button type="button" className="button button-subtle" disabled={busy || page === 1} onClick={() => void search(result.query, page - 1)}>上一页</button>
      <button type="button" className="button button-subtle" disabled={busy || !more} onClick={() => void search(result.query, page + 1)}>下一页</button>
    </div>}
    <ConfirmAction open={!!target} onClose={() => setTarget(undefined)} onConfirm={() => void moderate()} busy={busy}
      title={target?.status === 'ACTIVE' ? '封禁账号' : '解除封禁'} label="确认"
      description={target?.status === 'ACTIVE' ? `封禁 ${target.displayName} 会立即使其退出登录。` : `解除封禁后，${target?.displayName ?? ''} 可以重新登录。`} />
  </section>;
}
