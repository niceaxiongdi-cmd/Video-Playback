'use client';

import type { HealthReport } from '@platform/shared';
import { Database, Layers, RefreshCw, Server } from 'lucide-react';
import { useEffect, useState } from 'react';

const services = [
  { id: 'postgres', name: 'PostgreSQL', purpose: '关系数据库', icon: Database },
  { id: 'redis', name: 'Redis', purpose: '缓存与队列基础', icon: Layers },
  { id: 'minio', name: 'MinIO', purpose: '视频对象存储', icon: Server },
] as const;

export function AdminStatus() {
  const [report, setReport] = useState<HealthReport>();
  const [state, setState] = useState<'loading' | 'ready' | 'offline'>('loading');
  const [refreshes, setRefreshes] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5_000);
    let mounted = true;

    async function load() {
      setState('loading');
      try {
        const response = await fetch('/api/health', { cache: 'no-store', signal: controller.signal });
        const result = await response.json() as HealthReport;
        if (!result.services || ![200, 503].includes(response.status)) throw new Error('Health endpoint unavailable');
        if (mounted) { setReport(result); setState('ready'); }
      } catch {
        if (mounted) { setReport(undefined); setState('offline'); }
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load();
    return () => { mounted = false; window.clearTimeout(timeout); controller.abort(); };
  }, [refreshes]);

  return (
    <>
      <div className="section-heading">
        <h2>依赖服务</h2>
        <button className="button button-subtle" type="button" disabled={state === 'loading'} onClick={() => setRefreshes((value) => value + 1)}>
          <RefreshCw size={17} /> 刷新
        </button>
      </div>
      <div className="service-grid" aria-live="polite">
        {services.map(({ id, name, purpose, icon: Icon }) => (
          <article key={id} className="panel service-card">
            <Icon size={24} /><h3>{name}</h3><p>{purpose}</p>
            <span className="service-badge" data-state={state === 'ready' ? report?.services[id] : 'unknown'}>
              {state === 'loading' ? '检查中' : state === 'offline' ? 'API 无响应' : report?.services[id] === 'up' ? '连接正常' : '连接异常'}
            </span>
          </article>
        ))}
      </div>
    </>
  );
}
