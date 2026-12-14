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
  voiceSeconds?: number;
  id: string;
  sender: ChatUser;
  recipient: ChatUser;
  body: string;
  cinemaPath?: string;
  createdAt: string;
}
export type CinemaFriend = ChatUser & { retryAfterMs: number };
export interface CinemaInvitationResult { sent: boolean; retryAfterMs: number }
export interface Conversation { peer: ChatUser; latest: DirectMessage; unread?: number }
export interface FavoriteFolder { id: string; name: string; videoIds: string[] }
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
  favoriteCount: number;
  shareCount: number;
  favorited: boolean;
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
  author: { id: string; displayName: string; isAssistant?: boolean };
  assistantStatus?: 'pending' | 'answered' | 'failed' | null;
  assistantForId?: string | null;
  hasConversation?: boolean;
  replyToId?: string | null;
  replyToName?: string | null;
  createdAt: string;
  replyCount: number;
  likeCount: number;
  dislikeCount: number;
  reaction: VideoCommentReaction | null;
}

export type VideoCommentReaction = 'like' | 'dislike';

export interface VideoCommentReactionResult {
  likeCount: number;
  dislikeCount: number;
  reaction: VideoCommentReaction | null;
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
  hasCustomPoster?: boolean;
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

export interface VideoRenditions {
  items: { height: number; src: string }[];
  processing: boolean;
}

export interface CinemaPlayback {
  position: number;
  playing: boolean;
  rate: number;
}

export interface CinemaRoom {
  id: string;
  videoId: string;
  ownerId: string;
  playback: CinemaPlayback & { updatedAt: number };
}

export interface CinemaChat {
  id: string;
  kind: 'chat' | 'join' | 'leave';
  userId: string;
  name: string;
  text: string;
}

export interface CinemaParticipant {
  connectionId: string;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  voice: boolean;
  microphone: boolean;
}

export type CinemaSignal =
  | { description: { type: 'offer' | 'answer'; sdp: string } }
  | { candidate: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null; usernameFragment?: string | null } };

export type CinemaEvent =
  | { type: 'ready'; room: CinemaRoom; history: CinemaChat[]; serverTime: number; connectionId: string; iceServers: { urls: string | string[]; username?: string; credential?: string }[] }
  | { type: 'playback'; playback: CinemaRoom['playback']; serverTime: number }
  | { type: 'chat'; message: CinemaChat }
  | { type: 'members'; participants: CinemaParticipant[] }
  | { type: 'voice-signal'; from: string; signal: CinemaSignal }
  | { type: 'error'; message: string };
