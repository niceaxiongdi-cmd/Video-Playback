import Link from 'next/link';

export default function NotFound() {
  return <section className="inner-page"><div className="empty-state"><h1>页面未找到</h1><Link className="button button-primary" href="/">返回首页</Link></div></section>;
}
