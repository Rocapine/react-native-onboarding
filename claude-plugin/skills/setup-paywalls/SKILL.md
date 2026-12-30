---
name: setup-paywalls
description: Wires Rocapine paywalls into an Expo or React Native app — mounts `PaywallProvider`, picks a billing adapter (RevenueCat, expo-iap, or Stripe Payment Links), hosts the modal with `PaywallHost`, and presents by moment with `usePaywall`. Use when the user wants to show a paywall, asks "set up paywalls", "add the upgrade screen", "wire RevenueCat to the onboarding SDK", "charge through Stripe", or "why does present() do nothing".
allowed-tools: Read, Write, Edit, Bash, Glob, Grep
argument-hint: [project-id?]
---

# Setup Paywalls

Paywalls are a **separate integration from the onboarding flow.** `OnboardingProvider` does not enable them, and a host can ship one without the other. Four pieces, in this order:

1. `PaywallProvider` — wraps the app, fetches the catalog, resolves products
2. a **billing adapter** — how a purchase actually happens
3. `PaywallHost` — renders the presented paywall's element tree
4. `usePaywall().present(moment)` — shows one

## When invoked

1. **Inspect the target app first** — run the probe from `../onboarding-best-practices/references/inspect-target-app.md`. Capture entry point, existing billing library (RevenueCat? expo-iap? none?), and whether `OnboardingProvider` is already mounted.
2. **Run `check-sdk-version`.** Paywall moments and Stripe need **1.70.0 or later**. On an older version `present()` takes a `placement`, not a `moment`, and there is no Stripe support at all — propose the upgrade and wait for the user's decision.
3. If `PaywallProvider` is already mounted, jump to whichever piece is missing.

## Prerequisite: the studio side must exist first

`present("onboarding_end")` resolves `{ status: "error" }` if no **moment** with that key exists in the project, and a moment with no catch-all audience serves nothing to unmatched users. Confirm in the studio (Moments screen) that the moment exists, has an audience whose filters match, and has at least one published paywall variant. A correct client wiring against an empty moment looks identical to a broken wiring.

## Install

```bash
npx expo install @rocapine/react-native-onboarding @rocapine/react-native-onboarding-ui
```

The UI package is required — `PaywallHost` lives there. Both packages are public on npm, so no registry setup or token is needed. A `401` or `403` on `@rocapine/*` means an `.npmrc` sends a token the public registry refuses for this scope: check the project's and the user's `.npmrc` before anything else.

Then install exactly one billing peer, matching the adapter chosen below. Nothing extra for Stripe.

| Adapter | Peer to install |
|---|---|
| `revenueCatProductProvider` | `react-native-purchases` |
| `expoIapProductProvider` | `expo-iap` |
| `superwallProductProvider` (1.81.0+) | `expo-superwall` (Expo SDK 53+). Keeps Superwall as the buyer — see `migrate-from-superwall` |
| `stripeLinkProductProvider` | none |

## Mount `PaywallProvider`

Above everything that might present a paywall — typically the app root, alongside or wrapping `OnboardingProvider`. It fetches the whole catalog **eagerly at mount**, deliberately: a paywall must render the instant the user taps upgrade, so there is no per-moment fetch in the common path.

```tsx
import { PaywallProvider, OnboardingStudio } from "@rocapine/react-native-onboarding";

// Once at module scope — the same configuration the onboarding flow uses.
// See the `setup-headless-sdk` skill for the full options.
OnboardingStudio.init({
  projectId: process.env.EXPO_PUBLIC_ROCAPINE_PROJECT_ID!,
  isSandbox: __DEV__,
});

<PaywallProvider productProvider={provider}>
  <App />
  <PaywallHost />   {/* see "Host the modal" */}
</PaywallProvider>
```

Before 1.74.0, build an `OnboardingStudioClient` and pass it as `client` instead — that still works and wins over `init`.

Props worth knowing:

| Prop | Why |
|---|---|
| `client` | optional on 1.74.0+ — falls back to `OnboardingStudio.init()`'s. With **neither**, this provider **warns and renders children with paywalls inert**; it does not throw, because it wraps the whole app. So "paywalls silently do nothing" has a console line naming the cause — check it first |
| `productProvider` | the store adapter (App Store / Play) |
| `stripeProductProvider` | the Stripe adapter, if any paywall uses `billing: "stripe"` |
| `locale` | overrides the device locale for authored copy |
| `customAudienceParams` | **static** values the studio's audience filters can match on — build-time facts set once at mount. For anything that changes at runtime use `OnboardingStudio` (see below), which merges over this and wins per key |
| `presentAckTimeoutMs` | how long to wait for the host to confirm the paywall appeared. Defaults to 5000. `null` disables the recovery — only pass it if your host genuinely cannot acknowledge. |
| `observer` | optional `PaywallObserver` told about every presentation — `start(info)` on an accepted `present()` (never on an `unknown-moment` / `already-presenting` refusal) and on an inline `Paywall` step that resolves (`surface: "paywall_step"`), then `shown()` at most once and `end(outcome)` exactly once. The SDK sends nothing anywhere itself: this is how a host gets paywall presentations into its own analytics. Matches rocalytics-sdk's `PaywallObserver`, so its paywall tracker can be passed straight in. A throwing observer is logged and ignored — it never changes what `present()` resolves |

**Do not** mount two `PaywallProvider`s. Products are resolved once over the union of every paywall's `products[]` and published through context; a second provider means a second store round-trip and two `purchasing` flags.

## Pick a billing adapter

### Store purchases (the default)

```tsx
import { revenueCatProductProvider } from "@rocapine/react-native-onboarding";
const provider = revenueCatProductProvider();   // uses the installed react-native-purchases
```

or, with no vendor in the path:

```tsx
import { expoIapProductProvider } from "@rocapine/react-native-onboarding";
const provider = expoIapProductProvider(undefined, {
  // Grant a purchase no purchase() call is waiting for, then return true so
  // the transaction is finished. Return false to leave it unfinished: iOS
  // re-delivers it next launch; Play refunds it after 3 days unacknowledged.
  onUnclaimedPurchase: async (purchase) => grantEntitlement(purchase), // your own: true once granted
});
```

**Pass `onUnclaimedPurchase` with `expoIapProductProvider`.** An iOS **Ask to Buy** purchase resolves `purchase()` with `"pending"` (StoreKit answers `.pending` until a parent approves), and the approved transaction arrives later, with no caller waiting. So does a verdict that lands after `purchaseTimeoutMs`, and a Play slow-payment purchase once it clears. `onUnclaimedPurchase` is the only place those can be granted; it also receives launch replays and promoted purchases. Without it, such a purchase is charged and acknowledged but never granted by the paywall flow (the provider warns once).

Both resolve a product ref by platform — `ios` on iOS, `android` on Android — and **silently drop a ref whose id for that platform is missing**. That failure is nearly invisible: the paywall still presents and `isReady` still turns true, but every `product.<key>.*` variable renders empty and `purchase()` fails. If prices are blank, check the studio's product catalog before suspecting the wiring.

### Stripe Payment Links (1.70.0+)

For a paywall the studio marks `billing: "stripe"`. Pass it **alongside** the store adapter, not instead of it — the provider publishes whichever runtime matches the presented paywall.

```tsx
import { stripeLinkProductProvider } from "@rocapine/react-native-onboarding";
import Purchases from "react-native-purchases";

const stripeProvider = stripeLinkProductProvider({
  // MUST be the RevenueCat App User ID — see below.
  clientReferenceId: () => Purchases.appUserID,
  restore: () => storeProvider.restore(),
});

<PaywallProvider
  productProvider={storeProvider}
  stripeProductProvider={stripeProvider}
>
```

Four things about this adapter that are not guessable:

- **It makes no network call.** Listing a Stripe price needs a secret key and nothing in this system holds one, so the price is authored in the studio and travels inline on the product ref. That also means the price can drift from Stripe — nothing reconciles them.
- **`clientReferenceId` must return the RevenueCat App User ID.** It is the key RevenueCat's Stripe webhook matches on, and the only thing tying the payment to the user. It is a getter, not a value, because the id changes on login. `purchase()` **fails closed** if it returns null rather than taking money that can never be attributed — so wire it to a source that resolves *after* `Purchases.configure()`, or your first tap returns an error.
- **`purchase()` resolves `"pending"`, never `"purchased"`.** It opens the Payment Link in the browser; on web this JS context is then destroyed. The entitlement arrives later through RevenueCat, so read entitlement state rather than the purchase result.
- **Pass `restore`.** A Payment Link cannot enumerate past purchases, so without a delegate `restore()` returns an error and a Restore button does nothing. Delegate it to your store adapter.

## Host the modal

`PaywallHost` owns its own full-screen `Modal`, reads which paywall is active itself, and wires the acknowledgement — so mounting it is the whole job. Render it as a **sibling** of your app, inside `PaywallProvider`, never as a child of a screen (navigation would unmount it mid-presentation).

```tsx
import { PaywallHost } from "@rocapine/react-native-onboarding-ui";

<PaywallProvider productProvider={provider}>
  <App />
  <PaywallHost />
</PaywallProvider>
```

That is the whole integration. Its only prop is `customScreens`, and even that is better set on `PaywallProvider` (see below); do **not** hand it `elements`, `complete` or `customActions` — it has no such props and TypeScript will reject them.

### If a paywall renders your own screen

A studio author can set a paywall's Render mode to **Custom screen** instead of an element tree — for a hand-built native paywall the element vocabulary cannot express. Such a paywall names a `customScreenId`, and you register a component under that key:

```tsx
import type { CustomPaywallScreenProps } from "@rocapine/react-native-onboarding-ui";

const NativePaywall = ({ payload, complete, paywall }: CustomPaywallScreenProps) => {
  // payload: { monthly: { ios: "com.app.m", android: "app_m" }, … }
  // paywall: { id, name, moment, customScreenId, variantKey?, deploymentId?, splitId?, splitRevision?, assignment?, campaignId?, campaignRevision? }
  // Do your own store calls with those ids, then:
  //   complete({ status: "purchased" })  or  complete()  to dismiss.
  // With an `observer`, pass the purchase so it is attributed to this paywall:
  //   complete({ status: "purchased", transaction: {
  //     originalTransactionIdentifier, // iOS original transaction id / Android Play order id
  //     purchaseToken,                 // Android only
  //     productId,
  //     restored,                      // true when it only restored access
  //   } });
};

// Module scope, NOT inline in JSX — see the stability note below.
const SCREENS = { "paywall-native-v2": NativePaywall };

// Register on the PROVIDER, not the host: two things render these screens —
// PaywallHost's Modal and a `Paywall` onboarding step (see below) — and only
// the provider is visible to both.
<PaywallProvider productProvider={provider} customScreens={SCREENS}>
  <App />
  <PaywallHost />
</PaywallProvider>
```

`PaywallHost` still accepts `customScreens` as a prop and it wins where passed, so an integration written against 1.72.0 keeps working — but it is invisible to a `Paywall` onboarding step, so prefer the provider.

Four things that will otherwise cost you an afternoon:

- **`complete` must be called on every exit path**, including your own close button. Until it is, the paywall stays active and every later `present()` resolves `"already-presenting"`. The acknowledgement timeout only rescues a paywall that never *appeared*, not one that appeared and was never closed.
- **Call the `complete` from the current render.** It is bound to one presentation and changes identity per presentation; a copy stashed from an earlier one (a ref set once, a module variable) is a no-op, so your modal would never close. A stale call is ignored on purpose: it is how a paywall's late `onSuccess: [dismiss]` is kept from closing the next one. The product runtime's `purchase` is bound the same way: one requested by a paywall no longer on screen does not open the store. An authored action chain stops there, running no branch; a direct call resolves `cancelled`.
- **Closing while a purchase is in flight resolves late.** `present()` resolves when the purchase settles (up to 180 s), with its outcome; the surface is free meanwhile. Once a purchase has settled `purchased`, `present()` resolves `"purchased"` however the paywall then closes.
- **`customScreens` must be referentially stable** — module scope or `useMemo`. It lands in the context value and in consumers' dependency arrays, so a fresh object each render re-derives their decisions each render.
- **Pass the purchase to `complete()` if you set an `observer`.** The SDK never sees a purchase your screen makes, so `transaction` (with `status: "purchased"` only; any other status drops it) is the only way the observer's `end()` can carry its ids. Ids must be non-empty strings and `restored` exactly `true`; anything else is dropped. If the screen also bought through the SDK's product runtime in the same presentation, that recorded purchase wins: your ids are added only when your `productId` equals it, and `restored` never is. On a `Paywall` step, call the `complete` from the current render: one captured before the user left and came back is not reported for the visit now on screen and its transaction is dropped; only its `purchased` still advances the step, and only while the step is on screen. It never changes what `present()` resolves, and never advances a `Paywall` step on its own. Requires SDK 1.76.0 or later.
- **You get product IDS, not prices.** The SDK resolves no store products for a custom paywall, so `payload` carries ids and your screen asks the store for its own display prices. That is deliberate: a native paywall already knows how to do that, and it is the reason it does not need the studio.
- **An unregistered id shows nothing, by design.** `present()` resolves `{ status: "error", reason: "unknown-custom-screen" }` and the Modal never opens, rather than trapping the user behind an empty full-screen sheet. The console names the missing id *and* the ones you did register, which is usually the whole diagnosis.

Everything else still applies unchanged — the same Modal, so your screen gets the iOS refused-presentation recovery, Android hardware back, and a nested `SafeAreaProvider` for free.

### A paywall as an onboarding STEP

A paywall does not have to be a Modal fired by `present()`. A studio author can add a **`Paywall` step** to an onboarding, which names a moment:

```json
{ "type": "Paywall", "payload": { "moment": "onboarding_end" } }
```

It renders **in flow position** — progress header and all — and the audience waterfall behind that moment still picks which paywall variant each user sees, so it stays A/B-testable by weight. Composable and custom-screen paywalls both work.

You wire nothing extra for it, but two facts decide whether it works at all:

- **It requires an ancestor `PaywallProvider`.** The step reads the paywall catalog. With no provider it logs the mount instruction and SKIPS the step — deliberately, because a paywall that structurally cannot appear must not trap the user in the funnel forever.
- **It is HARD-GATED: only a purchase advances.** A `dismiss` action on the paywall does nothing there. Note that pending does **not** advance, and it is reachable on two of the four providers: a Stripe Payment Link **always** resolves `"pending"`, and `expoIapProductProvider` resolves it for a store purchase awaiting payment. (`revenueCatProductProvider` and `stubProductProvider` never produce it.) So a paywall on such a step needs an `onPending` branch unless it is RevenueCat-backed, or the user has no way forward.

The same skip-rather-than-trap rule covers a mis-typed moment key, an unpublished paywall, a moment whose audiences matched nothing, and an unregistered custom screen. Each logs what was wrong and what was available.

### Only if you must supply your own modal

`usePaywallHost()` (from the headless package) is the seam for a host that cannot use the bundled Modal — a custom transition, a non-Modal container. Taking it on means taking on both invariants below yourself; `PaywallHost` already satisfies them.

```tsx
import { usePaywallHost } from "@rocapine/react-native-onboarding";

const { activePaywall, complete, acknowledgePresentation, customActions } = usePaywallHost();
// …render activePaywall.elements through your own ScreenRenderer,
// call acknowledgePresentation once it is on screen, complete() exactly once.
```

**`acknowledgePresentation` is not optional, and only you can call it.** Call it from the Modal's `onShow`. If you keep one Modal mounted and `visible` while one presentation ends and the next starts in the same render, `onShow` does not fire again: call it then too, but only if an `onShow` arrived during that Modal's current visible stretch, and never for a paywall you will not render. Ignore an `onShow` that arrives while your Modal is hidden: iOS delivers one late for a paywall that ended before its slide-in finished. Otherwise that next paywall is abandoned after `presentAckTimeoutMs` as `host-never-presented`. A Modal re-keyed per presentation fires `onShow` each time and needs nothing more. iOS refuses to present over an already-presenting view controller — another Modal, a `presentation: "modal"` route, a StoreKit alert. Without the acknowledgement the SDK cannot tell "shown" from "silently refused", and one refused presentation would leave `activeMoment` set for the life of the process, making every later `present()` resolve `"already-presenting"` with no error and no log. The acknowledgement is what lets it recover.

**`complete` must be called exactly once per presentation**, or the `present()` promise never settles.

## Set user properties (targeting)

Requires **1.74.0 or later**. Which paywall a moment serves is decided by its audience waterfall, evaluated against a `key: value` map of user properties. Wire this up whenever the project has more than one audience — without it every user matches the catch-all.

```tsx
import { OnboardingStudio } from "@rocapine/react-native-onboarding";

// From anywhere — a module-level object, no hook and no provider needed.
OnboardingStudio.setUserProperty("plan", "free");
OnboardingStudio.setUserProperties({ daysSinceInstall: 3 });
OnboardingStudio.reset();  // forget the user, on logout
```

- `setUserProperties` **merges**, so independent writers (auth, analytics) don't clobber each other. A `null` value deletes a key.
- Values are `string | number | boolean` and reach filters as strings. A filter comparing against a **number** coerces correctly; one comparing against a **string** is lexicographic, so `"10" > "9"` is false.
- **Properties persist** and are hydrated before the first catalog fetch, so a returning user is targeted correctly on the first launch-frame. A first-ever install has nothing to hydrate — seed it in `init({ projectId, userProperties: {...} })`, which runs before anything renders.
- **A change applies to the next serve.** A paywall is served at `register`/`present`, so the catalog follows the store until that call and a property set before it is honoured; one set after applies to the next call. (An onboarding, by contrast, is served once at `OnboardingProvider` mount and frozen for that presentation — a property written mid-onboarding targets the next one.)
- These names are refused (the SDK puts them on the querystring itself): `projectId`, `platform`, `appVersion`, `build`, `sdkVersion`, `environment`, `draft`, `locale`, `omitNulls`, `moment`, `now`. `assignmentId` is refused too: the SDK sends it as the `X-Assignment-Id` header and never on the URL, so no audience rule can read it. `rocaId` is refused the same way (`X-Roca-Id`, SDK 1.82.0 or later). `appleReview` is refused too: the server sets it on every request and overwrites any value sent.

### Variant stickiness and the served variant

Requires SDK 1.78.0 or later.

- **Every `getPaywalls` request carries an `assignmentId`**, so the server can serve the same person the same paywall variant across launches. By default it is an installation UUID the SDK stores itself. With RevenueCat, key it on the App User ID: `OnboardingStudio.init({ projectId, assignmentId: () => Purchases.getAppUserID() })`, and call `Purchases.configure()` before the first fetch. A getter returning `false` sends nothing, e.g. until consent; withdrawal needs `OnboardingStudio.clearAssignmentId()` **and** that `false`. Full rules (fail-closed getter, end-to-end `timeout`) are in `setup-headless-sdk` → **Assignment id and consent**.
- **Each resolved `Paywall` carries `variantKey?: string | null` and `deploymentId?: number | null`, per moment** — two moments in one catalog can report different values. Read them from `usePaywall().catalog?.paywalls[moment]`, or from the `paywall` prop of a custom screen. The parent paywall reports `variantKey: "main"`. `null` and absent mean the same thing (no variant information, e.g. an older server); treat them identically.
- **Each resolved `Paywall` also carries `splitId`, `splitRevision` and `assignment`** (SDK 1.82.0 or later): the A/B split it was served from, and whether it was drawn (`"split"`), the only candidate (`"single"`) or served as Control for lack of an id (`"no_id"`). A presentation observer receives them on `start(info)`. Pass the `rocaId` option (see `setup-headless-sdk`) or a v2 split only ever serves its Control. In a project on Studio campaigns, later SDKs also carry `campaignId` and `campaignRevision` the same way.

## Present one

```tsx
import { usePaywall } from "@rocapine/react-native-onboarding";

const { present, isReady, catalogStatus } = usePaywall();

const result = await present("onboarding_end");
// { status: "purchased" | "dismissed" | "cancelled" | "error", reason?, activeMoment? }
```

`present()` **never throws** — it resolves `{ status: "error" }` with a `reason` you can switch on exhaustively. The ones that mean *your* wiring:

| `reason` | What to do |
|---|---|
| `unknown-moment` | the moment key does not exist in this project's catalog |
| `already-presenting` | a paywall is already up; `activeMoment` names which |
| `host-never-presented` | the platform refused. With `PaywallHost` this means something else was already presenting; with your own modal, that you never called `acknowledgePresentation` |
| `parse-error` | authored data is invalid — fix it in the studio, the app cannot |
| `render-error` | the element tree threw |
| `paywall-disappeared` | the moment left the catalog mid-presentation (a studio publish, or a catalog re-key such as a user property set on purchase) with no purchase made on it. A purchase wins: one that settled resolves `"purchased"`, and one in flight is waited for (up to 180 s) and resolves with its outcome |

Gate a "fall back to another engine" decision on `catalogStatus === "ready"`, **not** on `catalog !== null`. A catalog served from disk while a fresh fetch is in flight reports `"revalidating"`, and a moment missing from it may simply not have arrived yet.

## Or gate a feature: `register`

Requires **1.74.0 or later**.

`present` is the low-level call: it tells you how the paywall closed and leaves you to act on it. `register` is the one to reach for when the paywall exists to unlock *something* — it decides, presents if needed, and runs your feature only if the user bought.

```tsx
const { register } = usePaywall();

await register("unlock_stats", () => router.push("/stats"));
```

| Situation | What happens | `reason` |
|---|---|---|
| The moment has a paywall | presented; feature runs **only** on a purchase | `purchased` / `not-purchased` |
| The moment has no paywall | feature runs immediately | `no-paywall` |
| No catalog reachable | feature runs, with a warning | `catalog-unavailable` |
| A paywall is already showing | feature withheld, live paywall untouched | `not-purchased` |

**Which to use:** `register` when a paywall guards a feature — it is the whole if/else, so you cannot forget a branch. `present` when the caller needs the outcome for something other than unlocking (analytics on dismissal, a downsell chain, deciding a route).

Three things to tell the user explicitly, because none is visible from the call site:

- **It fails open.** Offline, or still loading after `registerTimeoutMs` (default 3000), it runs the feature rather than blocking it — an offline launch must not make the app's features silently dead. Read `reason: "catalog-unavailable"` off the result to measure how often that happens; if it is not near zero, that is revenue.
- **There is no entitlement check.** `register` gates on the moment alone. Exclude existing subscribers by setting a user property and authoring an audience filter on it — `OnboardingStudio.setUserProperty("plan", "pro")`, audience `plan != "pro"`. Do NOT expect the SDK to know they already paid.
- **A Stripe-billed paywall never runs the feature.** A Payment Link's entitlement arrives out-of-band through RevenueCat, so the presentation never reports `"purchased"`. Grant access from the RevenueCat webhook. `register` warns when it presents one.

## Verification

1. `npx tsc --noEmit` — clean.
2. Launch and confirm the catalog fetch fires **at mount**, before any tap (network tab or the `get-paywalls` request).
3. `present("<a real moment key>")` shows the paywall, and resolves rather than sitting pending — a `present()` that never settles is the acknowledgement failing.
4. Dismiss it and confirm `present()` resolves and a second `present()` still works — that proves `complete` is wired.
5. On a Stripe paywall: tap buy and confirm the browser opens with `client_reference_id` in the URL. If `purchase()` returns an error instead, `clientReferenceId` resolved null.

## Don'ts

- **Don't** mount two `PaywallProvider`s, or mount one per screen. One, at the root.
- **Don't** call `present()` before `isReady` and expect no spinner — that flag is what "no spinner" means.
- **Don't** hand-roll the modal without wiring `acknowledgePresentation`. `PaywallHost` does it for you; skip it in a custom host and the failure is silent and permanent.
- **Don't** render a price you computed yourself. Interpolate `{{product.<key>.price}}` so the store's own formatting and currency are used.
- **Don't** treat `purchase()` returning `"pending"` as failure. It is the normal outcome on the Stripe path, and a real one under `expoIapProductProvider` — an iOS Ask to Buy purchase awaits a parent's approval, and Play's slow-payment purchases arrive unpaid; it reports both `"pending"` rather than entitling a user whose money has not moved.
- **Don't** hardcode moment keys the studio does not have. `unknown-moment` is the single most common wiring bug.

## Wire `onPending` — Stripe needs it, and a store button should have it

**A Stripe Payment Link purchase always resolves `"pending"`**, never `"purchased"`: `purchase()` opens the link, the browser takes over, and nothing is confirmed yet. So the authored buy button must declare `onPending`, or tapping it runs nothing and the user returns from Safari to an untouched screen.

**`expoIapProductProvider` can resolve `"pending"` too**, so do not read it as Stripe-only. It reports it for an iOS **Ask to Buy** purchase awaiting approval (openiap's `deferred-payment`), for a Play purchase delivered with `purchaseState: "pending"` — the slow-payment path, where the user has committed but the money has not moved — and when the store returns no verdict before the wait elapses. None of these is a purchase, and none may grant access. If one completes later, it arrives through `onUnclaimedPurchase`, not through `onSuccess`. `revenueCatProductProvider` never returns `"pending"` (it maps everything to purchased/cancelled/error), so a RevenueCat-only paywall can omit the branch.

```json
{
  "type": "purchase",
  "product": "{{plan}}",
  "onPending": [{ "type": "dismiss" }],
  "onError":   [{ "type": "custom", "function": "showPurchaseError" }]
}
```

`onSuccess` fires for a completed store purchase, so the same button works on both billing paths — declare both.

**Never grant access from `onPending`.** Pending means unconfirmed: the user may never pay. Use it to close the paywall or show a "finish in your browser" state, and read entitlement state (RevenueCat) to decide what the user actually has.

For the same reason `present()` resolves `"dismissed"` rather than `"purchased"` on this path. That is honest, not a bug — treat entitlement state as the source of truth for access, and the `present()` result only as "how the paywall closed".

## Next: screenshots in the Studio

Once paywalls present, run `setup-paywall-screenshots` so debug builds upload each shown paywall to the Studio as its screenshot. Custom-screen paywalls have no other preview there.
