export type ServiceStatus = 'up' | 'down';

export interface HealthReport {
  status: 'ok' | 'unavailable';
  services: Record<'postgres' | 'redis' | 'minio', ServiceStatus>;
}

export interface Account {
  id: string;
  email: string | null;
  phone: string | null;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  role: string;
}

export type AuthChannel = 'phone' | 'email';
export type CodePurpose = 'login' | 'register';

export type VideoState = 'DRAFT' | 'PROCESSING' | 'READY' | 'PUBLISHED' | 'FAILED' | 'REJECTED';
export type VideoCategory = '旅行' | '自然' | '城市' | '动画' | '生活' | '科技';

export interface CatalogTerm {
  name: string;
  slug: string;
}

export interface PageResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface VideoComment {
  id: string;
  parentId: string | null;
  body: string;
  author: { id: string; displayName: string };
  createdAt: string;
  replyCount: number;
}

export interface VideoCommentPage extends PageResult<VideoComment> {
  commentCount: number;
}

export interface VideoRecord {
  id: string;
  title: string;
  description: string;
  category: VideoCategory | null;
  categorySlug: string | null;
  tags: string[];
  creator: string;
  status: VideoState;
  sourceName: string | null;
  updatedAt: string;
  publishedAt: string | null;
  mediaUrl: string | null;
}
