# Changelog

## 0.1.1 - 2026-12-08

- Sign-in: browser PKCE flow that matches the Vibe client, reported as a subscription.
- Sign-in: stop at the server's `expires_at`, poll every 3s, give up after 3 failures.
- Sign-in: `expired`/`denied`/`error` are final, never retried as transport errors.
- Version: latest Vibe CLI version from PyPI, pinned to 3.2.1 when the lookup fails.
- Requests: Vibe identity through `ClientIdentity`, plus the client's request metadata.
- Models: compact where Vibe compacts (400k), not at the model's full window.
- Development: `NOTICE`, `typecheck` script and a CI workflow.

## 0.1.0 - 2026-11-30

- Initial public release.
