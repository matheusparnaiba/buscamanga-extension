/* SPDX-License-Identifier: GPL-3.0-or-later */
import type { Tag } from "@paperback/types";

export const TYPE_OPTIONS: Tag[] = [
  { id: "all", title: "Todos os Tipos" },
  { id: "MANGA", title: "Mangá" },
  { id: "MANHWA", title: "Manhwa" },
  { id: "MANHUA", title: "Manhua" },
];

export const STATUS_OPTIONS: Tag[] = [
  { id: "all", title: "Todos os Status" },
  { id: "RELEASING", title: "Em Lançamento" },
  { id: "FINISHED", title: "Finalizado" },
  { id: "HIATUS", title: "Hiato" },
  { id: "CANCELLED", title: "Cancelado" },
];

export const GENRE_OPTIONS: Tag[] = [
  { id: "all", title: "Todos os Gêneros" },
  { id: "ACTION", title: "Ação" },
  { id: "ADVENTURE", title: "Aventura" },
  { id: "COMEDY", title: "Comédia" },
  { id: "DRAMA", title: "Drama" },
  { id: "ECCHI", title: "Ecchi" },
  { id: "FANTASY", title: "Fantasia" },
  { id: "HORROR", title: "Terror" },
  { id: "MAHOU_SHOUJO", title: "Mahou Shoujo" },
  { id: "MECHA", title: "Mecha" },
  { id: "MUSIC", title: "Música" },
  { id: "MYSTERY", title: "Mistério" },
  { id: "PSYCHOLOGICAL", title: "Psicológico" },
  { id: "ROMANCE", title: "Romance" },
  { id: "SCI_FI", title: "Ficção Científica" },
  { id: "SLICE_OF_LIFE", title: "Slice of Life" },
  { id: "SPORTS", title: "Esportes" },
  { id: "SUPERNATURAL", title: "Sobrenatural" },
  { id: "THRILLER", title: "Suspense" },
];

export type TaiyoSearchMetadata = {
  type?: string;
  status?: string;
  genre?: string;
};

export interface TaiyoTitleItem {
  title: string;
  language: string;
  priority?: number;
  isMainTitle?: boolean;
}

export interface TaiyoSearchHit {
  id: string;
  type?: string;
  status?: string;
  contentRating?: string;
  tagKeys?: string[];
  titles?: string[];
  mainTitle?: {
    title?: string;
    language?: string;
  };
  mainCoverId?: string;
  coverUrl?: string;
}

export interface TaiyoSearchResponse {
  success?: boolean;
  data?: TaiyoSearchHit[];
  meta?: {
    page?: number;
    perPage?: number;
    total?: number;
  };
}

export interface TaiyoFeaturedItem {
  id: string;
  title?: string;
  coverUrl?: string;
  mainCoverId?: string;
  coverId?: string;
  contentRating?: string;
}

export interface TaiyoLatestMediaChapter {
  id: string;
  title?: string | null;
  number: number;
  volume?: number | null;
  createdAt?: string;
  isExternal?: boolean;
}

export interface TaiyoLatestMediaItem {
  id: string;
  title?: string;
  coverUrl?: string;
  contentRating?: string;
  chapters?: TaiyoLatestMediaChapter[];
}

export interface TaiyoMediaDetailResponse {
  success?: boolean;
  data?: {
    id: string;
    type?: string;
    status?: string;
    contentRating?: string;
    synopsis?: Record<string, string> | string;
    titles?: TaiyoTitleItem[];
    tags?: Array<{ key: string; isSpoiler?: boolean }>;
    covers?: Array<{ id?: string; url?: string; isMainCover?: boolean }>;
    staffs?: Array<{ name?: string; role?: string }>;
  };
}

export interface TaiyoChapterItem {
  id: string;
  number: number;
  title?: string | null;
  volume?: number | null;
  language?: string;
  createdAt?: string;
  isExternal?: boolean;
}

export interface TaiyoChapterDetailResponse {
  success?: boolean;
  data?: {
    id: string;
    mediaId?: string;
    pages?: Array<{ id?: string; url?: string }>;
  };
}
