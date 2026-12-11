import Link from 'next/link';
import { ChevronRight, Clapperboard, Flame, Grid2X2, Play, Star, Tv } from 'lucide-react';
import { categories, featured, heroArtwork, openFilmVideos, type Video, videos } from '@/lib/catalog';
import { CatalogSection } from './catalog-section';
import { VideoGrid } from './video-card';

const shortcuts = [
  { icon: Tv, label: '番剧', section: 'series' },
  { icon: Clapperboard, label: '动画', section: 'animation' },
  { icon: Flame, label: '热门', section: 'popular' },
  { icon: Star, label: '排行榜', section: 'ranking' },
  { icon: Grid2X2, label: '分类', section: 'categories' },
];

const sectionTitles: Record<string, string> = { series: '番剧', animation: '动画', popular: '热门视频', ranking: '观看排行榜', categories: '全部视频', 'open-films': '开放影库' };

export function Discovery({ published, section, category }: { published: Video[]; section: string; category?: string }) {
  const catalog = [...published, ...videos].filter((video) => video.id !== featured.id);
  const filtered = catalog.filter((video) => {
    if (category) return video.category === category;
    if (section === 'series') return !!video.episode;
    if (section === 'animation') return video.category === '动画';
    if (section === 'ranking') return (video.clickCount ?? video.views) !== undefined;
    if (section === 'open-films') return Boolean(video.openSource);
    return true;
  });
  if (section === 'popular' || section === 'ranking') filtered.sort((a, b) => (b.clickCount ?? b.views ?? 0) - (a.clickCount ?? a.views ?? 0));
  const heading = category ?? sectionTitles[section] ?? '热门推荐';

  return <>
    <section className="hero" aria-labelledby="featured-title">
      <img className="hero-image" src={heroArtwork} alt="" fetchPriority="high" />
      <div className="hero-content">
        <h1 id="featured-title">{featured.title}</h1>
        <p>落樱与蓝天交织的春日动画</p>
        <Link className="button button-primary" href={`/watch/${featured.id}`}><Play size={16} fill="currentColor" /> 立即观看</Link>
      </div>
    </section>
    <nav className="shortcut-bar panel" aria-label="发现视频">
      {shortcuts.map(({ icon: Icon, label, section: id }) => <Link href={`/?section=${id}`} scroll={false} aria-current={section === id ? 'page' : undefined} key={id}><Icon size={24} strokeWidth={1.8} aria-hidden="true" /><span>{label}</span></Link>)}
    </nav>
    <CatalogSection>
      <div className="section-heading">
        <h2 id="video-section-title">{!section && <Flame className="section-flame" size={22} fill="currentColor" />}{heading}</h2>
        {!section && <Link className="text-link" href="/?section=categories" scroll={false}>查看更多 <ChevronRight size={16} /></Link>}
      </div>
      {section === 'categories' && <nav className="category-strip" aria-label="筛选分类">
        {categories.map((item) => <Link className="tag" aria-current={(category ?? '全部') === item ? 'page' : undefined} key={item} scroll={false} href={item === '全部' ? '/?section=categories' : `/?section=categories&category=${encodeURIComponent(item)}`}>{item}</Link>)}
      </nav>}
      {filtered.length ? <VideoGrid videos={section ? filtered : filtered.slice(0, 6)} /> : <p className="empty-state">此分类暂无视频。</p>}
    </CatalogSection>
    {!section && <section className="video-section panel" aria-labelledby="open-films-title">
      <div className="section-heading">
        <h2 id="open-films-title"><Clapperboard size={22} aria-hidden="true" />开放影库</h2>
        <Link className="text-link" href="/?section=open-films#catalog">查看全部 {openFilmVideos.length} 部 <ChevronRight size={16} /></Link>
      </div>
      <VideoGrid videos={openFilmVideos.slice(0, 3)} />
    </section>}
  </>;
}
