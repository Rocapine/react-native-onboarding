---
name: setup-headless-sdk
description: Installs and wires the `@rocapine/react-native-onboarding` headless SDK in an Expo or React Native app — constructs the `OnboardingStudioClient`, mounts `OnboardingProvider`, and consumes the flow with `useOnboardingStart` / `useOnboardingStep`. Use when the user wants to add the Rocapine onboarding data layer to their app, asks "set up the onboarding SDK", "install rocapine headless", "connect to onboarding studio", or "why is my onboarding not loading".
allowed-tools: Read, Write, Edit, Bash, Glob, Grep
argument-hint: [project-id?]
---

# Setup Headless SDK

Install `@rocapine/react-native-onboarding`, construct a client, mount `OnboardingProvider`, and read the flow with the onboarding hooks.

## When invoked

1. **Inspect target app first** — run the probe from `../onboarding-best-practices/references/inspect-target-app.md`. Capture entry point, existing theme system, font loading mechanism, env-var convention, error-boundary library in use. Tailor every step below to those findings.
2. **Run `check-sdk-version` skill** if the SDK is already installed — if mismatched, propose an upgrade and wait for the user's decision. Refusal is fine; carry on with whatever's installed.
3. Verify the target is an Expo/RN app: `package.json` contains `expo` or `react-native`.
4. If the SDK is already installed, jump to the wiring step.

## Install

```bash
npx expo install @rocapine/react-native-onboarding
```

Use `npx expo install`, not `npm install`, so Expo resolves a version compatible with the app's React Native. The package is public on npm, so no registry setup or token is needed. A `401` or `403` on `@rocapine/*` means an `.npmrc` sends a token the public registry refuses for this scope: check the project's and the user's `.npmrc` first.

**Do not install `@tanstack/react-query` or `@react-native-async-storage/async-storage`.** They're regular dependencies of the package, not peer deps — they come along, and `OnboardingProvider` mounts its own `QueryClientProvider` internally. The host neither installs nor configures React Query.

Required peers: `react`, `react-native` (already present in any RN app). Everything else is an **optional** peer, installed only if you use it:

| Optional peer | Needed for |
|---|---|
| `expo-application` | reporting the app's version and build on every request without passing them |
| `expo-font` | loading locally bundled font files |
| `expo-image` | WebP/AVIF decode + asset preloading |
| `expo-router` | the default navigation adapter (back button + per-step focus effect) |

Non-expo-router apps install nothing extra and inject an adapter instead — see the `setup-ui-sdk` skill's **Back navigation** section.

**Install `expo-application` unless the app passes `appVersion` and `build` itself.** From SDK 1.77.0 the SDK reads both from it. With neither source, requests carry no app version or build, and audience rules on them evaluate against a missing value: equality and range rules never match, while negated rules (`!=`, `!`) do. On an SDK older than 1.77.0, upgrade; if you cannot, pass `Application.nativeApplicationVersion` and `Application.nativeBuildVersion` from `expo-application`, never a literal.

```sh
npx expo install expo-application
```

## Configure the SDK

On **1.74.0+** call `OnboardingStudio.init` **once at module scope**, not inside a component — the providers read it during render, so it must run before the first one:

```tsx
import { OnboardingStudio } from "@rocapine/react-native-onboarding";

OnboardingStudio.init({
  projectId: process.env.EXPO_PUBLIC_ROCAPINE_PROJECT_ID!,
  isSandbox: __DEV__,        // preview unpublished draft steps
  timeout: 10000,
  userProperties: { plan: "free" },   // optional; see User properties below
});
```

`init` returns the client it built, for `clearCache()` — or use `OnboardingStudio.getClient()` later. Calling it twice with the same config is a silent no-op (Fast Refresh re-runs module scope); a *changed* config replaces the client and warns.

**Before 1.74.0, or if you prefer an explicit client**, construct one and pass it as a `client` prop — an explicit prop always wins over `init`:

```tsx
import { OnboardingStudioClient } from "@rocapine/react-native-onboarding";

const client = new OnboardingStudioClient(projectId, { isSandbox: __DEV__ });
```

Every option below is accepted by both forms. `OnboardingStudioClientOptions` — all optional:

- `appVersion`, `build` — read from `expo-application` when installed (SDK 1.77.0+); pass them only to override. Do not hard-code them: a fixed value hides the version users actually run. `environment` — free text, defaults to sandbox / development / production. All sent as targeting params, together with `sdkVersion`.
- `isSandbox` — serves the draft instead of the published deployment. Also always fetches fresh (ignores `cacheKey`).
- `baseUrl` — override the edge-function origin.
- `fallbackOnboarding` — an `Onboarding` object served if the fetch fails. `onboardingExample` is exported from the package for this.
- `assignmentId` — the stable per-person id the server uses to keep someone in the same variant. A string, or a getter (sync or async) called on **every** request. Omitted, or `undefined` / `null` / `""`, falls back to an installation UUID the SDK generates once and stores in AsyncStorage under `rocapine-assignment-id`. Requires SDK 1.78.0 or later. See **Assignment id and consent** below.
- `rocaId` — the Rocalytics id of the install, sent as `X-Roca-Id`; the id a v2 A/B split is drawn on. A string, or a getter called on every request. No generated default: without it a v2 split serves its Control and does not count the person. With `@rocapine/rocalytics-sdk`, pass `() => client.flagContext().then(() => client.rocaId)`, not `client.ready`: it resolves as soon as the id is known; `ready` also waits for the client's first network calls, which can take longer than 2 s on a new install. Keep `assignmentId` as it is: splits started on version 1 still use it. Requires SDK 1.82.0 or later.
- `timeout` — end-to-end budget in ms per request: resolving the request identity (including the `assignmentId` getter) **and** the fetch. On expiry `getSteps` serves `fallbackOnboarding` if set, otherwise rejects with `Error("timeout")`.
- `cacheKey` — pins the payload. With a `cacheKey` the onboarding is persisted under `rocapine-onboarding-sdk-{cacheKey}` and served **cache-first with no background revalidation** — the pinned version stays put across launches until you call `client.clearCache()`. Omit for the default key and stale-while-revalidate.

`platform` is not an option — the client reads `Platform.OS` itself. There is no `draft` option; it's `isSandbox`.

### Assignment id and consent

Requires SDK 1.78.0 or later. Every `getSteps` and `getPaywalls` request carries an `assignmentId`, so the server can keep a person in the same onboarding and paywall variant across launches. With no option set the installation UUID is used, and it survives `clearCache()` and `OnboardingStudio.reset()`. To key it on the user instead — RevenueCat's App User ID:

```tsx
import Purchases from "react-native-purchases";

Purchases.configure({ apiKey });   // before the first Rocapine fetch
OnboardingStudio.init({
  projectId,
  assignmentId: () => Purchases.getAppUserID(),
});
```

- **`false` opts out**: nothing is sent, and the installation id is never read, created or written. Only `false` — `null` / `undefined` / `""` fall through to the installation id. To wait for consent: `assignmentId: () => hasConsented() ? undefined : false`.
- **The getter fails closed.** A throw, a rejection, or no answer within 2s sends no id for that request and leaves the stored id untouched.
- **Changing the value** (anonymous → identified on login) can move the person to another variant, once.
- **Consent withdrawn:** call `OnboardingStudio.clearAssignmentId()` (works before `init`) or `client.clearAssignmentId()` — same process-wide effect. It deletes the stored id, and rejects if the removal fails or takes over 2s. It does **not** opt out on its own — the next request mints a new id — so also make the getter return `false`.
- The getter is read per request, so flip consent by changing what it returns. Calling `init` again with only a different getter is a no-op: functions are not part of the config comparison, so the first getter stays.

## Mount the provider

```tsx
import { OnboardingProvider } from "@rocapine/react-native-onboarding";

export default function RootLayout() {
  return (
    <OnboardingProvider
      locale="en"
      fontsFallback={<SplashPlaceholder />}
      onComplete={({ variables, metadata }) => {
        // Terminal branch reached. Navigate away, mark onboarding done, etc.
        router.replace("/(app)");
      }}
    >
      <Stack />
    </OnboardingProvider>
  );
}
```

Every prop `OnboardingProvider` accepts — there are no others:

| Prop | Default | Purpose |
|---|---|---|
| `client` | `OnboardingStudio`'s | optional on 1.74.0+ — omit it and the provider uses the client `init()` built. An explicit one wins. With **neither**, this provider **throws** a message naming both fixes (an onboarding with no client has nothing to render; a host `ErrorBoundary` catches it) |
| `locale` | `"en"` | locale passed to the steps query |
| `customAudienceParams` | `{}` | **static** targeting params for audience matching — build-time facts fixed at mount. Anything that changes at runtime belongs in `OnboardingStudio` (below), which merges over this and wins per key |
| `customActions` | `{}` | named handlers invokable from a ComposableScreen `{ type: "custom" }` Button action |
| `fontsFallback` | `null` | rendered while the payload is fetched **and** remote fonts download |
| `navigation` | expo-router adapter | injectable navigation adapter; must be a stable module-scope reference |
| `onComplete` | — | fired by `completeOnboarding()` with `{ variables, metadata }` |

There is **no** `projectId`, `platform`, `appVersion`, `draft`, `theme`, `lightTheme`, `darkTheme` or `initialColorScheme` prop. Project config lives on `OnboardingStudio.init` (or the client); theming lives on the UI SDK's `ThemeProvider` (see `customize-onboarding-theme`).

**Set `fontsFallback` whenever the onboarding uses Studio-served fonts** — the gate renders `null` during fetch + font download, so without it the user sees a blank frame.

### User properties (audience targeting)

Requires **1.74.0 or later**. Which onboarding a user gets is decided by the project's audience waterfall, evaluated against a `key: value` property map. Set it up whenever the project has more than one audience — otherwise every user matches the catch-all.

```typescript
import { OnboardingStudio } from "@rocapine/react-native-onboarding";

// A module-level object: call this from a login handler or analytics service.
OnboardingStudio.setUserProperty("plan", "free");
OnboardingStudio.setUserProperties({ daysSinceInstall: 3 });
OnboardingStudio.reset();  // forget the user, on logout
```

- `setUserProperties` **merges** (so auth and analytics don't clobber each other); a `null` value deletes a key.
- Values are `string | number | boolean`, and reach filters as strings — a filter comparing against a number coerces fine, one comparing against a string is lexicographic (`"10" > "9"` is false).
- **Persisted and hydrated before the first fetch**, so a returning user is targeted correctly on the first launch-frame with no host code. A first-ever install has nothing to hydrate — seed it in `init` (`init({ projectId, userProperties: { plan: "free" } })`), which runs before anything renders, and even that launch is targeted correctly.
- **A change applies to the NEXT serve, never retroactively.** The onboarding is served once, when `OnboardingProvider` mounts, and that payload is frozen for the presentation: a `setUserProperty` (or a `customAudienceParams` change) during the flow does not refetch, re-key, swap the onboarding or blank the screen — it is picked up on the next mount or launch. Write a property the moment you compute it, even mid-onboarding — but anything **this** serve must target on has to be set before the provider mounts; a property that resolves asynchronously during startup and lands after mount targets the next serve, with no error. `reset()` follows the same rule. A paywall is served at `register`/`present`, so it follows the store until that call. To re-serve an onboarding with the current properties, remount the provider (a `key`) — a full teardown, so at a flow boundary.
- Refused names, because the SDK puts them on the querystring itself: `projectId`, `platform`, `appVersion`, `build`, `sdkVersion`, `environment`, `draft`, `locale`, `omitNulls`, `moment`, `now`. `assignmentId` is refused too: the SDK sends it as the `X-Assignment-Id` header and never on the URL, so no audience rule can read it. `rocaId` is refused the same way (`X-Roca-Id`, SDK 1.82.0 or later). `appleReview` is refused too: the server sets it on every request and overwrites any value sent.
- The provider holds its query until hydration completes, which is one AsyncStorage read. Set `fontsFallback` and that frame is covered.

**Wire `onComplete`.** The terminal branch calls `completeOnboarding()`; if no handler is set the SDK logs a warning and nothing advances, leaving the user stranded on the last screen.

## Consume the flow

Three hooks, three jobs. Note the hook is `useOnboardingStep` — there is no `useOnboardingQuestions`.

**Entry route** — resolve where the flow starts (honors `configuration.startStepId`, else step 1):

```tsx
import { useOnboardingStart } from "@rocapine/react-native-onboarding";

const { startStepNumber } = useOnboardingStart();
router.push(`/onboarding/${startStepNumber}`);
```

**Step route** — `stepNumber` is **1-indexed**:

```tsx
import {
  useOnboardingStep,
  resolveNextStepNumber,
  OnboardingProgressContext,
} from "@rocapine/react-native-onboarding";

const { step, steps, completeOnboarding } = useOnboardingStep({ stepNumber });
const { setVariable, getVariables } = useContext(OnboardingProgressContext);

const onContinue = (value?: any) => {
  const nextNumber = resolveNextStepNumber(step, getVariables(), steps);
  if (nextNumber === null) completeOnboarding();   // terminal branch
  else router.push(`/onboarding/${nextNumber}`);
};
```

`useOnboardingStep` returns `{ step, isLastStep, stepsLength, onboardingMetadata, steps, completeOnboarding }`. **Branch on `resolveNextStepNumber(...) === null`, not on `isLastStep`** — `isLastStep` is positional and not branch-aware, so it's wrong for any flow with branches or an `__END__` sentinel.

**Which variant was served** — requires SDK 1.78.0 or later. `onboardingMetadata` (and `onComplete`'s `metadata`) carries `variantKey?: string | null` and `deploymentId?: number | null`. The parent onboarding reports `variantKey: "main"`, exported as `MAIN_VARIANT_KEY`; any other value names a variant. `null` and absent mean the same thing (no variant information, e.g. an older server), so normalize once: `metadata.variantKey ?? undefined`. `deploymentId` is `null` on a sandbox draft. To tag Rocalytics onboarding runs with it, pass it to rocalytics-sdk's `start({ studio: { variantKey: metadata.variantKey } })` alongside the studio ids already passed — that field needs rocalytics-sdk 0.7.0 or later.

**Which A/B split served it** — requires SDK 1.82.0 or later. The same metadata carries `apiVersion`, `splitId`, `splitRevision` and `assignment` (`"split"` | `"single"` | `"no_id"`), all optional and nullable. Pass them next to `variantKey` in `start({ studio: … })` when the installed rocalytics-sdk's `StudioInput` type has those fields. In a project that uses Studio campaigns, `campaignId` and `campaignRevision` sit next to them (a release after 1.82.0).

**Layout** — progress state for the header:

```tsx
import { useOnboarding } from "@rocapine/react-native-onboarding";

const { progressPercentage, isProgressBarVisible, onboarding } = useOnboarding();
```

## Suspense and errors

`useOnboardingStep` and `useOnboardingStart` use `useSuspenseQuery`, so any route calling them must sit under a `<Suspense fallback={…}>`.

`OnboardingDataGate` **throws** network/parse errors so the host can handle them — wrap in an `ErrorBoundary` (match the app's existing one from the probe). Never swallow them.

## The progress bar is yours to render

`OnboardingProvider` does **not** inject a progress bar. The host renders `<ProgressBar>` from the UI SDK, driven by `useOnboarding()` — typically in the onboarding layout so it persists across step routes. See `setup-ui-sdk`.

## Environment

```
EXPO_PUBLIC_ROCAPINE_PROJECT_ID=...
```

Match the app's env-var convention from the probe.

## Refreshing a pinned payload

With a `cacheKey` set, the payload never revalidates on its own:

```tsx
await client.clearCache();     // drops the persisted entry; next mount refetches
```

To force an in-session refetch as well, invalidate the React Query key `["onboardingQuestions", …]`.

## Verification

Suggest running the `sdk-integration-verifier` agent.

## Don'ts

- Don't pass `projectId` / `platform` / `appVersion` / `draft` to `OnboardingProvider` — they aren't props. Project config goes in the `OnboardingStudioClient` constructor.
- Don't reach for `useOnboardingQuestions` — it doesn't exist. It's `useOnboardingStep({ stepNumber })`.
- Don't install `@tanstack/react-query` or `async-storage` for the headless SDK, and don't add your own `QueryClientProvider` — the provider brings one.
- Don't construct the client inside a component — a new client each render refetches.
- Don't treat `isLastStep` as the end of the flow; use `resolveNextStepNumber(...) === null`.
- Don't catch errors inside `OnboardingDataGate` — they're meant to bubble.
- Don't omit `onComplete` if any branch terminates; the flow silently stalls.
- Don't hardcode `projectId` in source — use env.
- Don't define the `navigation` adapter inline in JSX — it must be a stable reference.
- Don't skip the app probe — provider placement and env conventions depend on app conventions.

## UI SDK note

Steps render through the UI SDK. Run `setup-ui-sdk` next — it covers the required and optional peer deps.
