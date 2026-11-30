import type { AccessTokenProvider } from "./auth.ts";
import {
  AgentIntentHttpError,
  createBffRequester,
  httpError,
  intentListUrl,
  intentUrl,
  pathSegmentUrl,
  withTrailingSlash,
} from "./bffHttp.ts";
import { AgentIntentSdkError } from "./bytes.ts";
import {
  parseAgentIntentPage,
  parseAgentIntentRecord,
  type AgentIntentPage,
  type AgentIntentRecord,
  type ListAgentIntentsQuery,
} from "./intentPage.ts";
import { isNonEmptyString, isRecord, parseJson } from "./json.ts";

export function isStaleRevisionError(
  error: unknown,
): error is AgentIntentHttpError & { readonly status: 409; readonly type: "stale_revision" } {
  return (
    error instanceof AgentIntentHttpError && error.status === 409 && error.type === "stale_revision"
  );
}

export type ListReviewerIntentsQuery = ListAgentIntentsQuery & { agentPubkey?: string };

export type AgentIntentStats = { total: number; approved: number; rejected: number };

export type AgentIntentSwapCraftParameters = {
  recipient: string;
  data: string;
  /** The native value the call carries, in the smallest unit. */
  amount: bigint;
  gasLimit: bigint;
};

export type AgentIntentCraft = {
  /** The unsigned transaction to sign as it is: 0x-hex on EVM, a base64 wire transaction on Solana. */
  rawTransaction: string;
  revision: number;
  details?: Record<string, unknown>;
};

export type AgentIntentSignatureSubmission = {
  /** Lowercase hex. EVM: `0x` + r‖s‖v (65 bytes, v `1b` or `1c`). Solana: the 64 bytes, without `0x`. */
  signature: string;
  revision: number;
};

export type AgentIntentSignatureReceipt = { transactionId: string };

export type AgentProfileFields = {
  name: string;
  description: string;
  source: string;
  iconRef?: string;
};

export type AgentProfileUpdate = Partial<AgentProfileFields>;

export type AgentProfileRecord = {
  agentPubkey: string;
  profile: AgentProfileFields;
  createdAt: string;
  updatedAt: string;
};

export type AgentIntentReviewerClient = {
  listIntents(query?: ListReviewerIntentsQuery): Promise<AgentIntentPage>;
  getIntent(intentId: string): Promise<AgentIntentRecord>;
  getIntentStats(query?: { agentPubkey?: string }): Promise<AgentIntentStats>;
  craftIntent(intentId: string, swap?: AgentIntentSwapCraftParameters): Promise<AgentIntentCraft>;
  submitSignature(
    intentId: string,
    submission: AgentIntentSignatureSubmission,
  ): Promise<AgentIntentSignatureReceipt>;
  rejectIntent(intentId: string): Promise<void>;
  listAgentProfiles(): Promise<AgentProfileRecord[]>;
  getAgentProfile(agentPubkey: string): Promise<AgentProfileRecord | undefined>;
  createAgentProfile(agentPubkey: string, profile: AgentProfileFields): Promise<void>;
  updateAgentProfile(agentPubkey: string, update: AgentProfileUpdate): Promise<void>;
  deleteAgentProfile(agentPubkey: string): Promise<void>;
};

export function createAgentIntentReviewerClient(input: {
  bffBaseUrl: string;
  tokenProvider: AccessTokenProvider;
  fetch?: typeof globalThis.fetch;
}): AgentIntentReviewerClient {
  const baseUrl = withTrailingSlash(input.bffBaseUrl);
  const intents = new URL("v1/intents", baseUrl);
  const profiles = new URL("v1/agent-profiles", baseUrl);
  const { request, requestOk } = createBffRequester(
    input.fetch ?? globalThis.fetch,
    input.tokenProvider,
  );
  const json = (value: unknown) => ({ body: JSON.stringify(value) });

  const intentStep = (intentId: string, step: string): URL =>
    new URL(step, withTrailingSlash(intentUrl(intents, intentId).href));
  const profileUrl = (agentPubkey: string): URL =>
    pathSegmentUrl(profiles, agentPubkey, "agent public key");

  // Methods are async so that an invalid argument rejects the promise instead of throwing.
  return {
    listIntents: async (query = {}) => {
      const { response, body } = await request(intentListUrl(intents, query), "GET");
      if (!response.ok) throw httpError(response, body);
      return parseAgentIntentPage(body, response.headers.get("X-Ledger-Next"));
    },
    getIntent: async (intentId) =>
      parseAgentIntentRecord(await requestOk(intentUrl(intents, intentId), "GET")),
    getIntentStats: async (query = {}) => {
      if (query.agentPubkey === "") throw new AgentIntentSdkError("agentPubkey must not be empty.");
      const url = new URL("v1/intents/stats", baseUrl);
      if (query.agentPubkey !== undefined) url.searchParams.set("agentPubkey", query.agentPubkey);
      return parseStats(await requestOk(url, "GET"));
    },
    craftIntent: async (intentId, swap) => {
      const url = intentStep(intentId, "craft");
      const options = swap === undefined ? undefined : json(swapCraftBody(swap));
      return parseCraft(await requestOk(url, "POST", options));
    },
    submitSignature: async (intentId, submission) => {
      if (!isSignature(submission.signature)) {
        throw new AgentIntentSdkError(
          "The signature must be lowercase hex: 0x + r‖s‖v with v 1b or 1c (EVM), or 64 bytes without 0x (Solana).",
        );
      }
      if (!Number.isSafeInteger(submission.revision) || submission.revision < 1) {
        throw new AgentIntentSdkError(`Invalid craft revision: ${String(submission.revision)}.`);
      }
      const url = intentStep(intentId, "signature");
      const { response, body } = await request(
        url,
        "POST",
        json({ signature: submission.signature, revision: submission.revision }),
      );
      if (!response.ok) throw httpError(response, body);
      const receipt = readReceipt(body);
      if (receipt === undefined) {
        // After a 2xx the BFF holds the signature, so the error keeps the status.
        throw new AgentIntentHttpError(
          "BFF returned a signature receipt with an unexpected shape.",
          response.status,
        );
      }
      return receipt;
    },
    rejectIntent: async (intentId) => {
      await requestOk(intentStep(intentId, "reject"), "POST");
    },
    listAgentProfiles: async () => parseProfiles(await requestOk(profiles, "GET")),
    getAgentProfile: async (agentPubkey) => {
      const { response, body } = await request(profileUrl(agentPubkey), "GET");
      if (response.status === 404 && isMissingProfileBody(body)) return undefined;
      if (!response.ok) throw httpError(response, body);
      return parseProfile(body);
    },
    createAgentProfile: async (agentPubkey, profile) => {
      await requestOk(profileUrl(agentPubkey), "POST", json(profile));
    },
    updateAgentProfile: async (agentPubkey, update) => {
      if (Object.values(update).every((value) => value === undefined)) {
        throw new AgentIntentSdkError("A profile update needs at least one field.");
      }
      await requestOk(profileUrl(agentPubkey), "PATCH", json(update));
    },
    deleteAgentProfile: async (agentPubkey) => {
      await requestOk(profileUrl(agentPubkey), "DELETE");
    },
  };
}

function swapCraftBody(swap: AgentIntentSwapCraftParameters): Record<string, string> {
  if (!isRecord(swap) || !isNonEmptyString(swap.recipient) || !isNonEmptyString(swap.data)) {
    throw new AgentIntentSdkError("A swap craft needs the router address and its calldata.");
  }
  if (typeof swap.amount !== "bigint" || swap.amount < 0n) {
    throw new AgentIntentSdkError("A swap craft amount must be a non-negative bigint.");
  }
  if (typeof swap.gasLimit !== "bigint" || swap.gasLimit <= 0n) {
    throw new AgentIntentSdkError("A swap craft gas limit must be a positive bigint.");
  }
  // Decimal strings, which the BFF reads like numbers: wei go past what a JSON number holds exactly.
  return {
    recipient: swap.recipient,
    data: swap.data,
    amount: swap.amount.toString(),
    gasLimit: swap.gasLimit.toString(),
  };
}

// The BFF combines and broadcasts whatever non-empty string it gets: a wrong v can fail the intent.
const EVM_SIGNATURE = /^0x[0-9a-f]{128}(?:1b|1c)$/;
const SOLANA_SIGNATURE = /^[0-9a-f]{128}$/;

function isSignature(value: unknown): value is string {
  return typeof value === "string" && (EVM_SIGNATURE.test(value) || SOLANA_SIGNATURE.test(value));
}

// The missing-profile 404 has no `type` until BACK-13655: only this message (error.scala) tells it apart.
const MISSING_PROFILE_MESSAGE = "Agent profile not found.";

function isMissingProfileBody(body: string): boolean {
  try {
    const parsed: unknown = JSON.parse(body);
    return isRecord(parsed) && parsed.message === MISSING_PROFILE_MESSAGE;
  } catch {
    return false;
  }
}

function parseStats(body: string): AgentIntentStats {
  const stats = parseJson(body, "intent counts");
  if (!isAgentIntentStats(stats)) {
    throw new AgentIntentSdkError("BFF returned intent counts with an unexpected shape.");
  }
  return stats;
}

function parseCraft(body: string): AgentIntentCraft {
  const craft = parseJson(body, "a crafted transaction");
  if (!isAgentIntentCraft(craft)) {
    throw new AgentIntentSdkError("BFF returned a crafted transaction with an unexpected shape.");
  }
  return craft;
}

function readReceipt(body: string): AgentIntentSignatureReceipt | undefined {
  let receipt: unknown;
  try {
    receipt = JSON.parse(body);
  } catch {
    return undefined;
  }
  return isRecord(receipt) && isNonEmptyString(receipt.transactionId)
    ? { transactionId: receipt.transactionId }
    : undefined;
}

function isAgentIntentStats(value: unknown): value is AgentIntentStats {
  return (
    isRecord(value) && isCount(value.total) && isCount(value.approved) && isCount(value.rejected)
  );
}

const EVM_RAW_TRANSACTION = /^0x(?:[0-9a-fA-F]{2})+$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function isAgentIntentCraft(value: unknown): value is AgentIntentCraft {
  return (
    isRecord(value) &&
    isNonEmptyString(value.rawTransaction) &&
    // A Solana wire transaction in base64 can't start with "0x": its first byte would be 0xD3.
    (value.rawTransaction.startsWith("0x")
      ? EVM_RAW_TRANSACTION.test(value.rawTransaction)
      : BASE64.test(value.rawTransaction)) &&
    isCount(value.revision) &&
    value.revision >= 1 &&
    (value.details === undefined || isRecord(value.details))
  );
}

function parseProfiles(body: string): AgentProfileRecord[] {
  const profiles = parseJson(body, "agent profiles");
  if (!Array.isArray(profiles) || !profiles.every(isAgentProfileRecord)) {
    throw new AgentIntentSdkError("BFF returned agent profiles with an unexpected shape.");
  }
  return profiles;
}

function parseProfile(body: string): AgentProfileRecord {
  const profile = parseJson(body, "an agent profile");
  if (!isAgentProfileRecord(profile)) {
    throw new AgentIntentSdkError("BFF returned an agent profile with an unexpected shape.");
  }
  return profile;
}

function isAgentProfileRecord(value: unknown): value is AgentProfileRecord {
  return (
    isRecord(value) &&
    isNonEmptyString(value.agentPubkey) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    isRecord(value.profile) &&
    typeof value.profile.name === "string" &&
    typeof value.profile.description === "string" &&
    typeof value.profile.source === "string" &&
    (value.profile.iconRef === undefined || typeof value.profile.iconRef === "string")
  );
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
