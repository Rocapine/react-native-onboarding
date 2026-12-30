import type { NextStep } from "./steps/common.types";
import type { AssignmentIdOption } from "./assignmentId";
import type { RocaIdOption } from "./rocaId";

/**
 * Base step type that all onboarding steps must conform to.
 * This is the minimal interface required by the headless SDK.
 */
export type BaseStepType = {
  id: string;
  type: string;
  name: string;
  displayProgressHeader?: boolean;
  payload?: any;
  customPayload?: any;
  continueButtonLabel?: string;
  figmaUrl?: string | null;
  nextStep?: NextStep;
};

export type OnboardingStudioClientOptions<
  StepType extends BaseStepType = BaseStepType
> = {
  /**
   * The app's version, e.g. "2.3.0". Optional: when omitted the SDK reads it
   * from `expo-application` if that package is installed. Pass it only to
   * override what the device reports.
   */
  appVersion?: string;
  /**
   * The app's build number, e.g. "45". Same precedence as `appVersion`: this
   * option, else `expo-application`, else not sent.
   */
  build?: string;
  /**
   * Free text naming where this build runs, e.g. "staging". Defaults to
   * "sandbox" when `isSandbox`, "development" under `__DEV__`, else
   * "production". Lower-cased, reduced to `[a-z0-9_-]` and cut to 32
   * characters before it is sent. An audience rule can target it.
   */
  environment?: string;
  /**
   * The stable per-person id sent as `assignmentId`, so the server can keep a
   * person in the same variant across launches. A string, or a getter called
   * on every request (sync or async) — e.g. `() => Purchases.getAppUserID()`
   * to use the RevenueCat App User ID (call `Purchases.configure()` before
   * the first request). When omitted, or when the value is `undefined`,
   * `null` or `""`, the SDK sends an installation id it generates once and
   * persists. Absent from the request when neither is available.
   *
   * `false` (or a getter returning `false`) opts out: nothing is sent, and the
   * installation id is never read, created or written. Use it until the user
   * has consented. `null` and `""` are not an opt-out.
   *
   * Fails closed: a getter that throws, rejects or takes longer than 2s is
   * treated like `false` for that request — nothing is sent and the
   * installation id is not touched. Resolving it counts against `timeout`.
   *
   * Changing the value (e.g. anonymous → identified on login) can move the
   * person to another variant, once.
   */
  assignmentId?: AssignmentIdOption;
  /**
   * The Rocalytics id of this install, sent as `X-Roca-Id`. The server draws
   * A/B splits on it when the project is on the v2 API, so the arm a person is
   * served and the results measured are about the same person. A string, or a
   * getter called on every request (sync or async); with
   * `@rocapine/rocalytics-sdk`:
   * `() => client.flagContext().then(() => client.rocaId)`. Not `client.ready`,
   * which also waits for the client's first network calls: on a new install they
   * can outlast the 2s bound below.
   *
   * Optional, with no generated default: nothing is sent when it is omitted,
   * empty, longer than 128 characters, or when the getter throws or takes
   * longer than 2s. A v2 split then serves its Control and does not count the
   * person. `assignmentId` is unaffected and still sent.
   */
  rocaId?: RocaIdOption;
  isSandbox?: boolean;
  baseUrl?: string;
  fallbackOnboarding?: Onboarding<StepType>;
  /**
   * End-to-end budget in ms for each `getSteps` / `getPaywalls` request:
   * resolving the request identity (including the `assignmentId` getter) and
   * the fetch together. On expiry `getSteps` returns `fallbackOnboarding` if
   * set; otherwise both reject with `Error("timeout")`.
   */
  timeout?: number;
  /**
   * Optional custom cache key. When provided, the fetched onboarding is
   * persisted under `"rocapine-onboarding-sdk-{cacheKey}"` and served
   * **cache-first with no background revalidation** — the pinned version stays
   * put across launches until the host refetches (see
   * `OnboardingStudioClient.clearCache`). Omit for the default key
   * (`"rocapine-onboarding-studio"`) with stale-while-revalidate caching.
   * Ignored in sandbox mode (which always fetches fresh).
   */
  cacheKey?: string;
};

export type OnboardingOptions = {
  locale?: string;
};

export type UserDefinedParams = {
  [key: string]: string;
};

/**
 * Reserved `OnboardingMetadata.variantKey` reported by the parent (main)
 * onboarding, as opposed to one of its variants.
 */
export const MAIN_VARIANT_KEY = "main" as const;

/**
 * The Studio API version a project is served under. `"2_dual"` buckets like
 * `"2"`. Absent means `"1"`.
 */
export type StudioApiVersion = "1" | "2_dual" | "2";

/**
 * How the server picked what it served. `split`: drawn by a running A/B split,
 * and the only value that counts as an exposure to it. `single`: one candidate,
 * nothing was drawn. `no_id`: a split is running but the request carried no
 * `rocaId`, so its Control was served.
 */
export type StudioAssignment = "split" | "single" | "no_id";

export interface OnboardingMetadata {
  id: string;
  name?: string;
  audienceId?: string;
  audienceName?: string;
  audienceOrder?: number;
  locale?: string;
  draft?: boolean;
  /**
   * Which variant of the onboarding this user was served. The parent (main)
   * onboarding reports the reserved key `MAIN_VARIANT_KEY` (`"main"`).
   * `null` and absent mean the same thing — the server sent no variant
   * information (e.g. an older server) — and hosts should treat them
   * identically (e.g. `metadata.variantKey ?? undefined`).
   */
  variantKey?: string | null;
  /**
   * Id of the published deployment that was served. `null` for a draft
   * (sandbox) payload, which has no deployment; absent when the server does
   * not send it.
   */
  deploymentId?: number | null;
  /** Absent on a payload cached by an SDK older than 1.82.0, on a `fallbackOnboarding`, and from an older server. */
  apiVersion?: StudioApiVersion | null;
  /**
   * The A/B split this onboarding was served from, its revision (which shares
   * were in force), and how it was picked. `null` and absent mean the same
   * thing. Pass all three, with `apiVersion`, to your onboarding analytics.
   */
  splitId?: string | null;
  splitRevision?: number | null;
  assignment?: StudioAssignment | null;
  /**
   * The Studio campaign that was live when this onboarding was served, and its
   * revision (which edit of the campaign). `null` and absent mean the same thing:
   * the project does not use campaigns, or an older server. Set on a sandbox
   * draft too, so it does not tell a draft from a live onboarding: `draft` does.
   */
  campaignId?: string | null;
  campaignRevision?: number | null;
}

/**
 * Studio-authored, project-level configuration returned alongside the steps
 * (e.g. theme, fonts, entry point). Kept permissive — only the fields the SDK
 * reads are typed; everything else the studio ships passes through untouched.
 */
/**
 * Studio-authored styling for the onboarding progress header.
 *
 * Exists so "change the progress bar colour" is a Studio publish rather than an
 * app release. Before this, `ProgressBar` exposed only `backgroundColor` /
 * `progressColor` as props and hardcoded everything else (height 12, radius 10,
 * the 1/5/1 three-column layout, paddings, back-chevron size), so a project
 * needing a different bar forked its own component.
 *
 * Every field is optional; an omitted field falls back to the previous
 * behaviour. Resolution order in `ProgressBar` is:
 *   explicit prop  >  this block  >  theme  >  hardcoded default
 * This block deliberately outranks the theme because a theme-only knob could not
 * reach the screen at all today: `ThemeProvider` is fed solely by the host's
 * `customTheme`/`customLightTheme`/`customDarkTheme` props, and nothing in the SDK
 * reads `configuration.theme` — the edge function delivers the field and no
 * consumer exists, so the host theme is the only theme at runtime. Wiring
 * `configuration.theme` into `ThemeProvider` (config below host props, mirroring
 * the order here) is a known open item; until then this block is the only way
 * Studio can restyle the header.
 */
export interface ProgressHeaderConfiguration {
  /** Track (unfilled) colour. Defaults to `theme.colors.neutral.lower`. */
  backgroundColor?: string;
  /** Filled colour. Defaults to `theme.colors.primary`. */
  progressColor?: string;
  /** Track thickness in px. Defaults to 12. */
  height?: number;
  /** Track corner radius in px. Defaults to half the height (fully rounded). */
  borderRadius?: number;
  /** Horizontal padding around the whole header row in px. Defaults to 16. */
  paddingHorizontal?: number;
  /** Space below the bar in px. Defaults to 24. */
  paddingBottom?: number;
  /**
   * Space above the bar in px, **added on top of the top safe-area inset**.
   * Defaults to 0.
   *
   * Additive rather than absolute on purpose: the inset is not optional, so a
   * field that replaced it would let a payload push the header under the notch.
   * `paddingBottom` has no inset to compose with, which is why only this one
   * behaves that way.
   */
  paddingTop?: number;
  /** Gap between the back button, track and right spacer in px. Defaults to 16. */
  gap?: number;
  /**
   * Width of the track relative to the side columns, as flex units. The header is
   * a three-column row (back button / track / spacer) that defaults to 1 / 5 / 1;
   * this sets the middle number. Larger = wider track.
   */
  trackFlex?: number;
  /** Back-chevron colour. Defaults to `theme.colors.text.primary`. */
  backButtonColor?: string;
  /** Back-chevron **glyph** size in px. Defaults to 24. See `backButtonContainerSize`. */
  backButtonSize?: number;
  /**
   * Back-chevron stroke weight. Defaults to 2. Worth reaching for at small glyph
   * sizes, where the difference between 2 and 2.5 reads as "the icon changed".
   */
  backButtonStrokeWidth?: number;
  /** Hide the back chevron even when the router can go back. Defaults to false. */
  hideBackButton?: boolean;

  // --- Back-button CONTAINER chrome -----------------------------------------
  // The fields above style the chevron itself; these style the tappable box
  // around it. They exist because the glyph fields alone are not enough to stop
  // a host forking the bar, which is what this whole block is for: the one host
  // we know forked it wraps the chevron in a 32x32 white circle with a 1px
  // border, and with only glyph fields that had no reachable expression, so the
  // fork survived a feature built to retire it.
  //
  // All unset reproduces the previous rendering exactly: a bare chevron in a
  // `padding: 4` touchable, no fill and no border.

  /** Container fill. Unset = transparent (previous behaviour). */
  backButtonBackgroundColor?: string;
  /**
   * Container border colour. Setting this alone implies `backButtonBorderWidth: 1`
   * — RN defaults border width to 0, so a lone colour would otherwise draw
   * nothing. Same convenience `buildShadowStyle` applies to `shadowColor`.
   */
  backButtonBorderColor?: string;
  /** Container border width in px. Defaults to 1 when `backButtonBorderColor` is set, else 0. */
  backButtonBorderWidth?: number;
  /**
   * Container width AND height in px — the button is square. Setting it also
   * centres the glyph inside the box and drops the default padding, so the
   * rendered size is exactly this value (e.g. 32 for a 32x32 chip).
   */
  backButtonContainerSize?: number;
  /** Container corner radius in px. Half of `backButtonContainerSize` makes a circle. */
  backButtonBorderRadius?: number;
}

export interface OnboardingConfiguration {
  /**
   * Studio-authored progress-header styling. Read directly off `configuration`
   * (the edge function returns the whole configuration blob top-level), so it
   * needs no backend change to start arriving.
   */
  progressHeader?: ProgressHeaderConfiguration;
  /**
   * Id of the unique step the onboarding starts on. Read first to resolve the
   * entry point (see `resolveStartStepNumber`). Optional; when absent or when it
   * references a missing step, the flow falls back to the first step in `steps`
   * (legacy behavior).
   */
  startStepId?: string;
  [key: string]: any;
}

export type FontWeightKey =
  | "regular"
  | "medium"
  | "semibold"
  | "bold"
  | "extrabold"
  | "100"
  | "200"
  | "300"
  | "400"
  | "500"
  | "600"
  | "700"
  | "800"
  | "900";

export type FontFamilyManifest = Partial<Record<FontWeightKey, string>>;

export interface FontVariantEntry {
  weight: FontWeightKey | number;
  style?: "normal" | "italic" | string;
  url: string;
}

export type FontFamilyManifestInput = FontFamilyManifest | FontVariantEntry[];

export type FontsManifest = Record<string, FontFamilyManifestInput>;

export interface Onboarding<StepType extends BaseStepType = BaseStepType> {
  metadata: OnboardingMetadata;
  steps: StepType[];
  configuration: OnboardingConfiguration;
  fonts?: FontsManifest;
}

export interface GetStepsResponseHeaders {
  "ONBS-Onboarding-Id": string | null;
  "ONBS-Audience-Id": string | null;
  "ONBS-Onboarding-Name": string | null;
}
