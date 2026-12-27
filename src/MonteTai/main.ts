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
import * as cheerio from "cheerio";

import { ContentTemplateAdvancedSearchForm, SettingsForm } from "./forms";
import type { ContentTemplateSearchMetadata } from "./models";
import { MainInterceptor } from "./network";
import type ContentTemplateConfig from "./pbconfig";

declare const App: any;

const BASE_URL = "https://montetaiscanlator.xyz";

function sanitizeImageUrl(raw: string): string {
  if (!raw) return "";
  let src = raw.trim().replace(/-\d+x\d+(\.[a-zA-Z0-9]+)$/, "$1");
  if (/^http:\/\//i.test(src)) src = src.replace(/^http:\/\//i, "https://");
  else if (src.startsWith("//")) src = "https:" + src;
  else if (src.startsWith("/")) src = BASE_URL + src;
  try {
    src = decodeURI(src);
  } catch {}
  return encodeURI(src).replace(/%2520/g, "%20").replace(/ /g, "%20");
}

function getImageSrc($img: cheerio.Cheerio<any>): string {
  let src =
    $img.attr("data-lzl-src") ||
    $img.attr("data-src") ||
    $img.attr("data-lazy-src") ||
    $img.attr("data-original") ||
    "";

  if (!src) {
    const srcset = $img.attr("data-lzl-srcset") || $img.attr("srcset");
    if (srcset) {
      src = srcset.split(",")[0]?.trim()?.split(" ")[0]?.trim() || "";
    }
  }

  if (!src || src.startsWith("data:")) {
    const rawSrc = $img.attr("src") || $img.attr("data-cfsrc") || "";
    if (rawSrc && !rawSrc.startsWith("data:")) {
      src = rawSrc;
    }
  }

  if (!src || src.startsWith("data:")) {
    const noscript = $img.parent().find("noscript").text();
    const match = noscript.match(/src=["']([^"']+)["']/i);
    if (match?.[1]) src = match[1];
  }

  return sanitizeImageUrl(src);
}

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

function extractMangaId(href: string): string {
  const match = href.match(/\/obra\/([^/?#]+)/i);
  return match?.[1] ? match[1].trim() : "";
}

function extractChapterId(href: string): string {
  return href
    .replace(/^https?:\/\/montetaiscanlator\.xyz/i, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
}

function parsePortugueseDate(dateStr: string | null | undefined): Date | undefined {
  if (!dateStr) return undefined;
  const str = dateStr
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  const now = new Date();

  if (
    str.includes("agora") ||
    str.includes("just now") ||
    str.includes("segundo") ||
    str.includes("second") ||
    str === "hoje" ||
    str === "today"
  ) {
    return now;
  }

  if (str.includes("ontem") || str.includes("yesterday")) {
    return new Date(now.getTime() - 86400 * 1000);
  }

  const minMatch = str.match(/(?:ha\s*)?(\d+)\s*(?:minutos?|mins?|minutes?)(?:\s*(?:atras|ago))?/);
  if (minMatch?.[1]) {
    return new Date(now.getTime() - parseInt(minMatch[1], 10) * 60 * 1000);
  }

  const hourMatch = str.match(/(?:ha\s*)?(\d+)\s*(?:horas?|hours?|\bh\b)(?:\s*(?:atras|ago))?/);
  if (hourMatch?.[1]) {
    return new Date(now.getTime() - parseInt(hourMatch[1], 10) * 3600 * 1000);
  }

  const dayMatch = str.match(/(?:ha\s*)?(\d+)\s*(?:dias?|days?)(?:\s*(?:atras|ago))?/);
  if (dayMatch?.[1]) {
    return new Date(now.getTime() - parseInt(dayMatch[1], 10) * 86400 * 1000);
  }

  const slashMatch = str.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (slashMatch?.[1] && slashMatch[2] && slashMatch[3]) {
    return new Date(
      parseInt(slashMatch[3], 10),
      parseInt(slashMatch[2], 10) - 1,
      parseInt(slashMatch[1], 10),
    );
  }

  const ymdMatch = str.match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (ymdMatch?.[1] && ymdMatch[2] && ymdMatch[3]) {
    return new Date(
      parseInt(ymdMatch[1], 10),
      parseInt(ymdMatch[2], 10) - 1,
      parseInt(ymdMatch[3], 10),
    );
  }

  const parsed = new Date(dateStr);
  return isNaN(parsed.getTime()) ? undefined : parsed;
}

function fallbackAvatar(title: string): string {
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(title || "Manga")}&background=random`;
}

export class MonteTaiExtension implements ExtensionImpl<typeof ContentTemplateConfig> {
  constructor(public cheerioInstance?: any) {
    this.getHomePageSections = this.getHomePageSections.bind(this);
    this.getViewMoreItems = this.getViewMoreItems.bind(this);
  }

  mainRateLimiter = new BasicRateLimiter("main", {
    numberOfRequests: 2,
    bufferInterval: 2,
    ignoreImages: true,
  });

  mainInterceptor = new MainInterceptor("main");

  private async fetchHtml(url: string): Promise<string> {
    const safeUrl = url.replace(/^http:\/\//i, "https://");
    for (let attempt = 0; attempt < 5; attempt++) {
      const [res, buffer] = await Application.scheduleRequest({ url: safeUrl, method: "GET" });
      const html = Application.arrayBufferToUTF8String(buffer);
      if ((res.status === 429 || html.includes("Error 1015")) && attempt < 4) {
        await Application.sleep(4);
        continue;
      }
      return html;
    }
    const [_, buffer] = await Application.scheduleRequest({ url: safeUrl, method: "GET" });
    return Application.arrayBufferToUTF8String(buffer);
  }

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
        title: "Últimas Atualizações",
        type: DiscoverSectionType.chapterUpdates,
      },
      {
        id: "popular",
        title: "Obras Populares",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "new_manga",
        title: "Catálogo",
        type: DiscoverSectionType.simpleCarousel,
      },
    ];
  }

  private parseCatalogCards($: cheerio.CheerioAPI): SearchResultItem[] {
    const items: SearchResultItem[] = [];
    const seenIds = new Set<string>();

    $("a[href*='/obra/']").each((_, el) => {
      const $a = $(el);
      const href = $a.attr("href") || "";
      if (/\/obra\/[^/]+\/capitulo-/i.test(href)) return;

      const mangaId = extractMangaId(href);
      if (!mangaId || seenIds.has(mangaId)) return;

      const img = getImageSrc($a.find(".mtv-card-art img, img").first());
      const title =
        $a.find("h3, h2").first().text().replace(/\s+/g, " ").trim() ||
        $a.text().replace(/\s+/g, " ").trim();
      const subtitle = $a.find("p").first().text().replace(/\s+/g, " ").trim() || undefined;

      if (!title || title.toLowerCase() === "ler agora") return;
      seenIds.add(mangaId);

      items.push({
        mangaId,
        title,
        subtitle,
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

    try {
      if (section.id === "featured") {
        if (page > 1) return { items: [], metadata: undefined };
        const html = await this.fetchHtml(`${BASE_URL}/`);
        const $ = cheerio.load(html);
        const items: DiscoverSectionItem[] = [];
        const seenIds = new Set<string>();

        $(".mt-featured-slide").each((_, el) => {
          const $slide = $(el);
          const titleLink = $slide.find(".mt-featured-slide__title a").first();
          const href =
            titleLink.attr("href") ||
            $slide.find("a.mt-featured-slide__poster").first().attr("href") ||
            "";
          const mangaId = extractMangaId(href);
          const title = titleLink.text().replace(/\s+/g, " ").trim();
          const img = getImageSrc($slide.find(".mt-featured-slide__poster img, img").first());
          const subtitle =
            $slide.find(".mt-featured-pill--status").first().text().trim() || undefined;

          if (mangaId && title && !seenIds.has(mangaId)) {
            seenIds.add(mangaId);
            items.push({
              mangaId,
              title,
              subtitle,
              imageUrl: img || fallbackAvatar(title),
              type: "prominentCarouselItem",
              contentRating: ContentRating.EVERYONE,
            });
          }
        });

        return { items, metadata: undefined };
      }

      if (section.id === "popular") {
        if (page > 1) return { items: [], metadata: undefined };
        const html = await this.fetchHtml(`${BASE_URL}/`);
        const $ = cheerio.load(html);
        const items: DiscoverSectionItem[] = [];
        const seenIds = new Set<string>();

        $(".mtv-popular a[href*='/obra/']").each((_, el) => {
          const $a = $(el);
          const href = $a.attr("href") || "";
          const mangaId = extractMangaId(href);
          if (!mangaId || seenIds.has(mangaId)) return;

          const ariaLabel = $a.attr("aria-label") || "";
          const ariaMatch = ariaLabel.match(/lugar:\s*(.+?)(?:,\s*[\d.]+\s*visualiza|$)/i);
          const title =
            $a
              .find("h3, .mtv-popular-title, span.title")
              .first()
              .text()
              .replace(/\s+/g, " ")
              .trim() ||
            ariaMatch?.[1]?.trim() ||
            mangaId;
          const img = getImageSrc($a.find(".mtv-popular-cover img, img").first());

          seenIds.add(mangaId);
          items.push({
            mangaId,
            title,
            imageUrl: img || fallbackAvatar(title),
            type: "simpleCarouselItem",
            contentRating: ContentRating.EVERYONE,
          });
        });

        return { items, metadata: undefined };
      }

      if (section.id === "updates" && page === 1) {
        const html = await this.fetchHtml(`${BASE_URL}/`);
        const $ = cheerio.load(html);
        const items: DiscoverSectionItem[] = [];
        const seenIds = new Set<string>();

        $(".mtv-recent-updates article").each((_, el) => {
          const $art = $(el);
          const coverLink = $art.find("a.mtv-update-cover, a[href*='/obra/']").first();
          const href = coverLink.attr("href") || "";
          const mangaId = extractMangaId(href);
          const title = $art
            .find(".mtv-update-info h3 a, h3 a, h3")
            .first()
            .text()
            .replace(/\s+/g, " ")
            .trim();
          const img = getImageSrc($art.find(".mtv-update-cover img, img").first());
          const chapLink = $art.find("a[href*='/capitulo-']").first();
          const chapHref = chapLink.attr("href") || "";
          const chapterId = chapHref ? extractChapterId(chapHref) : "";
          const subtitle = chapLink.text().replace(/\s+/g, " ").trim() || undefined;

          if (mangaId && title && !seenIds.has(mangaId)) {
            seenIds.add(mangaId);
            if (chapterId) {
              items.push({
                mangaId,
                chapterId,
                title,
                subtitle,
                imageUrl: img || fallbackAvatar(title),
                type: "chapterUpdatesCarouselItem",
                contentRating: ContentRating.EVERYONE,
              });
            }
          }
        });

        if (items.length > 0) {
          return { items, metadata: 2 };
        }
      }

      // Catalog / paginated updates fallback using /obras/?mt_page=N
      const url = page > 1 ? `${BASE_URL}/obras/?mt_page=${page}` : `${BASE_URL}/obras/`;
      const html = await this.fetchHtml(url);
      const $ = cheerio.load(html);
      const cards = this.parseCatalogCards($);
      const hasNext = $(`a[href*="mt_page=${page + 1}"]`).length > 0;

      const items: DiscoverSectionItem[] = cards.map((card) => ({
        mangaId: card.mangaId,
        title: card.title,
        subtitle: card.subtitle,
        imageUrl: card.imageUrl,
        type: "simpleCarouselItem",
        contentRating: ContentRating.EVERYONE,
      }));

      return { items, metadata: hasNext ? page + 1 : undefined };
    } catch (e) {
      console.error("Erro ao carregar seção " + section.id + " no MonteTai:", e);
      return { items: [], metadata: undefined };
    }
  }

  async getAdvancedSearchForm(): Promise<AdvancedSearchForm> {
    const query: SearchQuery<ContentTemplateSearchMetadata> = {
      title: "",
      metadata: { orderBy: "views", genre: "all", status: "all" },
    };
    return new ContentTemplateAdvancedSearchForm(query);
  }

  async getSearchResults(
    query: SearchQuery<ContentTemplateSearchMetadata>,
    metadata?: number,
    _sortingOption?: SortingOption,
  ): Promise<PagedResults<SearchResultItem>> {
    const page = metadata ?? 1;
    const term = query.title?.trim() || "";
    const params: string[] = [];
    if (term) params.push(`s=${encodeURIComponent(term)}`);
    if (page > 1) params.push(`mt_page=${page}`);
    const url = params.length > 0 ? `${BASE_URL}/obras/?${params.join("&")}` : `${BASE_URL}/obras/`;

    const html = await this.fetchHtml(url);
    const $ = cheerio.load(html);
    const items = this.parseCatalogCards($);
    const hasNext = $(`a[href*="mt_page=${page + 1}"]`).length > 0;

    return {
      items,
      metadata: hasNext ? page + 1 : undefined,
    };
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const cleanId = mangaId.replace(/^\/+|\/+$/g, "").replace(/^obra\//i, "");
    const url = `${BASE_URL}/obra/${cleanId}/`;
    const html = await this.fetchHtml(url);
    const $ = cheerio.load(html);

    const title = $("h1#mtv-work-title, h1").first().text().replace(/\s+/g, " ").trim() || cleanId;
    const img = getImageSrc($("img.mtv-work-cover, .mtv-work-cover-frame img").first());
    const synopsis = $(".mtv-work-synopsis")
      .first()
      .text()
      .replace(/^Sinopse\s*/i, "")
      .replace(/\s+/g, " ")
      .trim();

    const rawStatus = $(".mtv-status").first().text().toLowerCase();
    const status =
      rawStatus.includes("conclu") ||
      rawStatus.includes("completo") ||
      rawStatus.includes("finaliz")
        ? "COMPLETED"
        : "ONGOING";

    const tags: Tag[] = [];
    const seenTags = new Set<string>();
    $(".mtv-work-genres a, .mtv-genres a, a[href*='genero'], a[href*='genre']").each((_, el) => {
      const label = $(el).text().trim();
      const id = sanitizeTagId(label);
      if (label && !seenTags.has(id)) {
        seenTags.add(id);
        tags.push({ id, title: label });
      }
    });

    return {
      mangaId: cleanId,
      mangaInfo: {
        primaryTitle: title,
        secondaryTitles: [],
        thumbnailUrl: img || fallbackAvatar(title),
        synopsis,
        status,
        tagGroups: tags.length > 0 ? [{ id: "genres", title: "Gêneros", tags }] : [],
        contentRating: ContentRating.EVERYONE,
      },
    };
  }

  async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
    const cleanId = sourceManga.mangaId.replace(/^\/+|\/+$/g, "").replace(/^obra\//i, "");
    const chapters: Chapter[] = [];
    const seenIds = new Set<string>();
    const maxPages = 15;

    for (let page = 1; page <= maxPages; page++) {
      const url =
        page === 1
          ? `${BASE_URL}/obra/${cleanId}/`
          : `${BASE_URL}/obra/${cleanId}/?mt_chapter_page=${page}`;
      const html = await this.fetchHtml(url);
      const $ = cheerio.load(html);
      let addedOnPage = 0;

      $("a.mtv-chapter[href*='/obra/']").each((_, el) => {
        const $a = $(el);
        const href = $a.attr("href") || "";
        const chapterId = extractChapterId(href);
        if (!chapterId || seenIds.has(chapterId)) return;

        const rawText = $a.text().replace(/\s+/g, " ").trim();
        const dateMatch = rawText.match(/(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/);
        const publishDate = dateMatch?.[1] ? parsePortugueseDate(dateMatch[1]) : undefined;

        const cleanTitle = rawText
          .replace(/\bNovo\b/gi, "")
          .replace(/\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/g, "")
          .replace(/\s+/g, " ")
          .trim();

        const numMatch =
          cleanTitle.match(/(?:cap[ií]tulo|cap\.?|ch\.?)\s*(\d+(?:[.,]\d+)?)/i) ||
          chapterId.match(/capitulo-(\d+(?:[.-]\d+)?)/i);
        const chapNum = numMatch?.[1]
          ? parseFloat(numMatch[1].replace(",", ".").replace("-", "."))
          : chapters.length + 1;

        seenIds.add(chapterId);
        addedOnPage++;
        chapters.push({
          chapterId,
          sourceManga,
          title: cleanTitle || `Capítulo ${chapNum}`,
          chapNum,
          publishDate,
          langCode: "PT-BR",
        });
      });

      const hasNext = $(`a[href*="mt_chapter_page=${page + 1}"]`).length > 0;
      if (!hasNext || addedOnPage === 0) break;
    }

    return chapters;
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const url = chapter.chapterId.startsWith("http")
      ? chapter.chapterId.replace(/^http:\/\//i, "https://")
      : `${BASE_URL}/${chapter.chapterId.replace(/^\/+|\/+$/g, "")}/`;

    const html = await this.fetchHtml(url);
    const $ = cheerio.load(html);
    const pages: string[] = [];
    const seen = new Set<string>();

    let $imgs = $(".mtv-page img");
    if ($imgs.length === 0) {
      $imgs = $("img[src*='cdn.montetaiscanlator.xyz/manga/']");
    }

    $imgs.each((_, el) => {
      const src = getImageSrc($(el));
      if (src && src.startsWith("http") && !seen.has(src)) {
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

export const MonteTai = new MonteTaiExtension();
