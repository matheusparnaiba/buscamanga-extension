/* SPDX-License-Identifier: GPL-3.0-or-later */
import { PaperbackInterceptor, type Request, type Response } from "@paperback/types";

export class MainInterceptor extends PaperbackInterceptor {
  override async interceptRequest(request: Request): Promise<Request> {
    if (/^http:\/\//i.test(request.url)) {
      request.url = request.url.replace(/^http:\/\//i, "https://");
    }
    const cfUserAgent = Application.getState("mangadash_cf_user_agent") as string | undefined;
    const ua = cfUserAgent ?? (await Application.getDefaultUserAgent());

    const isImage =
      /\.(jpg|jpeg|png|webp|gif|ico|avif)((\?|#).*)?$/i.test(request.url) ||
      request.url.includes("/uploads/") ||
      request.url.includes("/capitulo/");

    const headers: Record<string, string> = {
      ...request.headers,
      referer: request.headers?.referer || "https://mangadash.net/",
      "user-agent": request.headers?.["user-agent"] || ua,
      accept:
        request.headers?.accept ||
        (isImage
          ? "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8"
          : "text/html,application/json,text/plain,*/*"),
    };

    const cookieHeader = Application.getState("mangadash_cookie_header") as string | undefined;
    if (cookieHeader && !headers["cookie"] && !headers["Cookie"]) {
      headers["cookie"] = cookieHeader;
    }

    const savedCookies = Application.getState("mangadash_saved_cookies") as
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
    void request;
    void response;
    return data;
  }
}
