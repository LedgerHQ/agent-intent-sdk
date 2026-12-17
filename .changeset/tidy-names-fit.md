---
"@ledgerhq/agent-intent-sdk": patch
---

Cap trustchain member names at 100 UTF-8 bytes (was 212), the most the Ledger Sync app stores, so `encodeAgentMemberName` and `encodeBrowserMemberName` refuse a name too long for a Ledger device.
