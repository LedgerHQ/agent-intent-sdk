import { AgentIntentSdkError } from "./bytes.ts";
import { isNonEmptyString, isRecord, parseJson } from "./json.ts";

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

// The missing-profile 404 has no `type` until BACK-13655: only this message (error.scala) tells it apart.
const MISSING_PROFILE_MESSAGE = "Agent profile not found.";

export function isMissingProfileBody(body: string): boolean {
  try {
    const parsed: unknown = JSON.parse(body);
    return isRecord(parsed) && parsed.message === MISSING_PROFILE_MESSAGE;
  } catch {
    return false;
  }
}

export function parseProfiles(body: string): AgentProfileRecord[] {
  const profiles = parseJson(body, "agent profiles");
  if (!Array.isArray(profiles) || !profiles.every(isAgentProfileRecord)) {
    throw new AgentIntentSdkError("BFF returned agent profiles with an unexpected shape.");
  }
  return profiles;
}

export function parseProfile(body: string): AgentProfileRecord {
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
