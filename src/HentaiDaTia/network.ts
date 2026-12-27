/* SPDX-License-Identifier: GPL-3.0-or-later */
import { PaperbackInterceptor, type Request, type Response } from "@paperback/types";

export class MainInterceptor extends PaperbackInterceptor {
  override async interceptRequest(request: Request): Promise<Request> {
    if (/^http:\/\//i.test(request.url)) {
      request.url = request.url.replace(/^http:\/\//i, "https://");
    }
    request.headers = {
      ...request.headers,
      referer: "https://hentaidatia.com/",
      cookie: "tia_idade_confirmada=1",
      "user-agent": await Application.getDefaultUserAgent(),
    };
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
