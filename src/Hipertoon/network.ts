/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2025 Inkdex */

import {
  PaperbackInterceptor,
  type Request,
  type Response,
  CloudflareError,
} from "@paperback/types";

// Intercepts all the requests and responses and allows you to make changes to them
export class MainInterceptor extends PaperbackInterceptor {
  override async interceptRequest(request: Request): Promise<Request> {
    if (/^http:\/\//i.test(request.url)) {
      request.url = request.url.replace(/^http:\/\//i, "https://");
    }
    const cfUserAgent = Application.getState("cf_user_agent") as string | undefined;
    const ua = cfUserAgent ?? (await Application.getDefaultUserAgent());

    const isImage =
      /\.(jpg|jpeg|png|webp|gif|ico|avif)((\?|#).*)?$/i.test(request.url) ||
      request.url.includes("/uploads/") ||
      request.url.includes("img.");

    const headers: Record<string, string> = {
      ...request.headers,
      referer: "https://hipertoon.com/",
      "user-agent": ua,
      accept:
        request.headers?.["accept"] ??
        request.headers?.["Accept"] ??
        (isImage
          ? "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8"
          : "application/json, text/plain, */*"),
      "accept-language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
    };

    if (request.method && request.method.toUpperCase() !== "GET") {
      headers["origin"] = "https://hipertoon.com";
    }

    delete headers["Cookie"];
    const cookieParts: string[] = [];
    const seenCookieNames = new Set<string>();
    const addCookieString = (raw?: string) => {
      if (!raw) return;
      for (const pair of raw.split(";")) {
        const trimmed = pair.trim();
        const eq = trimmed.indexOf("=");
        if (eq > 0) {
          const name = trimmed.slice(0, eq).trim();
          if (!seenCookieNames.has(name)) {
            seenCookieNames.add(name);
            cookieParts.push(trimmed);
          }
        }
      }
    };
    addCookieString(Application.getState("hipertoon_cookie_header") as string | undefined);
    addCookieString(Application.getState("hipertoon_st_cookie") as string | undefined);
    if (cookieParts.length > 0) {
      headers["cookie"] = cookieParts.join("; ");
    }

    const savedCookies = Application.getState("hipertoon_saved_cookies") as
      | Array<{ name: string; value: string }>
      | undefined;
    if (Array.isArray(savedCookies)) {
      const cookieMap: Record<string, string> = { ...request.cookies };
      for (const c of savedCookies) {
        if (c?.name && c?.value) {
          cookieMap[c.name] = c.value;
        }
      }
      request.cookies = cookieMap;
    }

    request.headers = headers;
    return request;
  }

  override async interceptResponse(
    request: Request,
    response: Response,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer> {
    const rawHeaders = response.headers;
    if (rawHeaders) {
      const setCookie =
        rawHeaders["set-cookie"] ?? rawHeaders["Set-Cookie"] ?? rawHeaders["set-Cookie"];
      if (setCookie && typeof setCookie === "string") {
        const match = setCookie.match(/(__st=[^;]+)/);
        if (match?.[1]) {
          Application.setState(match[1], "hipertoon_st_cookie");
        }
      }
    }
    const respCookies = (response as { cookies?: Array<{ name?: string; value?: string }> })
      .cookies;
    if (Array.isArray(respCookies)) {
      const st = respCookies.find((c) => c?.name === "__st" && c?.value);
      if (st?.value) {
        Application.setState(`__st=${st.value}`, "hipertoon_st_cookie");
      }
    }

    const isImage =
      /\.(jpg|jpeg|png|webp|gif|ico|avif)((\?|#).*)?$/i.test(request.url) ||
      request.url.includes("/uploads/") ||
      request.url.includes("img.");

    if (!isImage) {
      const text = Application.arrayBufferToUTF8String(data);
      const isCf =
        text.includes("Just a moment...") ||
        text.includes("_cf_chl_opt") ||
        text.includes("challenges.cloudflare.com") ||
        (response.status === 403 &&
          text.trim().startsWith("<") &&
          text.toLowerCase().includes("cloudflare"));

      if (isCf) {
        const cfUserAgent = Application.getState("cf_user_agent") as string | undefined;
        const resolutionRequest: Request = {
          url: "https://hipertoon.com/",
          method: "GET",
          headers: {
            "user-agent": cfUserAgent ?? (await Application.getDefaultUserAgent()),
            referer: "https://hipertoon.com/",
          },
        };

        throw new CloudflareError(
          resolutionRequest,
          "Cloudflare detectado no Hipertoon, resolva o desafio para continuar!",
        );
      }
    }

    return data;
  }
}
