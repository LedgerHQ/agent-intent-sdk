import { describe, expect, it } from "vitest";
import {
  encodeAgentMemberName,
  encodeBrowserMemberName,
  isAgentMember,
  normalizeAgentKey,
} from "./agentMembers.ts";
import { AgentIntentSdkError } from "./bytes.ts";

// LKRP's Permissions.MEMBER, Permissions.KEY_READER and Permissions.KEY_CREATOR.
const MEMBER = 0;
const KEY_READER = 0x01;
const KEY_CREATOR = 0x02;

describe("Trustchain member names", () => {
  it("encodes browser names containing Unicode, colons, and percent characters", () => {
    expect(encodeBrowserMemberName("Quentin's Ledger: 100% 🔐")).toBe(
      "agent-intent:v1:browser:Quentin's%20Ledger%3A%20100%25%20%F0%9F%94%90",
    );
  });

  it("uses the plain agent display name without a prefix or version", () => {
    expect(encodeAgentMemberName("Épargne: 50% 🤖")).toBe("Épargne: 50% 🤖");
  });

  it("rejects empty and over-long encoder inputs", () => {
    expect(() => encodeBrowserMemberName(" ")).toThrow(AgentIntentSdkError);
    expect(() => encodeAgentMemberName("")).toThrow(AgentIntentSdkError);
    expect(() => encodeAgentMemberName("a".repeat(81))).toThrow(AgentIntentSdkError);
    expect(encodeAgentMemberName("a".repeat(80))).toHaveLength(80);
  });

  it("counts the name limit in UTF-16 units, so 41 emoji are over it", () => {
    expect(() => encodeAgentMemberName("🤖".repeat(41))).toThrow("at most 80 UTF-16 code units");
  });

  it.each([
    ["agent", encodeAgentMemberName],
    ["browser", encodeBrowserMemberName],
  ])("rejects an %s name cut in the middle of an emoji", (_, encode) => {
    const cut = `${"a".repeat(79)}🤖`.slice(0, 80);

    expect(() => encode(cut)).toThrow("must be well-formed Unicode");
    expect(() => encode(cut)).toThrow(AgentIntentSdkError);
  });

  it("rejects a lone low surrogate before other text", () => {
    expect(() => encodeAgentMemberName("\uDC00a")).toThrow("must be well-formed Unicode");
  });

  it("accepts member names of 100 UTF-8 bytes, the most the Ledger Sync app stores", () => {
    const agentName = `${"中".repeat(33)}a`;
    // 24 bytes of prefix, then 9 per percent-encoded "中" and 1 per "a": 100.
    const browserName = `${"中".repeat(8)}${"a".repeat(4)}`;
    const browserMemberName = encodeBrowserMemberName(browserName);

    expect(new TextEncoder().encode(agentName)).toHaveLength(100);
    expect(encodeAgentMemberName(agentName)).toBe(agentName);
    expect(browserMemberName).toBe(`agent-intent:v1:browser:${encodeURIComponent(browserName)}`);
    expect(new TextEncoder().encode(browserMemberName)).toHaveLength(100);
  });

  it.each([
    ["an agent name of 101 UTF-8 bytes", () => encodeAgentMemberName(`${"中".repeat(33)}ab`)],
    // 24 bytes of prefix, then 9 per percent-encoded "中" and 1 per "a": 101.
    [
      "a browser name whose encoding takes 101 bytes",
      () => encodeBrowserMemberName(`${"中".repeat(8)}${"a".repeat(5)}`),
    ],
  ])("rejects %s", (_, encode) => {
    expect(encode).toThrow("at most 100 bytes in UTF-8");
    expect(encode).toThrow(AgentIntentSdkError);
  });

  it("classifies identify-only members independently of their stored name", () => {
    const valid = { id: "agent", name: encodeAgentMemberName("Buyer"), permissions: MEMBER };

    const legacy = { ...valid, name: "legacy encoded value" };
    const keyReader = { ...valid, permissions: KEY_READER };
    const keyCreator = { ...valid, permissions: KEY_CREATOR };

    expect(isAgentMember(valid)).toBe(true);
    expect(isAgentMember(legacy)).toBe(true);
    expect(isAgentMember(keyReader)).toBe(false);
    expect(isAgentMember(keyCreator)).toBe(false);
  });

  it("normalizes an agent key to lowercase", () => {
    expect(normalizeAgentKey("02AbCd")).toBe("02abcd");
  });
});
