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
import type AstratoonsConfig from "./pbconfig";

declare const App: any;

const BASE_URL = "https://astratoons.com";
const LOGO_HASH = "3dfef2e5a131d8f1c14f599a3b8e51c830eeb60e";

function cleanCoverUrl(url: string | null | undefined): string {
  if (!url) return "";
  let full = url.trim();
  if (full.startsWith("//")) full = `https:${full}`;
  else if (full.startsWith("/")) full = `${BASE_URL}${full}`;
  else if (!full.startsWith("http://") && !full.startsWith("https://")) {
    full = `${BASE_URL}/${full.replace(/^\/+/, "")}`;
  }
  if (full.includes(LOGO_HASH)) return "";
  try {
    full = decodeURI(full);
  } catch {}
  return encodeURI(full).replace(/%2520/g, "%20").replace(/ /g, "%20");
}

function extractSlugFromHref(href: string | undefined): string {
  if (!href) return "";
  const clean = href
    .replace(/^https?:\/\/[^/]+/i, "")
    .replace(/[?#].*$/, "")
    .replace(/^\/+|\/+$/g, "");
  if (
    !clean ||
    clean === "manga/todos" ||
    clean === "ranking" ||
    clean === "search" ||
    clean === "loja" ||
    clean.startsWith("accounts/") ||
    clean.startsWith("api/") ||
    clean.includes("/capitulo/")
  ) {
    return "";
  }
  const parts = clean.split("/").filter(Boolean);
  return parts.length === 1 ? parts[0]! : "";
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

function parseBrDate(dateStr: string | undefined): Date | undefined {
  if (!dateStr) return undefined;
  const match = dateStr.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (!match?.[1] || !match[2] || !match[3]) return undefined;
  return new Date(parseInt(match[3], 10), parseInt(match[2], 10) - 1, parseInt(match[1], 10));
}

interface ParsedCard {
  mangaId: string;
  title: string;
  imageUrl: string;
  subtitle?: string;
  chapterId?: string;
}

function parseArticleCards(
  $: cheerio.CheerioAPI,
  containerSelector = "article",
): { items: ParsedCard[]; hasNextPage: boolean } {
  const items: ParsedCard[] = [];
  const seenIds = new Set<string>();

  $(containerSelector).each((_, el) => {
    const mainLink = $(el).find("a[title], a[href]").first();
    const href = mainLink.attr("href");
    const slug = extractSlugFromHref(href);
    if (!slug || seenIds.has(slug)) return;

    const rawTitle =
      mainLink.attr("title")?.trim() ||
      $(el).find("h3, h2, h4").first().text().replace(/\s+/g, " ").trim() ||
      $(el)
        .find("img")
        .first()
        .attr("alt")
        ?.replace(/^Capa de\s+/i, "")
        .replace(/\s+Capa$/i, "")
        .trim() ||
      slug;

    const imgEl = $(el).find("img").first();
    const rawImg = imgEl.attr("data-src") || imgEl.attr("src") || "";
    const imageUrl =
      cleanCoverUrl(rawImg) ||
      `https://ui-avatars.com/api/?name=${encodeURIComponent(rawTitle)}&background=random`;

    const chapLink = $(el).find("a[href*='/capitulo/']").first();
    const chapHref = chapLink.attr("href")?.trim();
    const chapText = chapLink
      .clone()
      .find(".etiqueta, span")
      .remove()
      .end()
      .text()
      .replace(/\s+/g, " ")
      .trim();
    const fallbackChapText = chapLink
      .text()
      .replace(/\b(?:NOVO!?|VIP)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    const subtitle = chapText || fallbackChapText || undefined;

    seenIds.add(slug);
    items.push({
      mangaId: slug,
      title: rawTitle,
      imageUrl,
      subtitle,
      chapterId: chapHref || slug,
    });
  });

  if (items.length === 0) {
    $("a:has(img[src*='miniaturas'])").each((_, a) => {
      const href = $(a).attr("href");
      const slug = extractSlugFromHref(href);
      if (!slug || seenIds.has(slug)) return;

      const rawTitle =
        $(a).attr("title")?.trim() ||
        $(a).find("h3, h2, h4").first().text().replace(/\s+/g, " ").trim() ||
        $(a)
          .find("img")
          .first()
          .attr("alt")
          ?.replace(/^Capa de\s+/i, "")
          .replace(/\s+Capa$/i, "")
          .trim() ||
        slug;

      const rawImg = $(a).find("img").first().attr("src") || "";
      const imageUrl =
        cleanCoverUrl(rawImg) ||
        `https://ui-avatars.com/api/?name=${encodeURIComponent(rawTitle)}&background=random`;

      seenIds.add(slug);
      items.push({ mangaId: slug, title: rawTitle, imageUrl });
    });
  }

  const hasNextPage =
    $("a[aria-label='Próxima'], a[rel='next']").length > 0 ||
    $("a[href*='page=']").filter((_, a) => $(a).text().trim() === "›").length > 0;

  return { items, hasNextPage };
}

export class AstratoonsExtension implements ExtensionImpl<typeof AstratoonsConfig> {
  constructor(public cheerioInstance?: any) {
    this.getHomePageSections = this.getHomePageSections.bind(this);
    this.getViewMoreItems = this.getViewMoreItems.bind(this);
  }

  mainRateLimiter = new BasicRateLimiter("main", {
    numberOfRequests: 15,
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

  async getAdvancedSearchForm(): Promise<AdvancedSearchForm> {
    return new ContentTemplateAdvancedSearchForm({
      title: "",
      metadata: { orderBy: "updated_at", status: "all", type: "all", genre: "all" },
    });
  }

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return [
      {
        id: "updates",
        title: "Últimos Lançamentos",
        type: DiscoverSectionType.chapterUpdates,
      },
      {
        id: "destaques",
        title: "Destaques",
        type: DiscoverSectionType.prominentCarousel,
      },
      {
        id: "ranking",
        title: "Mais Lidas",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "acao",
        title: "Ação",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "fantasia",
        title: "Fantasia",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "artes-marciais",
        title: "Artes Marciais",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "aventura",
        title: "Aventura",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "drama",
        title: "Drama",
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
    metadata?: number,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const page = metadata ?? 1;

    try {
      if (section.id === "destaques") {
        if (page > 1) return { items: [], metadata: undefined };
        const [_, buffer] = await Application.scheduleRequest({
          url: `${BASE_URL}/`,
          method: "GET",
        });
        const html = Application.arrayBufferToUTF8String(buffer);
        const $ = cheerio.load(html);
        const items: DiscoverSectionItem[] = [];
        const seenIds = new Set<string>();

        $("[data-destaques] a[data-slide]").each((_, el) => {
          const slug = extractSlugFromHref($(el).attr("href"));
          if (!slug || seenIds.has(slug)) return;

          const imgEl = $(el).find("img").first();
          const title = imgEl.attr("alt")?.trim() || $(el).attr("title")?.trim() || slug;
          const imageUrl =
            cleanCoverUrl(imgEl.attr("src")) ||
            `https://ui-avatars.com/api/?name=${encodeURIComponent(title)}&background=random`;

          seenIds.add(slug);
          items.push({
            mangaId: slug,
            title,
            imageUrl,
            type: "prominentCarouselItem",
            contentRating: ContentRating.EVERYONE,
          });
        });

        return { items, metadata: undefined };
      }

      if (section.id === "ranking") {
        if (page > 1) return { items: [], metadata: undefined };
        const [_, buffer] = await Application.scheduleRequest({
          url: `${BASE_URL}/ranking/`,
          method: "GET",
        });
        const html = Application.arrayBufferToUTF8String(buffer);
        const $ = cheerio.load(html);
        const { items: parsed } = parseArticleCards($, "main a:has(img[src*='miniaturas'])");

        const items: DiscoverSectionItem[] = parsed.map((it) => ({
          mangaId: it.mangaId,
          title: it.title,
          imageUrl: it.imageUrl,
          type: "simpleCarouselItem",
          contentRating: ContentRating.EVERYONE,
        }));

        return { items, metadata: undefined };
      }

      if (section.id === "updates") {
        const url = page === 1 ? `${BASE_URL}/` : `${BASE_URL}/manga/todos/?page=${page}`;
        const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
        const html = Application.arrayBufferToUTF8String(buffer);
        const $ = cheerio.load(html);
        const selector = page === 1 ? "#manga-grid-container article" : "article";
        const { items: parsed, hasNextPage } = parseArticleCards($, selector);

        const items: DiscoverSectionItem[] = parsed.map((it) => ({
          mangaId: it.mangaId,
          chapterId: it.chapterId || it.mangaId,
          title: it.title,
          subtitle: it.subtitle || "Atualizado",
          imageUrl: it.imageUrl,
          type: "chapterUpdatesCarouselItem",
          contentRating: ContentRating.EVERYONE,
        }));

        return {
          items,
          metadata:
            page === 1 ? (items.length > 0 ? 2 : undefined) : hasNextPage ? page + 1 : undefined,
        };
      }

      const url = `${BASE_URL}/manga/todos/?genero=${encodeURIComponent(section.id)}&page=${page}`;
      const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
      const html = Application.arrayBufferToUTF8String(buffer);
      const $ = cheerio.load(html);
      const { items: parsed, hasNextPage } = parseArticleCards($, "article");

      const items: DiscoverSectionItem[] = parsed.map((it) => ({
        mangaId: it.mangaId,
        title: it.title,
        subtitle: it.subtitle,
        imageUrl: it.imageUrl,
        type: "simpleCarouselItem",
        contentRating: ContentRating.EVERYONE,
      }));

      return {
        items,
        metadata: hasNextPage ? page + 1 : undefined,
      };
    } catch (e) {
      console.error(`Erro ao carregar seção Astratoons ${section.id}:`, e);
      return { items: [], metadata: undefined };
    }
  }

  async getSearchResults(
    query: SearchQuery<ContentTemplateSearchMetadata>,
    metadata?: number,
    _sortingOption?: SortingOption,
  ): Promise<PagedResults<SearchResultItem>> {
    const page = metadata ?? 1;
    const title = query.title?.trim() ?? "";
    const status =
      query.metadata?.status && query.metadata.status !== "all" ? query.metadata.status : "";
    const genre =
      query.metadata?.genre && query.metadata.genre !== "all" ? query.metadata.genre : "";

    try {
      if (title && !status && !genre) {
        if (page > 1) return { items: [], metadata: undefined };
        const url = `${BASE_URL}/search/?query=${encodeURIComponent(title)}`;
        const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
        const html = Application.arrayBufferToUTF8String(buffer);
        const $ = cheerio.load(html);
        const { items: parsed } = parseArticleCards($, "main a:has(img[src*='miniaturas'])");

        return {
          items: parsed.map((it) => ({
            mangaId: it.mangaId,
            title: it.title,
            imageUrl: it.imageUrl,
            contentRating: ContentRating.EVERYONE,
          })),
          metadata: undefined,
        };
      }

      const params = new URLSearchParams({ page: String(page) });
      if (title) params.set("q", title);
      if (status) params.set("status", status);
      if (genre) params.set("genero", genre);

      const url = `${BASE_URL}/manga/todos/?${params.toString()}`;
      const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
      const html = Application.arrayBufferToUTF8String(buffer);
      const $ = cheerio.load(html);
      const { items: parsed, hasNextPage } = parseArticleCards($, "article");

      return {
        items: parsed.map((it) => ({
          mangaId: it.mangaId,
          title: it.title,
          imageUrl: it.imageUrl,
          contentRating: ContentRating.EVERYONE,
        })),
        metadata: hasNextPage ? page + 1 : undefined,
      };
    } catch (e) {
      console.error("Erro na busca Astratoons:", e);
      return { items: [], metadata: undefined };
    }
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const slug = extractSlugFromHref(mangaId) || mangaId.replace(/^\/+|\/+$/g, "");
    const url = `${BASE_URL}/${slug}/`;

    const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
    const html = Application.arrayBufferToUTF8String(buffer);
    const $ = cheerio.load(html);

    const title =
      $("h1").first().text().replace(/\s+/g, " ").trim() ||
      $('meta[property="og:title"]').attr("content")?.trim() ||
      slug;

    const rawCover =
      $("main img[alt*='Capa']").first().attr("src") ||
      $("main img[src*='miniaturas']")
        .filter(
          (_, img) => !$(img).hasClass("blur-xl") && !($(img).attr("alt") || "").includes("Logo"),
        )
        .first()
        .attr("src") ||
      $('meta[property="og:image"]').attr("content");

    const thumbnailUrl =
      cleanCoverUrl(rawCover) ||
      `https://ui-avatars.com/api/?name=${encodeURIComponent(title)}&background=random`;

    const synopsis = (
      $("[data-sinopse-texto]").first().text() ||
      $("div.texto-rico").first().text() ||
      $('meta[name="description"]').attr("content") ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim();

    const badgesText = $("main span.etiqueta").text().toLowerCase();
    let status = "ongoing";
    if (badgesText.includes("completo") || badgesText.includes("finalizado")) {
      status = "completed";
    } else if (badgesText.includes("hiato")) {
      status = "hiatus";
    } else if (badgesText.includes("cancelado")) {
      status = "cancelled";
    }

    const tagList: Tag[] = [];
    const seenTags = new Set<string>();
    $("main a[href*='genero=']").each((_, el) => {
      const g = $(el).text().trim();
      const id = sanitizeTagId(g);
      if (g && !seenTags.has(id)) {
        seenTags.add(id);
        tagList.push({ id, title: g });
      }
    });

    return {
      mangaId: slug,
      mangaInfo: {
        primaryTitle: title,
        secondaryTitles: [],
        thumbnailUrl,
        synopsis,
        contentRating: ContentRating.EVERYONE,
        status,
        author: "Astratoons",
        artist: "Astratoons",
        tagGroups: tagList.length > 0 ? [{ id: "genres", title: "Gêneros", tags: tagList }] : [],
        artworkUrls: [thumbnailUrl],
        shareUrl: url,
      },
    };
  }

  async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
    const slug =
      extractSlugFromHref(sourceManga.mangaId) || sourceManga.mangaId.replace(/^\/+|\/+$/g, "");
    const baseUrl = `${BASE_URL}/${slug}/`;

    const [_, buffer] = await Application.scheduleRequest({ url: baseUrl, method: "GET" });
    const html = Application.arrayBufferToUTF8String(buffer);
    const $ = cheerio.load(html);

    const chapters: Chapter[] = [];
    const seenChapters = new Set<string>();

    const parsePageChapters = ($doc: cheerio.CheerioAPI) => {
      const container = $doc("#capitulos").length > 0 ? $doc("#capitulos") : $doc("main");
      container.find("a[href*='/capitulo/']").each((_, el) => {
        const href = $doc(el).attr("href")?.trim();
        if (!href || seenChapters.has(href)) return;

        const isVip = $doc(el).text().toUpperCase().includes("VIP");
        if (isVip) return;

        const numFromHref = href.match(/\/capitulo\/([\d.]+)/);
        const titleText =
          $doc(el).find("p").first().text().replace(/\s+/g, " ").trim() ||
          $doc(el).text().replace(/\s+/g, " ").trim();
        if (titleText.toLowerCase().includes("começar a ler")) return;

        const numMatch = numFromHref?.[1] || titleText.match(/(\d+(?:\.\d+)?)/)?.[1];
        const chapNum = numMatch ? parseFloat(numMatch) : 0;
        const dateText = $doc(el).find("p").eq(1).text().trim();

        seenChapters.add(href);
        chapters.push({
          chapterId: href,
          sourceManga,
          langCode: "PT-BR",
          chapNum,
          title: titleText || `Capítulo ${chapNum}`,
          volume: 0,
          publishDate: parseBrDate(dateText),
        });
      });
    };

    parsePageChapters($);

    let maxPage = 1;
    $("#capitulos a[href*='page='], main a[href*='?page=']").each((_, el) => {
      const m = ($(el).attr("href") || "").match(/page=(\d+)/);
      if (m?.[1]) {
        const n = parseInt(m[1], 10);
        if (n > maxPage) maxPage = n;
      }
    });

    const cappedMaxPage = Math.min(maxPage, 15);
    if (cappedMaxPage > 1) {
      const pagesToFetch: number[] = [];
      for (let p = 2; p <= cappedMaxPage; p++) pagesToFetch.push(p);

      for (let i = 0; i < pagesToFetch.length; i += 5) {
        const batch = pagesToFetch.slice(i, i + 5);
        const docs = await Promise.all(
          batch.map(async (p) => {
            try {
              const [__, buf] = await Application.scheduleRequest({
                url: `${baseUrl}?page=${p}`,
                method: "GET",
              });
              return cheerio.load(Application.arrayBufferToUTF8String(buf));
            } catch {
              return null;
            }
          }),
        );
        for (const doc of docs) {
          if (doc) parsePageChapters(doc);
        }
      }
    }

    return chapters;
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const chapterUrl = chapter.chapterId.startsWith("http")
      ? chapter.chapterId.replace(/^http:\/\//i, "https://")
      : `${BASE_URL}${chapter.chapterId.startsWith("/") ? "" : "/"}${chapter.chapterId}`;

    const [_, buffer] = await Application.scheduleRequest({ url: chapterUrl, method: "GET" });
    const html = Application.arrayBufferToUTF8String(buffer);
    const $ = cheerio.load(html);

    const pages: string[] = [];
    const seenPages = new Set<string>();

    $("[data-paginas] img, #leitor section img").each((_, el) => {
      const rawSrc = $(el).attr("data-src") || $(el).attr("src");
      if (!rawSrc) return;
      let url = rawSrc.trim();
      if (url.startsWith("//")) url = `https:${url}`;
      else if (url.startsWith("/")) url = `${BASE_URL}${url}`;
      if (!seenPages.has(url) && !url.includes("avatar") && !url.includes(LOGO_HASH)) {
        seenPages.add(url);
        pages.push(url);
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

export const Astratoons = new AstratoonsExtension();
