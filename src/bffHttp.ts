import type { AccessTokenProvider } from "./auth.ts";
import { AgentIntentSdkError } from "./bytes.ts";
import {
  isAgentIntentPageSize,
  isAgentIntentStatus,
  type ListAgentIntentsQuery,
} from "./intentPage.ts";

export class AgentIntentHttpError extends AgentIntentSdkError {
  readonly status: number;
  readonly type: string | undefined;

  constructor(message: string, status: number, type?: string) {
    super(message);
    this.name = "AgentIntentHttpError";
    this.status = status;
    this.type = type;
  }
}

// The service's `ErrorType`, in agent-intent-service's http/model/error.scala.
export const AGENT_INTENT_ERROR_TYPES = [
  "ambiguous_trustchain",
  "broadcast_rejected",
  "duplicate_event",
  "illegal_transition",
  "malformed_intent",
  "invalid_craft_parameters",
  "nonce_reused",
  "not_a_member",
  "pubkey_mismatch",
  "signature_invalid",
  "signature_malformed",
  "stale_revision",
  "token_expired",
  "token_invalid",
  "unexpected_caller",
  "unknown",
  "wrong_client_type",
] as const;

export type AgentIntentErrorType = (typeof AGENT_INTENT_ERROR_TYPES)[number];

export function isAgentIntentErrorType(value: unknown): value is AgentIntentErrorType {
  return (AGENT_INTENT_ERROR_TYPES as readonly unknown[]).includes(value);
}

type BffRequestOptions = {
  /** JSON by default, which is also what the BFF's error bodies are. */
  accept?: string;
  /** A JSON body, already serialized. */
  body?: string;
};

type BffRequester = {
  request(
    url: URL,
    method: string,
    options?: BffRequestOptions,
  ): Promise<{ response: Response; body: string }>;
  /** Throws the BFF's error for a non-2xx answer, and returns the body otherwise. */
  requestOk(url: URL, method: string, options?: BffRequestOptions): Promise<string>;
};

export function createBffRequester(
  fetcher: typeof globalThis.fetch,
  tokenProvider: AccessTokenProvider,
): BffRequester {
  const request: BffRequester["request"] = async (url, method, options = {}) => {
    const { accept = "application/json", body } = options;
    const response = await tokenProvider.withAccessToken(
      (accessToken) =>
        fetcher(url, {
          method,
          headers: {
            Accept: accept,
            Authorization: `Bearer ${accessToken}`,
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          },
          ...(body === undefined ? {} : { body }),
        }),
      (candidate) => candidate.status === 401,
    );
    return { response, body: await response.text() };
  };
  return {
    request,
    requestOk: async (url, method, options) => {
      const { response, body } = await request(url, method, options);
      if (!response.ok) throw httpError(response, body);
      return body;
    },
  };
}

export function httpError(response: Response, body: string): AgentIntentHttpError {
  try {
    const parsed = JSON.parse(body) as { message?: unknown; type?: unknown };
    return new AgentIntentHttpError(
      typeof parsed.message === "string"
        ? parsed.message
        : `BFF request failed (${response.status}).`,
      response.status,
      typeof parsed.type === "string" ? parsed.type : undefined,
    );
  } catch {
    return new AgentIntentHttpError(
      body || `BFF request failed (${response.status}).`,
      response.status,
    );
  }
}

export function withTrailingSlash(value: string): string {
  return value.endsWith("/") ? value : `${value}/`;
}

export function intentUrl(endpoint: URL, intentId: string): URL {
  return pathSegmentUrl(endpoint, intentId, "intent id");
}

export function pathSegmentUrl(endpoint: URL, segment: string, name: string): URL {
  // encodeURIComponent keeps "." and "..", which URL resolution would turn into another endpoint.
  if (segment === "" || segment === "." || segment === "..") {
    throw new AgentIntentSdkError(`Invalid ${name}: "${segment}".`);
  }
  return new URL(encodeURIComponent(segment), withTrailingSlash(endpoint.href));
}

export function intentListUrl(
  endpoint: URL,
  query: ListAgentIntentsQuery & { agentPubkey?: string },
): URL {
  const url = new URL(endpoint);
  // An empty cursor means "no next page", like an empty `X-Ledger-Next`.
  if (query.cursor) {
    url.searchParams.set("cursor", query.cursor);
    return url;
  }
  // The types already restrict these; JavaScript callers get a clear error instead of a 400.
  const unknownStatus = query.status?.find((status) => !isAgentIntentStatus(status));
  if (unknownStatus !== undefined) {
    throw new AgentIntentSdkError(`Unsupported intent status: ${String(unknownStatus)}.`);
  }
  if (query.pageSize !== undefined && !isAgentIntentPageSize(query.pageSize)) {
    throw new AgentIntentSdkError(`Unsupported pageSize: ${String(query.pageSize)}.`);
  }
  if (query.agentPubkey === "") {
    throw new AgentIntentSdkError("agentPubkey must not be empty.");
  }
  if (query.status?.length) url.searchParams.set("status", query.status.join(","));
  if (query.pageSize !== undefined) url.searchParams.set("pageSize", String(query.pageSize));
  if (query.agentPubkey !== undefined) url.searchParams.set("agentPubkey", query.agentPubkey);
  return url;
}
