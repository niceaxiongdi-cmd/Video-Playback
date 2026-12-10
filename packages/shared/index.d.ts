export type ServiceStatus = 'up' | 'down';

export interface HealthReport {
  status: 'ok' | 'unavailable';
  services: Record<'postgres' | 'redis' | 'minio', ServiceStatus>;
}

export type AccountStatus = 'ACTIVE' | 'BANNED' | 'CLOSED';

export interface Account {
  id: string;
  uid: string;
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
  uid: string;
  status: AccountStatus;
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
export interface VideoReviewNotice {
  id: string;
  videoId: string;
  title: string;
  approved: boolean;
  createdAt: string;
  readAt: string | null;
}
export type MessageEvent = { type: 'message'; message: DirectMessage; requestId?: string }
  | { type: 'error'; message: string; requestId?: string }
  | { type: 'direct-messages-read' }
  | { type: 'review-notices'; videoChanged: boolean };

export type AuthChannel = 'phone' | 'email';
export type CodePurpose = 'login' | 'register';

export type VideoState = 'DRAFT' | 'PROCESSING' | 'READY' | 'PUBLISHED' | 'FAILED' | 'REJECTED';
export type VideoCategory = '旅行' | '自然' | '城市' | '动画' | '生活' | '科技';
export type VideoSort = 'likes' | 'clicks' | 'published';
export type SortDirection = 'asc' | 'desc';

export interface VideoSearchFilters {
  category?: string;
  tag?: string;
  year?: string;
  sort?: VideoSort;
  direction?: SortDirection;
}

export interface VideoEngagement {
  liked: boolean;
  likeCount: number;
}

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
  creatorUid: string;
  seriesName: string | null;
  episodeNumber: number | null;
  status: VideoState;
  sourceName: string | null;
  updatedAt: string;
  publishedAt: string | null;
  clickCount: number;
  likeCount: number;
  mediaUrl: string | null;
  posterUrl: string | null;
}

export interface VideoEpisode {
  id: string;
  title: string;
  episodeNumber: number;
}

export interface VideoRecommendationCandidates {
  related: VideoRecord[];
  relatedCount: number;
  popular: VideoRecord[];
}
