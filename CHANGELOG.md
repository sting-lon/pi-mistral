# Changelog

## Unreleased

- Models: the Vibe catalog is the source of truth. Every model it serves is registered,
  including models Pi's builtin catalog does not know yet (Mistral 5 Flash and Nano).
  A catalog model with no builtin definition is built from its catalog entry: `label` as
  name, `max_context_length` and `auto_compact_threshold` as window, `parameters.reasoning`
  as thinking levels, `capabilities.vision` as image input. Cost stays zero and output is
  capped at 65 536 tokens until Pi ships a definition.
- Models: builtin definitions are resolved by catalog id or alias, so `mistral-large-4`
  still maps to `mistral-large-4-0` and keeps its cost and output limit.
- Models: read the OAuth access token in the catalog request. `fetchModels` only read
  `api_key` credentials, so with the Vibe browser sign-in the catalog refresh always
  returned an empty list.

## 0.1.3 - 2026-12-10

- Images: a request carries at most 8 images, the number Mistral documents and the
  number Vibe accepts per message. The newest images are kept and the older ones
  become `[Image]`, so a session that accumulates screenshots or `read` images no
  longer fails every turn with `Total number of images exceeds the maximum
allowed` — and compaction, which sends the same history, no longer fails with
  it either.
- Attribution: the request `metadata` now matches Vibe's `build_request_metadata`
  field for field and in the same order — `agent_entrypoint`, `agent_version`,
  `client_name`, `client_version`, `os`, `arch`, `os_version`, `version`,
  `terminal_emulator`, `session_id`, `user_plan`, `call_type`, `call_source`,
  `host_kind`. `arch` follows `platform.machine().lower()`, so Windows reports
  `amd64` and Linux `x86_64`. The fabricated `message_id` is gone: Vibe sends the
  client's own message id and omits the field when it has none.
- Models: the catalog's `parameters.temperature` is applied when it is set, and
  `parameters.reasoning` becomes the model's thinking levels, so `--thinking`
  sends `reasoning_effort` the way Vibe does.
- Version: the CLI version reported to Mistral is pinned to 3.2.2 when PyPI is
  unreachable.

## 0.1.2 - 2026-12-08

- Models: read the account's `vibe-code` catalog from the server, so context windows,
  compaction points, reasoning levels and vision match Vibe instead of Pi's static catalog.
- Requests: always send `temperature` and `parallel_tool_calls`, as the reference client does.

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

