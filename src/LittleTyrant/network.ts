/* SPDX-License-Identifier: GPL-3.0-or-later */
import { PaperbackInterceptor, type Request, type Response } from "@paperback/types";

const BASE_URL = "https://tiraninha.world";

export class MainInterceptor extends PaperbackInterceptor {
  override async interceptRequest(request: Request): Promise<Request> {
    if (/^http:\/\//i.test(request.url)) {
      request.url = request.url.replace(/^http:\/\//i, "https://");
    }
    const isProxyImage = request.url.includes("image-loader.php");
    const headers: Record<string, string> = {
      ...request.headers,
      referer:
        request.headers?.referer ||
        (isProxyImage ? (Application.getState("lt_referer") as string | undefined) : undefined) ||
        `${BASE_URL}/`,
      origin: request.headers?.origin || BASE_URL,
      "user-agent": request.headers?.["user-agent"] || (await Application.getDefaultUserAgent()),
      accept: request.headers?.accept || "*/*",
      "accept-language":
        request.headers?.["accept-language"] || "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
    };

    if (isProxyImage) {
      headers["x-reader-sec"] = "tiraninha-web";
      headers["sec-fetch-site"] = "same-origin";
      headers["sec-fetch-mode"] = "cors";
      headers["sec-fetch-dest"] = "empty";

      const nonce = Application.getState("lt_browser_nonce") as string | undefined;
      const token = Application.getState("lt_sec_val") as string | undefined;
      const parts: string[] = [];
      if (nonce) parts.push(`lt_browser_nonce=${nonce}`);
      if (token) parts.push(`lt_sec_val=${token}`);
      if (parts.length > 0) {
        const existing = headers["cookie"] || headers["Cookie"] || "";
        headers["cookie"] = existing ? `${existing}; ${parts.join("; ")}` : parts.join("; ");
      }
    }

    request.headers = headers;
    return request;
  }

  override async interceptResponse(
    request: Request,
    response: Response,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer> {
    if (request.url.includes("image-loader.php") && response.status === 200 && data?.byteLength) {
      const key = Application.getState("lt_xor_key") as string | undefined;
      if (key && key.length > 0) {
        const bytes = new Uint8Array(data);
        const xorLength = Math.min(1024, bytes.length);
        for (let i = 0; i < xorLength; i++) {
          bytes[i] = (bytes[i] ?? 0) ^ key.charCodeAt(i % key.length);
        }
        return bytes.buffer;
      }
    }
    return data;
  }
}
