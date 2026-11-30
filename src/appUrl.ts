import { AgentIntentSdkError } from "./bytes.ts";

export const AGENT_INTENT_LEDGER_WALLET_URL = "ledgerwallet://agent-intent/";

export function agentIntentAppUrl(appUrl: string): URL {
  const url = parseUrl(appUrl);
  if (url?.username || url?.password) {
    throw new AgentIntentSdkError("The Agent Intent app URL must not contain credentials.");
  }
  if (url && (url.protocol === "https:" || url.protocol === "http:" || isLedgerWalletUrl(url))) {
    return url;
  }
  throw new AgentIntentSdkError(
    `The Agent Intent app URL must be http(s) or ${AGENT_INTENT_LEDGER_WALLET_URL}, got "${appUrl}".`,
  );
}

export function isLedgerWalletUrl(url: URL): boolean {
  return (
    url.href === AGENT_INTENT_LEDGER_WALLET_URL || `${url.href}/` === AGENT_INTENT_LEDGER_WALLET_URL
  );
}

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}
