---
"@ledgerhq/agent-intent-sdk": minor
---

Add `AGENT_INTENT_LEDGER_WALLET_URL` (`ledgerwallet://agent-intent/`) and an `appUrl` option to `createAgentIntentClient`, so enrollment, recovery and intent links can open Ledger Wallet instead of the Agent Intent web app; `buildAgentSetupPrompt` names Ledger Wallet for it. `createAgentEnrollmentUrl` and `createAgentRecoveryUrl` now throw for a base that is neither an http(s) URL without credentials nor that one.
