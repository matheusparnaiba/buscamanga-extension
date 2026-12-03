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
import type { TiaHQPornoSearchMetadata } from "./models";
import { MainInterceptor } from "./network";
import type TiaHQPornoConfig from "./pbconfig";

declare const App: any;

const BASE_URL = "https://tiahqporno.com";

function sanitizeImageUrl(raw: string): string {
  if (!raw) return "";
  let src = raw.trim().replace(/-\d+x\d+(\.[a-zA-Z0-9]+)$/, "$1");
  if (src.startsWith("//")) src = "https:" + src;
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

function cleanTitle(raw: string): string {
  return raw
    .replace(/\[\s*Portugu[eê]s\s*\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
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
  const clean = url
    .replace(/^https?:\/\/[^/]+/, "")
    .replace(/[?#].*$/, "")
    .replace(/^\/+|\/+$/g, "");
  return clean || url;
}

function getPreferredCoverUrl($el: cheerio.Cheerio<any>): string {
  const srcset = $el.attr("srcset");
  if (srcset) {
    const candidates = srcset
      .split(",")
      .map((s) => s.trim().split(/\s+/)[0] || "")
      .filter(Boolean);
    const best = candidates[candidates.length - 1];
    if (best) return sanitizeImageUrl(best);
  }
  return getImageSrc($el);
}

export class TiaHQPornoExtension implements ExtensionImpl<typeof TiaHQPornoConfig> {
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
        id: "quadrinhos_eroticos",
        title: "Quadrinhos Eróticos",
        type: DiscoverSectionType.prominentCarousel,
      },
      {
        id: "popular",
        title: "Mais Populares",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "parodias",
        title: "Paródias Famosas",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "milf",
        title: "Milfs & Casadas",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "creampie",
        title: "Creampie & Boquete",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "bunda_grande",
        title: "Bunda Grande & Anal",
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
    if (section.id === "updates") {
      url = page === 1 ? `${BASE_URL}/obras/` : `${BASE_URL}/obras/?pagina=${page}`;
    } else if (section.id === "popular") {
      if (page > 1) return { items: [], metadata: undefined };
      url = `${BASE_URL}/`;
    } else if (section.id === "quadrinhos_eroticos") {
      url = `${BASE_URL}/obras/?tipo=comic&pagina=${page}`;
    } else if (section.id === "parodias") {
      url = `${BASE_URL}/obras/?genero=parodia&pagina=${page}`;
    } else if (section.id === "milf") {
      url = `${BASE_URL}/obras/?genero=milf&pagina=${page}`;
    } else if (section.id === "creampie") {
      url = `${BASE_URL}/obras/?genero=creampie&pagina=${page}`;
    } else if (section.id === "bunda_grande") {
      url = `${BASE_URL}/obras/?genero=anal&pagina=${page}`;
    } else {
      url = page === 1 ? `${BASE_URL}/obras/` : `${BASE_URL}/obras/?pagina=${page}`;
    }

    const request = { url, method: "GET" };
    const [_, buffer] = await Application.scheduleRequest(request);
    const data = Application.arrayBufferToUTF8String(buffer);
    const $ = cheerio.load(data);
    const items: DiscoverSectionItem[] = [];
    const seenIds = new Set<string>();

    let cards = $("article.tc-work-card, div.tc-work-card, .tc-work-card");
    if (section.id === "popular") {
      const emAltaSection = $("section.tc-home-section")
        .filter((_, s) => $(s).find("h2").text().toLowerCase().includes("em alta"))
        .first();
      if (emAltaSection.length > 0) {
        cards = emAltaSection.find(".tc-work-card");
      }
    }

    cards.each((_, el) => {
      const card = $(el);
      const a = card.find("a.tc-work-card-title, a.tc-work-card-cover, a[href*='/obras/']").first();
      const href = a.attr("href");
      if (!href) return;

      const rawTitle =
        card.find(".tc-work-card-title").first().text().trim() ||
        card.find("h3").first().text().trim() ||
        card.find("img").first().attr("alt")?.trim() ||
        a.attr("title")?.trim() ||
        "";
      const title = cleanTitle(rawTitle);
      const img = getPreferredCoverUrl(card.find("img").first());
      const mangaId = extractMangaId(href);

      if (title && mangaId && !seenIds.has(mangaId)) {
        seenIds.add(mangaId);

        if (section.id === "quadrinhos_eroticos") {
          items.push({
            mangaId,
            title,
            imageUrl:
              img ||
              "https://ui-avatars.com/api/?name=" +
                encodeURIComponent(title) +
                "&background=random",
            type: "prominentCarouselItem",
            contentRating: ContentRating.ADULT,
          });
        } else if (section.id === "updates") {
          items.push({
            mangaId,
            title,
            subtitle: "Atualizado",
            chapterId: `${mangaId}/capitulo-1`,
            imageUrl:
              img ||
              "https://ui-avatars.com/api/?name=" +
                encodeURIComponent(title) +
                "&background=random",
            type: "chapterUpdatesCarouselItem",
            contentRating: ContentRating.ADULT,
          });
        } else {
          items.push({
            mangaId,
            title,
            imageUrl:
              img ||
              "https://ui-avatars.com/api/?name=" +
                encodeURIComponent(title) +
                "&background=random",
            type: "simpleCarouselItem",
            contentRating: ContentRating.ADULT,
          });
        }
      }
    });

    return {
      items,
      metadata: section.id === "popular" ? undefined : items.length >= 20 ? page + 1 : undefined,
    };
  }

  async getAdvancedSearchForm(): Promise<AdvancedSearchForm> {
    return new ContentTemplateAdvancedSearchForm({
      title: "",
      metadata: { category: "all" },
    });
  }

  async getSearchResults(
    query: SearchQuery<TiaHQPornoSearchMetadata>,
    metadata?: number,
    _sortingOption?: SortingOption,
  ): Promise<PagedResults<SearchResultItem>> {
    const page = metadata ?? 1;
    const title = query.title?.trim() ?? "";
    const category =
      query.metadata?.category && query.metadata.category !== "all" ? query.metadata.category : "";

    let url: string;
    if (title) {
      url = `${BASE_URL}/buscar/?q=${encodeURIComponent(title)}&pagina=${page}`;
    } else if (category.startsWith("parodia:") || category.startsWith("tag:")) {
      const slug = category.replace(/^(?:parodia|tag):/, "");
      url = `${BASE_URL}/obras/?genero=${encodeURIComponent(slug)}&pagina=${page}`;
    } else {
      url = `${BASE_URL}/obras/?pagina=${page}`;
    }

    const request = { url, method: "GET" };
    const [_, buffer] = await Application.scheduleRequest(request);
    const data = Application.arrayBufferToUTF8String(buffer);
    const $ = cheerio.load(data);
    const items: SearchResultItem[] = [];
    const seenIds = new Set<string>();

    $(".tc-work-card").each((_, el) => {
      const card = $(el);
      const a = card.find("a.tc-work-card-title, a.tc-work-card-cover, a[href*='/obras/']").first();
      const href = a.attr("href");
      if (!href) return;

      const rawTitle =
        card.find(".tc-work-card-title").first().text().trim() ||
        card.find("h3").first().text().trim() ||
        card.find("img").first().attr("alt")?.trim() ||
        a.attr("title")?.trim() ||
        "";
      const itemTitle = cleanTitle(rawTitle);
      const img = getPreferredCoverUrl(card.find("img").first());
      const mangaId = extractMangaId(href);

      if (itemTitle && mangaId && !seenIds.has(mangaId)) {
        seenIds.add(mangaId);
        items.push({
          mangaId,
          title: itemTitle,
          imageUrl:
            img ||
            "https://ui-avatars.com/api/?name=" +
              encodeURIComponent(itemTitle) +
              "&background=random",
          contentRating: ContentRating.ADULT,
        });
      }
    });

    return {
      items,
      metadata: items.length >= 20 ? page + 1 : undefined,
    };
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const cleanId = mangaId.replace(/^\/+|\/+$/g, "");
    const pathId = cleanId.includes("/") ? cleanId : `obras/${cleanId}`;
    const url = `${BASE_URL}/${pathId}/`;
    const request = { url, method: "GET" };
    const [_, buffer] = await Application.scheduleRequest(request);
    const data = Application.arrayBufferToUTF8String(buffer);
    const $ = cheerio.load(data);

    const rawTitle =
      $("h1").first().text().replace(/\s+/g, " ").trim() ||
      pathId.replace(/^obras\//, "").replace(/-/g, " ");
    const title = cleanTitle(rawTitle);

    const image = getPreferredCoverUrl(
      $(".tc-cover-image, .wp-post-image, .post-capa img, img.attachment-post-thumbnail").first(),
    );
    const thumbnailUrl =
      image ||
      "https://ui-avatars.com/api/?name=" + encodeURIComponent(title) + "&background=random";

    const synopsis =
      $("p")
        .map((_, el) => $(el).text().trim())
        .get()
        .find(
          (t) =>
            t.length > 30 &&
            !t.includes("18 anos") &&
            !t.includes("direitos") &&
            !t.includes("Digite pelo menos") &&
            !t.includes("Entre e escolha"),
        ) || "Obra disponível no Tia HQ Pornô.";

    const author =
      $("a[href*='estudio='], a[href*='/autor/'], a[href*='/artista/']").first().text().trim() ||
      "Tia HQ Pornô";

    const genres: Tag[] = [];
    const seenGenres = new Set<string>();

    $("a[href*='genero='], a[href*='/tag/'], a[href*='/parodia/']").each((_, el) => {
      const g = $(el).text().trim();
      if (g && !g.toLowerCase().includes("obra") && !g.includes("(") && !g.includes(")")) {
        const id = sanitizeTagId(g);
        if (!seenGenres.has(id)) {
          seenGenres.add(id);
          genres.push({ id, title: g });
        }
      }
    });

    return {
      mangaId: pathId,
      mangaInfo: {
        primaryTitle: title,
        secondaryTitles: [],
        thumbnailUrl,
        synopsis,
        contentRating: ContentRating.ADULT,
        status: "ongoing",
        author,
        tagGroups: [{ id: "genres", title: "Tags", tags: genres }],
        artworkUrls: image ? [image] : [thumbnailUrl],
        shareUrl: url,
      },
    };
  }

  async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
    const cleanId = sourceManga.mangaId.replace(/^\/+|\/+$/g, "");
    const pathId = cleanId.includes("/") ? cleanId : `obras/${cleanId}`;
    const url = `${BASE_URL}/${pathId}/`;
    const [_, buffer] = await Application.scheduleRequest({ url, method: "GET" });
    const $ = cheerio.load(Application.arrayBufferToUTF8String(buffer));

    const chapters: Chapter[] = [];
    const seen = new Set<string>();

    $("a[href*='/capitulo-']").each((index, el) => {
      const href = $(el).attr("href") || "";
      const text = $(el).text().replace(/\s+/g, " ").trim();
      if (!href || text.toLowerCase().includes("começar a ler")) return;

      const chapterId = extractMangaId(href);
      if (!chapterId || seen.has(chapterId)) return;
      seen.add(chapterId);

      const numMatch = chapterId.match(/capitulo-(\d+(?:[.,-]\d+)?)/i);
      const chapNum = numMatch?.[1]
        ? parseFloat(numMatch[1].replace("-", ".").replace(",", "."))
        : index + 1;

      chapters.push({
        chapterId,
        sourceManga,
        langCode: "PT-BR",
        chapNum,
        title: text.replace(/→$/, "").trim() || `Capítulo ${chapNum}`,
        volume: 0,
      });
    });

    if (chapters.length === 0) {
      return [
        {
          chapterId: `${pathId}/capitulo-1`,
          sourceManga,
          langCode: "PT-BR",
          chapNum: 1,
          title: "Capítulo Único",
          volume: 0,
        },
      ];
    }

    return chapters.sort((a, b) => b.chapNum - a.chapNum);
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const cleanId = chapter.chapterId.replace(/^\/+|\/+$/g, "");
    const url = cleanId.startsWith("http") ? cleanId : `${BASE_URL}/${cleanId}/`;
    const request = { url, method: "GET" };
    const [_, buffer] = await Application.scheduleRequest(request);
    const data = Application.arrayBufferToUTF8String(buffer);
    const $ = cheerio.load(data);

    const pages: string[] = [];
    const seenPages = new Set<string>();

    $("img.tc-reader-page, ul.post-fotos li a img, .post-fotos img, div.post-box img").each(
      (_, el) => {
        const raw = $(el).attr("data-tc-src") || $(el).attr("data-src") || $(el).attr("src") || "";
        const src = sanitizeImageUrl(raw);
        if (
          src &&
          src.startsWith("http") &&
          !src.startsWith("data:") &&
          !src.includes("logo") &&
          !src.includes("banner") &&
          !src.includes("avatar") &&
          !seenPages.has(src)
        ) {
          seenPages.add(src);
          pages.push(src);
        }
      },
    );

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

export const TiaHQPorno = new TiaHQPornoExtension();
