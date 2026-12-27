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
} from "@paperback/types";
import * as cheerio from "cheerio";

import { ContentTemplateAdvancedSearchForm, SettingsForm } from "./forms";
import type { BRScansSearchMetadata } from "./models";
import { MainInterceptor } from "./network";
import type BRScansConfig from "./pbconfig";

declare const App: any;

const BASE_URL = "https://brscans.vercel.app";

function sanitizeImageUrl(raw: string): string {
  if (!raw) return "";
  let src = raw.trim();
  if (/^http:\/\//i.test(src)) src = src.replace(/^http:\/\//i, "https://");
  else if (src.startsWith("//")) src = "https:" + src;
  else if (src.startsWith("/")) src = BASE_URL + src;
  try {
    src = decodeURI(src);
  } catch {}
  return encodeURI(src).replace(/%2520/g, "%20").replace(/ /g, "%20");
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

function fallbackAvatar(title: string): string {
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(title || "Manga")}&background=random`;
}

export class BRScansExtension implements ExtensionImpl<typeof BRScansConfig> {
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
        id: "updates",
        title: "Últimas Atualizações",
        type: DiscoverSectionType.chapterUpdates,
      },
      {
        id: "popular",
        title: "Mais Populares",
        type: DiscoverSectionType.prominentCarousel,
      },
    ];
  }

  private parseCatalog($: cheerio.CheerioAPI): SearchResultItem[] {
    const items: SearchResultItem[] = [];
    const seenIds = new Set<string>();

    $("a[href^='/manga/']").each((_, el) => {
      const $a = $(el);
      const href = $a.attr("href") || "";
      const match = href.match(/^\/manga\/(\d+)$/);
      if (!match?.[1]) return;

      const mangaId = match[1];
      if (seenIds.has(mangaId)) return;

      const $card = $a.closest("div.group, article, li");
      const $scope = $card.length > 0 ? $card : $a.parent();

      const imgEl = $scope.find("img").first();
      const img = sanitizeImageUrl(imgEl.attr("src") || "");
      const title =
        $scope.find("h3, h2").first().text().replace(/\s+/g, " ").trim() ||
        imgEl.attr("alt")?.trim() ||
        $a.text().replace(/\s+/g, " ").trim();

      if (!title || normalizeText(title) === "ler agora") return;
      seenIds.add(mangaId);

      items.push({
        mangaId,
        title,
        imageUrl: img || fallbackAvatar(title),
        contentRating: ContentRating.EVERYONE,
      });
    });

    return items;
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: number | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const page = metadata ?? 1;
    if (page > 1) return { items: [], metadata: undefined };

    try {
      if (section.id === "popular") {
        const [_, buffer] = await Application.scheduleRequest({
          url: `${BASE_URL}/mangas`,
          method: "GET",
        });
        const html = Application.arrayBufferToUTF8String(buffer);
        const $ = cheerio.load(html);
        const cards = this.parseCatalog($);

        const items: DiscoverSectionItem[] = cards.map((card) => ({
          mangaId: card.mangaId,
          title: card.title,
          imageUrl: card.imageUrl,
          type: "prominentCarouselItem",
          contentRating: ContentRating.EVERYONE,
        }));

        return { items, metadata: undefined };
      }

      if (section.id === "updates") {
        const [_, buffer] = await Application.scheduleRequest({
          url: `${BASE_URL}/`,
          method: "GET",
        });
        const html = Application.arrayBufferToUTF8String(buffer);
        const $ = cheerio.load(html);
        const items: DiscoverSectionItem[] = [];
        const seenIds = new Set<string>();

        $("a[href^='/manga/']").each((_, el) => {
          const $a = $(el);
          const href = $a.attr("href") || "";
          const match = href.match(/^\/manga\/(\d+)$/);
          if (!match?.[1]) return;

          const mangaId = match[1];
          if (seenIds.has(mangaId)) return;

          const $card = $a.closest("div.group, article, li");
          const $scope = $card.length > 0 ? $card : $a.parent().parent();

          const imgEl = $scope.find("img").first();
          const img = sanitizeImageUrl(imgEl.attr("src") || "");
          const title =
            $scope.find("h3, h2").first().text().replace(/\s+/g, " ").trim() ||
            imgEl.attr("alt")?.trim() ||
            $a.text().replace(/\s+/g, " ").trim();

          if (!title || normalizeText(title) === "ler agora") return;

          const chapLink = $(`a[href^='/manga/${mangaId}/chapter/']`).first();
          const chapHref = chapLink.attr("href") || "";
          const chapMatch = chapHref.match(/\/chapter\/(\d+)/);
          const chapterId = chapMatch?.[1];
          if (!chapterId) return;

          const subtitle = chapLink.text().replace(/\s+/g, " ").trim() || undefined;
          seenIds.add(mangaId);

          items.push({
            mangaId,
            chapterId,
            title,
            subtitle,
            imageUrl: img || fallbackAvatar(title),
            type: "chapterUpdatesCarouselItem",
            contentRating: ContentRating.EVERYONE,
          });
        });

        return { items, metadata: undefined };
      }

      return { items: [], metadata: undefined };
    } catch (e) {
      console.error(`Erro ao carregar seção ${section.id} na BRScans:`, e);
      return { items: [], metadata: undefined };
    }
  }

  async getAdvancedSearchForm(): Promise<AdvancedSearchForm> {
    const query: SearchQuery<BRScansSearchMetadata> = {
      title: "",
      metadata: { order: "latest", variant: "translated" },
    };
    return new ContentTemplateAdvancedSearchForm(query);
  }

  async getSearchResults(
    query: SearchQuery<BRScansSearchMetadata>,
    metadata?: number,
    _sortingOption?: SortingOption,
  ): Promise<PagedResults<SearchResultItem>> {
    const page = metadata ?? 1;
    if (page > 1) return { items: [], metadata: undefined };

    try {
      const [_, buffer] = await Application.scheduleRequest({
        url: `${BASE_URL}/mangas`,
        method: "GET",
      });
      const html = Application.arrayBufferToUTF8String(buffer);
      const $ = cheerio.load(html);
      let items = this.parseCatalog($);

      const term = query.title ? normalizeText(query.title) : "";
      if (term) {
        items = items.filter((item) => normalizeText(item.title).includes(term));
      }

      return { items, metadata: undefined };
    } catch (e) {
      console.error("Erro na busca da BRScans:", e);
      return { items: [], metadata: undefined };
    }
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const url = `${BASE_URL}/manga/${mangaId}`;
    const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
    const html = Application.arrayBufferToUTF8String(buffer);
    const $ = cheerio.load(html);

    const primaryTitle = $("h1").first().text().replace(/\s+/g, " ").trim() || mangaId;

    let thumbnailUrl = "";
    $("img").each((_, el) => {
      if (thumbnailUrl) return;
      const src = sanitizeImageUrl($(el).attr("src") || "");
      if (src && (src.includes("cloudfront.net") || !/\.svg(?:$|\?)/i.test(src))) {
        thumbnailUrl = src;
      }
    });

    let synopsis = "";
    $("p").each((_, el) => {
      const txt = $(el).text().replace(/\s+/g, " ").trim();
      if (
        txt.length > synopsis.length &&
        !txt.includes("Seu portal para ler") &&
        !txt.includes("Todos os direitos reservados")
      ) {
        synopsis = txt;
      }
    });

    return {
      mangaId,
      mangaInfo: {
        primaryTitle,
        secondaryTitles: [],
        thumbnailUrl: thumbnailUrl || fallbackAvatar(primaryTitle),
        synopsis,
        status: "ONGOING",
        contentRating: ContentRating.EVERYONE,
      },
    };
  }

  async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
    const url = `${BASE_URL}/manga/${sourceManga.mangaId}`;
    const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
    const html = Application.arrayBufferToUTF8String(buffer);
    const $ = cheerio.load(html);

    const chapters: Chapter[] = [];
    const seenIds = new Set<string>();

    $("a[href*='/chapter/']").each((_, el) => {
      const $a = $(el);
      const rawText = $a.text().replace(/\s+/g, " ").trim();
      if (/come[cç]ar\s+a\s+ler/i.test(rawText)) return;

      const href = $a.attr("href") || "";
      const match = href.match(/\/chapter\/(\d+)/);
      if (!match?.[1]) return;

      const chapterId = match[1];
      if (seenIds.has(chapterId)) return;
      seenIds.add(chapterId);

      const titleText = $a.find("p").first().text().replace(/\s+/g, " ").trim() || rawText;
      const numMatch = titleText.match(/(?:chapter|cap[ií]tulo|cap\.?)\s*(\d+(?:[.,]\d+)?)/i);
      const chapNum = numMatch?.[1]
        ? parseFloat(numMatch[1].replace(",", "."))
        : chapters.length + 1;

      chapters.push({
        chapterId,
        sourceManga,
        langCode: "PT-BR",
        chapNum,
        title: titleText || `Capítulo ${chapNum}`,
        volume: 0,
      });
    });

    return chapters;
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const chapPath = chapter.chapterId.includes("/chapter/")
      ? chapter.chapterId.replace(/^\/+/, "")
      : `manga/${chapter.sourceManga.mangaId}/chapter/${chapter.chapterId}`;
    const url = `${BASE_URL}/${chapPath}`;

    const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
    const html = Application.arrayBufferToUTF8String(buffer);
    const $ = cheerio.load(html);

    const pages: string[] = [];
    const seen = new Set<string>();

    let $imgs = $("img.chapter-page");
    if ($imgs.length === 0) {
      $imgs = $("img[src*='cloudfront.net/media/chapters/']");
    }

    $imgs.each((_, el) => {
      const src = sanitizeImageUrl($(el).attr("src") || "");
      if (src && !seen.has(src)) {
        seen.add(src);
        pages.push(src);
      }
    });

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

export const BRScans = new BRScansExtension();
