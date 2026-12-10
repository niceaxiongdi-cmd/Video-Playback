export type ServiceStatus = 'up' | 'down';

export interface HealthReport {
  status: 'ok' | 'unavailable';
  services: Record<'postgres' | 'redis' | 'minio', ServiceStatus>;
}

export interface Account {
  id: string;
  uid: number;
  email: string | null;
  phone: string | null;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  role: string;
  followingCount: number;
  followerCount: number;
  showFollowing: boolean;
  showFollowers: boolean;
}

export interface PublicUser {
  uid: number;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  followingCount: number;
  followerCount: number;
  followed: boolean;
}

export interface ConnectionPage extends PageResult<PublicUser> { hidden: boolean }

export type ChatUser = Pick<PublicUser, 'uid' | 'displayName' | 'avatarUrl'>;
export interface DirectMessage {
  id: string;
  sender: ChatUser;
  recipient: ChatUser;
  body: string;
  createdAt: string;
}
export interface Conversation { peer: ChatUser; latest: DirectMessage }
export type MessageEvent = { type: 'message'; message: DirectMessage; requestId?: string }
  | { type: 'error'; message: string; requestId?: string };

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
  preview?: boolean;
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
