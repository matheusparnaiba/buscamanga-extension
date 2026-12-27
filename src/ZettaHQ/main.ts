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
import type { ZettaHQSearchMetadata } from "./models";
import { MainInterceptor } from "./network";
import type ZettaHQConfig from "./pbconfig";

declare const App: any;

const BASE_URL = "https://zettahq.com";

function parseHTML(buffer?: ArrayBuffer | null | string): cheerio.CheerioAPI {
  if (!buffer) return cheerio.load("");
  if (typeof buffer === "string") return cheerio.load(buffer || "");
  try {
    const str = Application.arrayBufferToUTF8String(buffer);
    return cheerio.load(str || "");
  } catch {
    return cheerio.load("");
  }
}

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

function extractMangaId(url: string): string {
  const clean = url.replace(/^https?:\/\/[^/]+/, "").replace(/^\/+|\/+$/g, "");
  return clean || url;
}

export class ZettaHQExtension implements ExtensionImpl<typeof ZettaHQConfig> {
  constructor(public cheerioInstance?: any) {
    this.getHomePageSections = this.getHomePageSections.bind(this);
    this.getViewMoreItems = this.getViewMoreItems.bind(this);
  }

  mainRateLimiter = new BasicRateLimiter("main", {
    numberOfRequests: 10,
    bufferInterval: 3,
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
        title: "Últimos Lançamentos",
        type: DiscoverSectionType.chapterUpdates,
      },
      {
        id: "hq-hentai",
        title: "HQ Hentai",
        type: DiscoverSectionType.prominentCarousel,
      },
      {
        id: "3d",
        title: "Hentai 3D",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "colorido",
        title: "Coloridos",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "lesbicas",
        title: "Lésbicas & Yuri",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "futanari",
        title: "Futanari",
        type: DiscoverSectionType.simpleCarousel,
      },
    ];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: number | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const page = metadata ?? 1;

    let url: string;
    if (section.id === "hq-hentai") {
      url =
        page === 1 ? `${BASE_URL}/category/hetero/` : `${BASE_URL}/category/hetero/page/${page}/`;
    } else if (section.id === "3d") {
      url = page === 1 ? `${BASE_URL}/tag/3d/` : `${BASE_URL}/tag/3d/page/${page}/`;
    } else if (section.id === "colorido") {
      url = page === 1 ? `${BASE_URL}/tag/colorido/` : `${BASE_URL}/tag/colorido/page/${page}/`;
    } else if (section.id === "lesbicas") {
      url =
        page === 1
          ? `${BASE_URL}/category/lesbicas/`
          : `${BASE_URL}/category/lesbicas/page/${page}/`;
    } else if (section.id === "futanari") {
      url =
        page === 1
          ? `${BASE_URL}/category/futanari/`
          : `${BASE_URL}/category/futanari/page/${page}/`;
    } else {
      url = page === 1 ? `${BASE_URL}/` : `${BASE_URL}/page/${page}/`;
    }

    const request = { url, method: "GET" };
    let buffer: ArrayBuffer | undefined;
    try {
      const [_, resBuffer] = await Application.scheduleRequest(request);
      buffer = resBuffer;
    } catch (e) {
      console.error("Erro ao carregar discover section do ZettaHQ:", e);
      return { items: [], metadata: undefined };
    }

    const $ = parseHTML(buffer);
    const items: DiscoverSectionItem[] = [];
    const seenIds = new Set<string>();

    $("div.post-item article, article.post, article").each((_, el) => {
      const art = $(el);
      const linkEl = art
        .find("h3 a, h2 a, .title a, a.item-link, a")
        .filter((_, a) => {
          const h = $(a).attr("href") || "";
          return (
            h.includes("zettahq.com") &&
            !h.includes("/category/") &&
            !h.includes("/tag/") &&
            !h.includes("/delivery/") &&
            !h.includes("random")
          );
        })
        .first();

      const href = linkEl.attr("href") || art.find("a.item-link").attr("href");
      if (!href) return;

      const title =
        art.find("h3 a, h2 a, .title a").first().text().replace(/\s+/g, " ").trim() ||
        art.find("h3, h2, .title").first().text().replace(/\s+/g, " ").trim() ||
        linkEl.attr("title") ||
        art.find("img").attr("title") ||
        "";

      const img = getImageSrc(art.find("img").first());

      if (title) {
        const mangaId = extractMangaId(href);
        if (!seenIds.has(mangaId)) {
          seenIds.add(mangaId);

          if (section.id === "hq-hentai") {
            items.push({
              mangaId,
              title,
              imageUrl:
                img ||
                "https://ui-avatars.com/api/?name=" +
                  encodeURIComponent(title) +
                  "&background=random",
              type: "prominentCarouselItem",
              contentRating: ContentRating.EVERYONE,
            });
          } else if (section.id === "3d" || section.id === "colorido") {
            items.push({
              mangaId,
              title,
              imageUrl:
                img ||
                "https://ui-avatars.com/api/?name=" +
                  encodeURIComponent(title) +
                  "&background=random",
              type: "simpleCarouselItem",
              contentRating: ContentRating.EVERYONE,
            });
          } else {
            items.push({
              mangaId,
              title,
              subtitle: "Completo",
              chapterId: mangaId,
              imageUrl:
                img ||
                "https://ui-avatars.com/api/?name=" +
                  encodeURIComponent(title) +
                  "&background=random",
              type: "chapterUpdatesCarouselItem",
              contentRating: ContentRating.EVERYONE,
            });
          }
        }
      }
    });

    return {
      items,
      metadata: items.length > 0 ? page + 1 : undefined,
    };
  }

  async getAdvancedSearchForm(): Promise<AdvancedSearchForm> {
    return new ContentTemplateAdvancedSearchForm({
      title: "",
      metadata: { category: "all" },
    });
  }

  async getSearchResults(
    query: SearchQuery<ZettaHQSearchMetadata>,
    metadata?: number,
    _sortingOption?: SortingOption,
  ): Promise<PagedResults<SearchResultItem>> {
    const page = metadata ?? 1;
    const title = query.title?.trim() ?? "";
    const category =
      query.metadata?.category && query.metadata.category !== "all" ? query.metadata.category : "";

    let url: string;
    if (title) {
      url = `${BASE_URL}/page/${page}/?s=${encodeURIComponent(title)}`;
    } else if (category) {
      let catPath = `category/${encodeURIComponent(category)}`;
      if (category === "hq-hentai" || category === "hetero") {
        catPath = "category/hetero";
      } else if (category === "3d-hentai" || category === "3d") {
        catPath = "tag/3d";
      } else if (category === "colorido") {
        catPath = "tag/colorido";
      } else if (category === "milf") {
        catPath = "tag/milf";
      } else if (category === "incesto") {
        catPath = "tag/incesto";
      } else if (category === "futanari") {
        catPath = "category/futanari";
      } else if (category === "traducoes-exclusivas") {
        catPath = "category/traducoes-exclusivas";
      }

      url = page === 1 ? `${BASE_URL}/${catPath}/` : `${BASE_URL}/${catPath}/page/${page}/`;
    } else {
      url = page === 1 ? `${BASE_URL}/` : `${BASE_URL}/page/${page}/`;
    }

    const request = { url, method: "GET" };
    let buffer: ArrayBuffer | undefined;
    try {
      const [_, resBuffer] = await Application.scheduleRequest(request);
      buffer = resBuffer;
    } catch (e) {
      console.error("Erro ao buscar resultados no ZettaHQ:", e);
      return { items: [], metadata: undefined };
    }

    const $ = parseHTML(buffer);
    const items: SearchResultItem[] = [];
    const seenIds = new Set<string>();

    $("div.post-item article, article.post, article").each((_, el) => {
      const art = $(el);
      const linkEl = art
        .find("h3 a, h2 a, .title a, a.item-link, a")
        .filter((_, a) => {
          const h = $(a).attr("href") || "";
          return (
            h.includes("zettahq.com") &&
            !h.includes("/category/") &&
            !h.includes("/tag/") &&
            !h.includes("/delivery/") &&
            !h.includes("random")
          );
        })
        .first();

      const href = linkEl.attr("href") || art.find("a.item-link").attr("href");
      if (!href) return;

      const mangaTitle =
        art.find("h3 a, h2 a, .title a").first().text().replace(/\s+/g, " ").trim() ||
        art.find("h3, h2, .title").first().text().replace(/\s+/g, " ").trim() ||
        linkEl.attr("title") ||
        art.find("img").attr("title") ||
        "";

      const img = getImageSrc(art.find("img").first());

      if (mangaTitle) {
        const mangaId = extractMangaId(href);
        if (!seenIds.has(mangaId)) {
          seenIds.add(mangaId);
          items.push({
            mangaId,
            title: mangaTitle,
            imageUrl:
              img ||
              "https://ui-avatars.com/api/?name=" +
                encodeURIComponent(mangaTitle) +
                "&background=random",
            contentRating: ContentRating.EVERYONE,
          });
        }
      }
    });

    return {
      items,
      metadata: items.length > 0 ? page + 1 : undefined,
    };
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const url = `${BASE_URL}/${mangaId}/`;
    const request = { url, method: "GET" };
    let buffer: ArrayBuffer | undefined;
    try {
      const [_, resBuffer] = await Application.scheduleRequest(request);
      buffer = resBuffer;
    } catch (e) {
      console.error("Erro ao carregar detalhes do manga no ZettaHQ:", e);
    }

    const $ = parseHTML(buffer);

    const title = $("h1").first().text().replace(/\s+/g, " ").trim() || mangaId.replace(/-/g, " ");

    const image = getImageSrc(
      $(
        ".content-container article img:first-child, " +
          "article img:first-child, " +
          ".post-thumbnail img, " +
          "article img, " +
          "img",
      ).first(),
    );
    const thumbnailUrl =
      image ||
      "https://ui-avatars.com/api/?name=" + encodeURIComponent(title) + "&background=random";

    const synopsis =
      $(".content-container article p, article p, .entry-content p").first().text().trim() ||
      "Quadrinho adulto completo.";

    const author =
      $("strong:contains('Autor') + a, strong:contains('Artista') + a, .author a")
        .first()
        .text()
        .trim() || "ZettaHQ";

    const genres: Tag[] = [];
    const seenGenres = new Set<string>();

    $(".tags > a.tag, a[rel='tag'], a[href*='/tag/'], a[href*='/category/']").each((_, el) => {
      const g = $(el).text().trim();
      if (g) {
        const id = sanitizeTagId(g);
        if (!seenGenres.has(id)) {
          seenGenres.add(id);
          genres.push({ id, title: g });
        }
      }
    });

    return {
      mangaId,
      mangaInfo: {
        primaryTitle: title,
        secondaryTitles: [],
        thumbnailUrl,
        synopsis,
        contentRating: ContentRating.EVERYONE,
        status: "completed",
        author,
        tagGroups: [{ id: "genres", title: "Tags", tags: genres }],
        artworkUrls: image ? [image] : [thumbnailUrl],
        shareUrl: url,
      },
    };
  }

  async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
    return [
      {
        chapterId: sourceManga.mangaId,
        sourceManga,
        langCode: "PT-BR",
        chapNum: 1,
        title: "Capítulo Único",
        volume: 0,
        publishDate: new Date(),
      },
    ];
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const url = `${BASE_URL}/${chapter.chapterId}/`;
    const request = { url, method: "GET" };
    let buffer: ArrayBuffer | undefined;
    try {
      const [_, resBuffer] = await Application.scheduleRequest(request);
      buffer = resBuffer;
    } catch (e) {
      console.error("Erro ao carregar páginas do capítulo no ZettaHQ:", e);
      return {
        id: chapter.chapterId,
        mangaId: chapter.sourceManga.mangaId,
        pages: [],
      };
    }

    const $ = parseHTML(buffer);

    const pages: string[] = [];
    const seenPages = new Set<string>();

    $(".content-container article img, article img, .entry-content img").each((_, el) => {
      const src = getImageSrc($(el));
      if (
        src &&
        src.startsWith("http") &&
        !src.includes("logo") &&
        !src.includes("banner") &&
        !seenPages.has(src)
      ) {
        seenPages.add(src);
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
              items: [],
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

export const ZettaHQ = new ZettaHQExtension();
