/* SPDX-License-Identifier: GPL-3.0-or-later */
import {
  BasicRateLimiter,
  ContentRating,
  DiscoverSectionType,
  type AdvancedSearchForm,
  type Chapter,
  type ChapterDetails,
  type DiscoverSection,
  type DiscoverSectionItem,
  type ExtensionImpl,
  type Form,
  type PagedResults,
  type SearchQuery,
  type SearchResultItem,
  type SortingOption,
  type SourceManga,
  type Tag,
} from "@paperback/types";

import { ContentTemplateAdvancedSearchForm, SettingsForm } from "./forms";
import type {
  TaiyoChapterDetailResponse,
  TaiyoChapterItem,
  TaiyoFeaturedItem,
  TaiyoLatestMediaItem,
  TaiyoMediaDetailResponse,
  TaiyoSearchHit,
  TaiyoSearchMetadata,
  TaiyoSearchResponse,
  TaiyoTitleItem,
} from "./models";
import { MainInterceptor } from "./network";
import type TaiyoConfig from "./pbconfig";

declare const App: any;

const BASE_URL = "https://taiyo.moe";
const API_BASE = "https://api.taiyo.moe";
const IMG_CDN = "https://cdn.taiyo.moe/medias";
const CONTENT_RATINGS = ["NORMAL", "SUGGESTIVE", "NSFW"];

function sanitizeTagId(raw: string): string {
  return (
    raw
      .toLowerCase()
      .trim()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/['’]/g, "")
      .replace(/[^a-zA-Z0-9._\-@()[\]%?#+=/&:]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "") || "tag"
  );
}

function pickBestTitle(titles: TaiyoTitleItem[] | undefined): string {
  if (!titles || titles.length === 0) return "Obra";
  const pt = titles.find((t) => t.language.includes("pt"));
  if (pt?.title) return pt.title;
  const en = titles.find((t) => t.language.includes("en"));
  if (en?.title) return en.title;
  const main = titles.find((t) => t.isMainTitle);
  if (main?.title) return main.title;
  const sorted = [...titles].sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
  return sorted[0]?.title ?? "Obra";
}

function buildCoverUrl(mediaId: string, coverId?: string, coverUrl?: string): string {
  if (coverUrl && coverUrl.startsWith("http")) return coverUrl;
  if (coverId) return `${IMG_CDN}/${mediaId}/covers/${coverId}.jpg`;
  return "";
}

function mapContentRating(rating?: string): ContentRating {
  if (rating === "NSFW" || rating === "NSFL") return ContentRating.ADULT;
  if (rating === "SUGGESTIVE") return ContentRating.MATURE;
  return ContentRating.EVERYONE;
}

function mapStatus(status?: string): string {
  switch (status?.toUpperCase()) {
    case "FINISHED":
    case "COMPLETED":
      return "completed";
    case "HIATUS":
      return "hiatus";
    case "CANCELLED":
      return "cancelled";
    default:
      return "ongoing";
  }
}

function formatTagTitle(raw: string): string {
  return raw
    .toLowerCase()
    .split("_")
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : ""))
    .join(" ");
}

export class TaiyoExtension implements ExtensionImpl<typeof TaiyoConfig> {
  constructor(public cheerioInstance?: any) {
    this.getHomePageSections = this.getHomePageSections.bind(this);
    this.getViewMoreItems = this.getViewMoreItems.bind(this);
  }

  mainRateLimiter = new BasicRateLimiter("main", {
    numberOfRequests: 10,
    bufferInterval: 5,
    ignoreImages: true,
  });

  mainInterceptor = new MainInterceptor("main");

  async initialise(): Promise<void> {
    this.mainRateLimiter.registerInterceptor();
    this.mainInterceptor.registerInterceptor();
  }

  async getSettingsForm(): Promise<Form> {
    return new SettingsForm();
  }

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return [
      {
        id: "featured",
        title: "Destaques",
        type: DiscoverSectionType.prominentCarousel,
      },
      {
        id: "updates",
        title: "Lançamentos Recentes",
        type: DiscoverSectionType.chapterUpdates,
      },
      {
        id: "em_alta",
        title: "Em Alta",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "recent",
        title: "Obras Recentes",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "manhwa",
        title: "Manhwas",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "manga",
        title: "Mangás",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "manhua",
        title: "Manhuas",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "action",
        title: "Ação",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "fantasy",
        title: "Fantasia",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "romance",
        title: "Romance",
        type: DiscoverSectionType.simpleCarousel,
      },
    ];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: number | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const page = metadata ?? 1;

    if (section.id === "featured") {
      if (page > 1) {
        return { items: [], metadata: undefined };
      }

      const url = `${API_BASE}/medias/featured?contentRating=${CONTENT_RATINGS.join(",")}`;
      const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
      const parsed: { data?: TaiyoFeaturedItem[] } = JSON.parse(
        Application.arrayBufferToUTF8String(buffer),
      );
      const list = parsed.data ?? [];

      const items: DiscoverSectionItem[] = list.map((hit) => {
        const title = hit.title?.trim() || "Obra";
        const cover = buildCoverUrl(hit.id, hit.mainCoverId || hit.coverId, hit.coverUrl);
        const imageUrl =
          cover ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(title)}&background=random`;

        return {
          mangaId: hit.id,
          title,
          imageUrl,
          type: "prominentCarouselItem",
          contentRating: mapContentRating(hit.contentRating),
        };
      });

      return { items, metadata: undefined };
    }

    if (section.id === "updates") {
      const perPage = 20;
      const url = `${API_BASE}/chapters/latest/medias?contentRating=${CONTENT_RATINGS.join(",")}&page=${page}&perPage=${perPage}`;
      const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
      const parsed: {
        data?: TaiyoLatestMediaItem[];
        meta?: { page?: number; perPage?: number; total?: number };
      } = JSON.parse(Application.arrayBufferToUTF8String(buffer));
      const list = parsed.data ?? [];

      const items: DiscoverSectionItem[] = [];
      for (const m of list) {
        const firstCh = m.chapters?.find((c) => !c.isExternal) ?? m.chapters?.[0];
        if (!firstCh) continue;
        const mangaTitle = m.title?.trim() || "Obra";
        const cover = buildCoverUrl(m.id, undefined, m.coverUrl);
        const imageUrl =
          cover ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(mangaTitle)}&background=random`;

        let subtitle = `Capítulo ${firstCh.number}`;
        if (firstCh.title && firstCh.title.trim()) {
          subtitle += ` — ${firstCh.title.trim()}`;
        }
        const publishDate = firstCh.createdAt ? new Date(firstCh.createdAt) : new Date();

        items.push({
          mangaId: m.id,
          chapterId: firstCh.id,
          title: mangaTitle,
          imageUrl,
          subtitle,
          publishDate: !isNaN(publishDate.getTime()) ? publishDate : new Date(),
          type: "chapterUpdatesCarouselItem",
          contentRating: mapContentRating(m.contentRating),
        });
      }

      const hasNext =
        parsed.meta?.total != null ? page * perPage < parsed.meta.total : list.length >= perPage;

      return {
        items,
        metadata: hasNext ? page + 1 : undefined,
      };
    }

    const perPage = 21;
    let sortRule: Array<{ field: string; order: string }> = [{ field: "updatedAt", order: "desc" }];
    const filter: Record<string, unknown> = {
      contentRating: { in: CONTENT_RATINGS },
      chapterCount: { gte: 1 },
    };

    switch (section.id) {
      case "em_alta":
        sortRule = [{ field: "libraryCount", order: "desc" }];
        break;
      case "recent":
        sortRule = [{ field: "createdAt", order: "desc" }];
        break;
      case "manhwa":
        filter["type"] = { in: ["MANHWA"] };
        break;
      case "manga":
        filter["type"] = { in: ["MANGA"] };
        break;
      case "manhua":
        filter["type"] = { in: ["MANHUA"] };
        break;
      case "action":
        filter["tags"] = { hasAll: ["ACTION"] };
        break;
      case "fantasy":
        filter["tags"] = { hasAll: ["FANTASY"] };
        break;
      case "romance":
        filter["tags"] = { hasAll: ["ROMANCE"] };
        break;
    }

    const requestBody = {
      q: "",
      sort: sortRule,
      filter,
      page,
      perPage,
    };

    const [_, buffer] = await Application.scheduleRequest({
      url: `${API_BASE}/medias/search`,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    });

    const res: TaiyoSearchResponse = JSON.parse(Application.arrayBufferToUTF8String(buffer));
    const hits: TaiyoSearchHit[] = res.data ?? [];

    const items: DiscoverSectionItem[] = hits.map((hit) => {
      const title = hit.mainTitle?.title || hit.titles?.[0] || "Obra";
      const cover = buildCoverUrl(hit.id, hit.mainCoverId, hit.coverUrl);
      const imageUrl =
        cover || `https://ui-avatars.com/api/?name=${encodeURIComponent(title)}&background=random`;

      return {
        mangaId: hit.id,
        title,
        imageUrl,
        subtitle: hit.type ?? undefined,
        type: "simpleCarouselItem",
        contentRating: mapContentRating(hit.contentRating),
      };
    });

    const hasNext =
      res.meta?.total != null ? page * perPage < res.meta.total : hits.length >= perPage;

    return {
      items,
      metadata: hasNext ? page + 1 : undefined,
    };
  }

  async getAdvancedSearchForm(): Promise<AdvancedSearchForm> {
    return new ContentTemplateAdvancedSearchForm({
      title: "",
      metadata: { type: "all", status: "all", genre: "all" },
    });
  }

  async getSearchResults(
    query: SearchQuery<TaiyoSearchMetadata>,
    metadata?: number,
    _sortingOption?: SortingOption,
  ): Promise<PagedResults<SearchResultItem>> {
    const page = metadata ?? 1;
    const perPage = 21;
    const searchTerm = query.title?.trim() ?? "";

    const filter: Record<string, unknown> = {
      contentRating: { in: CONTENT_RATINGS },
    };
    if (query.metadata?.type && query.metadata.type !== "all") {
      filter["type"] = { in: [query.metadata.type] };
    }
    if (query.metadata?.status && query.metadata.status !== "all") {
      filter["status"] = { in: [query.metadata.status] };
    }
    if (query.metadata?.genre && query.metadata.genre !== "all") {
      filter["tags"] = { hasAll: [query.metadata.genre] };
    }

    const requestBody = {
      q: searchTerm,
      sort: searchTerm ? [] : [{ field: "libraryCount", order: "desc" }],
      filter,
      page,
      perPage,
    };

    const [_, buffer] = await Application.scheduleRequest({
      url: `${API_BASE}/medias/search`,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    });

    const res: TaiyoSearchResponse = JSON.parse(Application.arrayBufferToUTF8String(buffer));
    const hits: TaiyoSearchHit[] = res.data ?? [];

    const items: SearchResultItem[] = hits.map((hit) => {
      const mangaTitle = hit.mainTitle?.title || hit.titles?.[0] || "Obra";
      const cover = buildCoverUrl(hit.id, hit.mainCoverId, hit.coverUrl);
      return {
        mangaId: hit.id,
        title: mangaTitle,
        imageUrl:
          cover ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(mangaTitle)}&background=random`,
        contentRating: mapContentRating(hit.contentRating),
      };
    });

    const hasNext =
      res.meta?.total != null ? page * perPage < res.meta.total : hits.length >= perPage;

    return {
      items,
      metadata: hasNext ? page + 1 : undefined,
    };
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const url = `${API_BASE}/medias/${encodeURIComponent(mangaId)}`;
    const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
    const parsed: TaiyoMediaDetailResponse = JSON.parse(
      Application.arrayBufferToUTF8String(buffer),
    );
    const media = parsed.data;

    if (!media) {
      throw new Error(`Obra não encontrada no Taiyō: ${mangaId}`);
    }

    const title = pickBestTitle(media.titles);
    const secondaryTitles = (media.titles ?? [])
      .map((t) => t.title)
      .filter((t) => t && t !== title);

    let synopsis = "";
    if (typeof media.synopsis === "string") {
      synopsis = media.synopsis;
    } else if (media.synopsis && typeof media.synopsis === "object") {
      synopsis =
        media.synopsis["pt_br"] ||
        media.synopsis["pt-br"] ||
        media.synopsis["en"] ||
        Object.values(media.synopsis)[0] ||
        "";
    }

    const mainCover = media.covers?.find((c) => c.isMainCover) ?? media.covers?.[0];
    const image = buildCoverUrl(mangaId, mainCover?.id, mainCover?.url);
    const thumbnailUrl =
      image || `https://ui-avatars.com/api/?name=${encodeURIComponent(title)}&background=random`;

    const author =
      media.staffs?.find((s) => s.role === "AUTHOR")?.name ||
      media.staffs?.[0]?.name ||
      "Desconhecido";
    const artist = media.staffs?.find((s) => s.role === "ARTIST")?.name || author;

    const genres: Tag[] = [];
    const seenGenres = new Set<string>();
    for (const tag of media.tags ?? []) {
      const key = tag.key;
      if (key && !seenGenres.has(key)) {
        seenGenres.add(key);
        genres.push({
          id: sanitizeTagId(key),
          title: formatTagTitle(key),
        });
      }
    }

    return {
      mangaId,
      mangaInfo: {
        primaryTitle: title,
        secondaryTitles,
        thumbnailUrl,
        synopsis: synopsis.trim(),
        contentRating: mapContentRating(media.contentRating),
        status: mapStatus(media.status),
        author,
        artist,
        tagGroups: [{ id: "genres", title: "Gêneros", tags: genres }],
        artworkUrls: image ? [image] : [thumbnailUrl],
        shareUrl: `${BASE_URL}/media/${mangaId}`,
      },
    };
  }

  async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
    const chapters: Chapter[] = [];
    let page = 1;
    const perPage = 100;

    while (page <= 15) {
      const url = `${API_BASE}/medias/${encodeURIComponent(sourceManga.mangaId)}/chapters?contentRating=${CONTENT_RATINGS.join(",")}&page=${page}&perPage=${perPage}`;
      const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
      const parsed: { data?: TaiyoChapterItem[] } = JSON.parse(
        Application.arrayBufferToUTF8String(buffer),
      );
      const chList = parsed.data ?? [];

      for (const c of chList) {
        if (c.isExternal) continue;
        const title = c.title ? `Capítulo ${c.number} - ${c.title}` : `Capítulo ${c.number}`;
        const publishDate = c.createdAt ? new Date(c.createdAt) : undefined;

        chapters.push({
          chapterId: c.id,
          sourceManga,
          langCode: "PT-BR",
          chapNum: c.number,
          title,
          volume: c.volume ?? 0,
          publishDate: publishDate && !isNaN(publishDate.getTime()) ? publishDate : undefined,
        });
      }

      if (chList.length < perPage) break;
      page++;
    }

    return chapters.sort((a, b) => b.chapNum - a.chapNum);
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const rawId = chapter.chapterId.replace(/^\/chapter\//, "").replace(/\/.*$/, "");
    const url = `${API_BASE}/chapters/${encodeURIComponent(rawId)}`;
    const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
    const parsed: TaiyoChapterDetailResponse = JSON.parse(
      Application.arrayBufferToUTF8String(buffer),
    );
    const pagesList = parsed.data?.pages ?? [];
    const pages: string[] = [];

    for (const p of pagesList) {
      if (p.url && p.url.startsWith("http")) {
        pages.push(p.url);
      } else if (p.id && parsed.data?.mediaId) {
        pages.push(`${IMG_CDN}/${parsed.data.mediaId}/chapters/${rawId}/${p.id}.jpg`);
      }
    }

    return {
      id: chapter.chapterId,
      mangaId: chapter.sourceManga.mangaId,
      pages,
    };
  }

  async getHomePageSections(sectionCallback: (section: any) => void): Promise<void> {
    const sections = await this.getDiscoverSections();
    const appGlobal = (typeof App !== "undefined" ? App : undefined) as any;
    for (const sec of sections) {
      const homeSection =
        appGlobal && appGlobal.createHomeSection
          ? appGlobal.createHomeSection({
              id: sec.id,
              title: sec.title,
              containsMoreItems: true,
              type: "singleRowNormal",
            })
          : {
              id: sec.id,
              title: sec.title,
              containsMoreItems: true,
              type: "singleRowNormal",
              items: [],
            };

      sectionCallback(homeSection);

      try {
        const paged = await this.getDiscoverSectionItems(sec, undefined);
        const mangaItems: any[] = [];
        for (const item of paged.items) {
          const rawItem = item as any;
          const m =
            appGlobal && appGlobal.createPartialSourceManga
              ? appGlobal.createPartialSourceManga({
                  mangaId: rawItem.mangaId || "",
                  image: rawItem.imageUrl || "",
                  title: rawItem.title || "",
                  subtitle: rawItem.subtitle,
                })
              : {
                  mangaId: rawItem.mangaId || "",
                  image: rawItem.imageUrl || "",
                  title: rawItem.title || "",
                  subtitle: rawItem.subtitle,
                };
          mangaItems.push(m);
        }
        homeSection.items = mangaItems;
        sectionCallback(homeSection);
      } catch (e) {
        console.error(`Erro ao carregar seção ${sec.title}:`, e);
      }
    }
  }

  async getViewMoreItems(homepageSectionId: string, metadata: any): Promise<any> {
    const sections = await this.getDiscoverSections();
    const sec = sections.find((s) => s.id === homepageSectionId) || {
      id: homepageSectionId,
      title: homepageSectionId,
    };
    const paged = await this.getDiscoverSectionItems(sec as any, metadata);
    const appGlobal = (typeof App !== "undefined" ? App : undefined) as any;
    const results: any[] = [];
    for (const item of paged.items) {
      const rawItem = item as any;
      const m =
        appGlobal && appGlobal.createPartialSourceManga
          ? appGlobal.createPartialSourceManga({
              mangaId: rawItem.mangaId || "",
              image: rawItem.imageUrl || "",
              title: rawItem.title || "",
              subtitle: rawItem.subtitle,
            })
          : {
              mangaId: rawItem.mangaId || "",
              image: rawItem.imageUrl || "",
              title: rawItem.title || "",
              subtitle: rawItem.subtitle,
            };
      results.push(m);
    }
    return appGlobal && appGlobal.createPagedResults
      ? appGlobal.createPagedResults({ results, metadata: paged.metadata })
      : { results, metadata: paged.metadata };
  }
}

export const Taiyo = new TaiyoExtension();
