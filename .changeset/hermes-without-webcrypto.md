---
"@ledgerhq/agent-intent-sdk": patch
---

The SDK no longer uses WebCrypto `crypto.subtle`, which Hermes lacks, and resolves through `require` as well as `import`; encrypted payloads and PKCE values are unchanged.
