import {
  AGENT_INTENT_LEDGER_WALLET_URL,
  isLedgerWalletUrl,
  parseAgentIntentAppUrl,
} from "./appUrl.ts";
import {
  AGENT_KEYCLOAK_ENVIRONMENTS,
  createAgentTokenProvider,
  type AccessTokenProvider,
  type AgentIntentEnvironment,
  type AgentKeycloakConfig,
} from "./auth.ts";
import {
  createBffRequester,
  httpError,
  intentListUrl,
  intentUrl,
  pathSegmentUrl,
  withTrailingSlash,
} from "./bffHttp.ts";
import { isMissingProfileBody, parseProfile, type AgentProfileRecord } from "./agentProfile.ts";
import { AgentIntentSdkError } from "./bytes.ts";
import type { AgentIdentity } from "./identity.ts";
import { withAgentUserAgent } from "./userAgent.ts";
import {
  parseAgentIntentPage,
  parseAgentIntentRecord,
  type AgentIntentPage,
  type AgentIntentRecord,
  type ListAgentIntentsQuery,
} from "./intentPage.ts";
import {
  serializeCreateIntent,
  signCreateIntent,
  signSwapIntent,
  type SendIntent,
  type SignedCreateIntent,
  type SignedSwapIntent,
  type SwapIntent,
} from "./intents.ts";

export {
  AGENT_INTENT_ERROR_TYPES,
  AgentIntentHttpError,
  isAgentIntentErrorType,
  type AgentIntentErrorType,
} from "./bffHttp.ts";

export const AGENT_INTENT_FRONTEND_URLS: Record<AgentIntentEnvironment, string> = {
  staging: "https://app.agents.ledger-test.com/",
  production: "https://app.agents.ledger.com/",
};

export function buildAgentSetupPrompt(appUrl: string): string {
  return `Use the latest Ledger wallet-cli (npm package @ledgerhq/wallet-cli) and its agent skill with \`wallet-cli skill install --force\`, then follow the skill's Agent Intent section to enroll an agent with ${promptApp(appUrl)}.`;
}

function promptApp(appUrl: string): string {
  const url = parseAgentIntentAppUrl(appUrl);
  if (isLedgerWalletUrl(url)) return `Ledger Wallet (${AGENT_INTENT_LEDGER_WALLET_URL})`;
  return `the app at ${url.protocol === "https:" ? url.host : url.origin}`;
}

export type AgentIntentClient = {
  readonly publicKey: string;
  createSendIntent(intent: SendIntent): Promise<string>;
  createSignedIntent(intent: SendIntent, nonce?: string): SignedCreateIntent;
  listIntents(query?: ListAgentIntentsQuery): Promise<AgentIntentPage>;
  getIntent(intentId: string): Promise<AgentIntentRecord>;
  createSwapIntent(intent: SwapIntent): Promise<string>;
  createSignedSwapIntent(intent: SwapIntent, nonce?: string): SignedSwapIntent;
  cancelIntent(intentId: string): Promise<void>;
  getOwnProfile(): Promise<AgentProfileRecord | undefined>;
};

export function createAgentIntentClient(input: {
  bffBaseUrl: string;
  identity: AgentIdentity;
  trustchainId: string;
  environment: AgentIntentEnvironment;
  appUrl?: string;
  keycloak?: AgentKeycloakConfig;
  tokenProvider?: AccessTokenProvider;
  fetch?: typeof globalThis.fetch;
  authFetch?: typeof globalThis.fetch;
}): AgentIntentClient {
  const appUrl = input.appUrl === undefined ? undefined : parseAgentIntentAppUrl(input.appUrl);
  const baseFetch = input.fetch ?? globalThis.fetch;
  const fetcher = withAgentUserAgent(baseFetch);
  const tokenProvider =
    input.tokenProvider ??
    createAgentTokenProvider({
      identity: input.identity,
      trustchainId: input.trustchainId,
      keycloak: input.keycloak ?? AGENT_KEYCLOAK_ENVIRONMENTS[input.environment],
      fetch: input.authFetch ?? baseFetch,
    });
  const endpoint = new URL("v1/intents", withTrailingSlash(input.bffBaseUrl));
  const profiles = new URL("v1/agent-profiles", withTrailingSlash(input.bffBaseUrl));
  const { request, requestOk } = createBffRequester(fetcher, tokenProvider);

  const submitIntent = async (requestBody: string): Promise<string> => {
    const body = await requestOk(endpoint, "POST", { accept: "text/plain", body: requestBody });
    try {
      const deeplink = new URL(body);
      // Copied rather than resolved: a path starting with "//" would replace the app's host.
      const link = new URL(appUrl ?? AGENT_INTENT_FRONTEND_URLS[input.environment]);
      link.pathname = deeplink.pathname;
      link.search = deeplink.search;
      link.hash = deeplink.hash;
      return link.toString();
    } catch {
      throw new AgentIntentSdkError("BFF returned an invalid intent deeplink.");
    }
  };

  return {
    publicKey: input.identity.publicKey,
    createSignedIntent: (intent, nonce) => signCreateIntent(input.identity, intent, nonce),
    // async so a validation error rejects the promise instead of throwing synchronously.
    createSendIntent: async (intent) =>
      submitIntent(serializeCreateIntent(signCreateIntent(input.identity, intent))),
    createSwapIntent: async (intent) =>
      submitIntent(JSON.stringify(signSwapIntent(input.identity, intent))),
    createSignedSwapIntent: (intent, nonce) => signSwapIntent(input.identity, intent, nonce),
    listIntents: async (query = {}) => {
      // Only the agent's own filters: an `agentPubkey` from a widened object is not one of them.
      const { status, pageSize, cursor } = query;
      const url = intentListUrl(endpoint, { status, pageSize, cursor });
      const { response, body } = await request(url, "GET");
      if (!response.ok) throw httpError(response, body);
      return parseAgentIntentPage(body, response.headers.get("X-Ledger-Next"));
    },
    getIntent: async (intentId) =>
      parseAgentIntentRecord(await requestOk(intentUrl(endpoint, intentId), "GET")),
    cancelIntent: async (intentId) => {
      const url = new URL("cancel", withTrailingSlash(intentUrl(endpoint, intentId).href));
      await requestOk(url, "POST");
    },
    getOwnProfile: async () => {
      const url = pathSegmentUrl(profiles, input.identity.publicKey, "agent public key");
      const { response, body } = await request(url, "GET");
      if (response.status === 404 && isMissingProfileBody(body)) return undefined;
      if (!response.ok) throw httpError(response, body);
      return parseProfile(body);
    },
  };
}

export function staticAccessTokenProvider(accessToken: string): AccessTokenProvider {
  return {
    withAccessToken: (query) => query(accessToken),
  };
}
