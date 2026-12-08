import { RequestHandler } from "./core/request";
import type { ApiConfig, ApiResponse, FetchOptions } from "./types";
import { TokenManager } from "./utils/token";

type MethodOptions<Res, Req> = Omit<FetchOptions<Res, Req>, "method">;

export class Api {
  private readonly config: ApiConfig;
  private readonly requestHandler: RequestHandler;

  /** Throws TypeError for an invalid timeout or tokenOrigins entry. */
  constructor(config: ApiConfig = {}) {
    this.config = { authorizationType: "Bearer", ...config };
    this.requestHandler = new RequestHandler(new TokenManager(), this.config);
  }

  /** Send a request with any method (default GET). */
  request<ResponseData = unknown, RequestBody = unknown>(
    options: FetchOptions<ResponseData, RequestBody>
  ): Promise<ApiResponse<ResponseData>> {
    return this.requestHandler.execute<ResponseData>(options as FetchOptions<ResponseData>);
  }

  private method(method: string) {
    return <ResponseData = unknown, RequestBody = unknown>(
      options: MethodOptions<ResponseData, RequestBody>
    ): Promise<ApiResponse<ResponseData>> =>
      // method last, so options can't turn get() into a POST
      this.request<ResponseData, RequestBody>({ ...options, method });
  }

  get = this.method("GET");
  post = this.method("POST");
  put = this.method("PUT");
  patch = this.method("PATCH");
  delete = this.method("DELETE");
  head = this.method("HEAD");
  options = this.method("OPTIONS");

  /** A copy of the configuration. */
  getConfig(): ApiConfig {
    return { ...this.config };
  }
}

export default Api;
export { HttpError, TimeoutError, RefreshTokenError, isHttpError } from "./errors";
export type * from "./types";
