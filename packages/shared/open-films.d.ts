import type { VideoCategory } from './index';

export interface OpenFilm {
  id: string;
  file: string;
  title: string;
  category: VideoCategory;
  creator: string;
  credit: string;
  releasedAt: string;
  seconds: number;
  tags: string[];
  description: string;
  source: string;
  cover: string;
  clip: string;
  qualities: { height: number; src: string }[];
  license: { id: string; label: string; url: string | null };
}

export const openFilms: readonly OpenFilm[];
