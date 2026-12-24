# Calling the /v2 serve endpoints Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development or superpowers:executing-plans, task by task. Steps use checkbox (`- [ ]`) syntax.

**Status:** draft for review, 2026-12-24. No code yet.

**Goal:** One minor release whose client calls `get-onboarding-steps-v2` and `get-paywalls-v2`, sends the host's `roca_id`, and passes on which A/B split and revision a device was served.

**Architecture:** The version lives in the endpoint, so builds already released keep calling the current endpoints. The server decides, per project, whether v2 bucketing applies, and answers `apiVersion`. The SDK makes no bucketing decision.

**Depends on:** both v2 endpoints live in production, and the `rocalytics-sdk` release that adds the presentation fields (its `PaywallPresentationInfo` is copied here).

## Global Constraints

- A host that upgrades and changes nothing else keeps the same arms. `X-Assignment-Id` is still sent, exactly as today.
- Every new field is optional in the types. A cached payload from an older version has none of them.
- Ids travel in headers, never in the query string, because URLs are logged.
- No fallback from v2 to v1 when a request fails. The existing order stays: cache, then `fallbackOnboarding`. A silent fallback would put one person in two arms.
- `packages/*` are released in lockstep. Gate: `npm run check`.

## Wire contract

| | |
|---|---|
| Endpoints | `${baseUrl}/get-onboarding-steps-v2`, `${baseUrl}/get-paywalls-v2`, same query string as today |
| New request header | `X-Roca-Id`, optional, at most 128 characters |
| New on onboarding `metadata` | `apiVersion`, `splitId`, `splitRevision`, `assignment` |
| New on catalog `metadata` | `apiVersion` |
| New on each `Paywall` | `splitId`, `splitRevision`, `assignment` |

`apiVersion` is `"1"`, `"2_dual"` or `"2"`; absent means `"1"`. `assignment` is `split` (drawn, counts as exposed), `single` (nothing was drawn) or `no_id` (a split, but no `roca_id`, so Control).

## Task 1: `rocaId` option

**Files:** `packages/onboarding/src/rocaId.ts` (new), `src/types.ts`, `src/OnboardingStudioClient.ts`, `src/userProperties/reserved.ts`, `src/__tests__/rocaId.test.ts`.

**Produces:** `rocaId?: string | (() => string | null | undefined | Promise<string | null | undefined>)`.

- [ ] Same rules as `assignmentId`'s getter: called on every request, capped at 2 s, never throws. A failure sends no header.
- [ ] Unlike `assignmentId`, there is no generated default. No value means no header.
- [ ] In `writeIdentity`, resolve both ids with `Promise.all`, so two slow getters cost 2 s and not 4. Both stay inside `withTimeout`.
- [ ] Trim. Send nothing for a blank value or one over 128 characters, with one warning in dev.
- [ ] Add `rocaId` to `RESERVED_USER_PROPERTY_KEYS`, and delete it from the query string as `assignmentId` is.
- [ ] Never print the value.

The usual value is `() => client.ready.then(() => client.rocaId)` from `@rocapine/rocalytics-sdk`: the id is created on the device, so it exists on first launch without a network call.

## Task 2: Call v2

**Files:** `src/OnboardingStudioClient.ts`, `src/__tests__/v2Endpoints.test.ts`, existing URL assertions, `packages/onboarding-devtools` if it reads either URL.

- [ ] Replace the two paths. `baseUrl` keeps its meaning.
- [ ] Test: with no `rocaId`, the request differs from the previous release's by the path only.
- [ ] A host with a custom `baseUrl` must serve the v2 paths. Say so in the changelog.

## Task 3: Types and cache

**Files:** `src/types.ts` (`OnboardingMetadata`), `src/paywalls/types.ts` (`Paywall`, `PaywallCatalog`), tests.

- [ ] Add the fields as optional and nullable, documented like `variantKey`: `null` and absent mean the same.
- [ ] **Keep the cache keys.** A payload cached by the previous version is still valid; it simply has no split fields. New keys would make every updated app start cold, and offline users would see the bundled onboarding.
- [ ] `fallbackOnboarding` carries no split field, so it is never counted.
- [ ] Test: a payload saved by 1.81.0 is read, shown, and reports no split.

## Task 4: Pass the split to the trackers

**Files:** `src/paywalls/observer.ts`, `src/paywalls/customScreens.ts`, `packages/onboarding-ui/src/UI/Paywall/PaywallHost.tsx`, `packages/onboarding-ui/src/UI/Pages/Paywall/Renderer.tsx`, tests.

- [ ] `PaywallPresentationInfo` gains optional `splitId`, `splitRevision`, `assignment`, copied word for word from `rocalytics-sdk`. Change it there first.
- [ ] `buildPresentationInfo` fills them only when the server sent an `assignment`. Independent of `variantKey`: `servedArm` returns early without one.
- [ ] The values come from the catalog entry being shown, not from a later refetch.
- [ ] Give custom screens the same fields on `paywall`, next to `variantKey` and `deploymentId`.
- [ ] Onboarding: the host starts its run from `metadata`, so types and docs are enough.
- [ ] Test both surfaces: a presented paywall and an inline `Paywall` step.

## Task 5: Docs, skills, release

**Files:** `openapi.yaml`, `website/docs/api-reference.mdx`, `claude-plugin/skills/{setup-headless-sdk,setup-paywalls}/SKILL.md`, the changelogs, `example/`.

- [ ] Document the endpoints, the header and the fields.
- [ ] The setup skills pass `rocaId` when the app uses `@rocapine/rocalytics-sdk`, and pass the metadata's split fields to its onboarding tracker.
- [ ] Changelog: what changes for a host that does nothing (nothing), and what `rocaId` turns on.
- [ ] Minor version in lockstep. Merging to `main` publishes to npm, so the release PR waits until both endpoints answer in production.

## Test matrix

| Host | Server says | Expected |
|---|---|---|
| Upgraded, no `rocaId` | `apiVersion: "1"` | Same arm as before the upgrade |
| Upgraded, no `rocaId` | `assignment: "no_id"` | Control, not counted |
| Upgraded, `rocaId` | `assignment: "split"` | Arm, split and revision reach the observer |
| `rocaId` getter hangs | any | Request leaves after 2 s without the header |
| Offline, cached by 1.81.0 | nothing | Cached content, no split reported |
| Offline, no cache | nothing | `fallbackOnboarding`, no split reported |

## Not here

Drawing on the device, removing the v1 endpoints, tracking changes beyond the fields above.
