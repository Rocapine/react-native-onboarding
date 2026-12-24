# CLAUDE.md

Guidance for Claude Code working in this repository.

Path-scoped rules auto-load from `.claude/rules/`:
- `page-renderers.md` — page renderer rules, adding a Page Type
- `composable-screen-runtime.md` — UIElement runtime conventions, BaseBoxProps, font hook rule, gradient peer dep
- `example-app.md` — example app workflow, workspace type-resolution gotcha

## Project Overview

**Monorepo** with two npm packages for Rocapine Onboarding Studio — CMS-driven onboarding system for React Native apps:

- **`@rocapine/react-native-onboarding`** (`packages/onboarding/`) — Headless SDK: data fetching, state management, hooks, Zod schemas for step types
- **`@rocapine/react-native-onboarding-ui`** (`packages/onboarding-ui/`) — UI layer: renderers, theme system, components, templates

UI package depends on headless package as peer dependency.

## Development Commands

### Root (Monorepo)

```bash
npm run check              # The whole CI gate, in CI's order — every step of .github/workflows/build.yml
npm run build              # Build both packages (trailing "Missing script: build" for `example` workspace is expected — both packages still build)
npm run build:headless     # packages/onboarding only
npm run build:ui           # packages/onboarding-ui only (also copies src/assets → dist/assets)
npm run watch:headless     # Watch mode for headless
npm run watch:ui           # Watch mode for UI
npm run clean              # Remove all dist/ and node_modules/
npm run publish:all        # Manual fallback; CI publishes on merge to main
npm test --workspace=packages/onboarding  # vitest (evaluateCondition, resolveNextStepNumber)
```

**Reviewing a PR? `bash scripts/pr-context.sh <n>` — one invocation, one round
trip.** Body, checks, file list, every `Refs #N` ticket and the diff, instead of
the `gh pr view` / `gh pr diff` / `gh run list` / `git show pr<n>:<file>` volley
(63 of those in one board run). `--repo owner/name` when the ticket lives in
`rocapine/onboarding-studio`; `--no-diff` when you only want the metadata.
`npm run check:pr-context` asserts the call COUNT, because a version that makes
five calls per PR prints exactly the same thing.

**Run `npm run check` rather than the steps one at a time.** It is the same
commands `.github/workflows/build.yml` runs, in the same order, so "green
locally" and "green in CI" are one claim instead of two — and one invocation
instead of the forty separate `type:check` / `build` / `test --workspace=…` calls
a batch run used to make. The count is not the invariant, the equality is: add a
step to the workflow and it belongs here too, and vice versa.

After modifying `packages/`, run `npm run build` (or relevant workspace build) before reloading the example app — it references local packages via `file:../packages/*`.

## Architecture

### Two-Package Split

**Headless SDK** (`packages/onboarding/src/`):
- `OnboardingStudioClient.ts` — API client fetching steps from Supabase backend. URL params: `projectId`, `platform`, `appVersion`, `locale`, `draft`. Returns step data + custom headers (`ONBS-Onboarding-Id`, `ONBS-Audience-Id`, `ONBS-Onboarding-Name`).
- `infra/provider/` — `OnboardingProvider`: wraps app with `QueryClientProvider` + `ThemeProvider`, manages caching via AsyncStorage, **automatically includes ProgressBar**. Internal `OnboardingDataGate` reads `useQuery({ data, error })` and **throws `error`** so host `ErrorBoundary` catches network/parse failures — never swallow error and fall through to `fontsFallback`.
- `infra/hooks/useOnboardingQuestions.ts` — Hook returning `{ step, isLastStep, stepsLength, onboardingMetadata, steps }`. Uses `useSuspenseQuery`; manages progress context automatically.
- `infra/fonts/` — Runtime font registry.
- `steps/` — Zod schemas + TypeScript types for each step variant (source of truth)
- `types.ts` — Core types; `index.ts` — public exports. **CHANGELOG entries describing union/enum members are illustrative** — check actual exported type (e.g. `FontWeightKey`) for canonical set.

**UI Package** (`packages/onboarding-ui/src/`):
- `UI/OnboardingPage.tsx` — Central router: switch on `step.type` → specific Renderer
- `UI/Pages/` — One dir per step type (each with `types.ts`, `Renderer.tsx`, `index.ts`)
- `UI/Templates/OnboardingTemplate.tsx` — Reusable layout: safe area, progress header, CTA at bottom
- `UI/Components/` — `ProgressBar`, `CircularProgress`, `StaggeredTextList`
- `UI/Theme/` — Theme context, hooks, deep-merge utils, `tokens/lightTokens.ts`, `darkTokens.ts`, `typography.ts`
- `UI/Provider/` — `OnboardingProgressProvider`
- `UI/ErrorBoundary/` — HOC for error handling

### Page Types

| Type | Key Behavior |
|------|-------------|
| `Ratings` | App store rating prompts with social proofs |
| `MediaContent` | Image/video content with title/description |
| `Picker` | Native picker UI; routes by `pickerType` (weight, height, age, gender, coach, name); requires `@react-native-picker/picker` peer dep |
| `Commitment` | User commitment/agreement screens |
| `Carousel` | Horizontal `ScrollView` with `pagingEnabled`; page dots; button label changes on last page |
| `Loader` | Sequential animated progress bars using React Native `Animated` (NOT Reanimated); optional "Did you know?" carousel |
| `Question` | Q&A with single/multi-select; supports custom answer button/list components |

**Page-type payload schema changes** (e.g. `Carousel`) touch the headless schema (`packages/onboarding/src/steps/{Type}/types.ts`) AND a re-declared UI mirror (`packages/onboarding-ui/src/UI/Pages/{Type}/types.ts`) — keep field sets identical (drift won't be caught by TS). Such changes also mirror into onboarding-studio: `shared/onbaording-step.schema.ts` (Zod) + `OnboardingSteps/{Type}/{Type}.form.tsx` (editor). Studio's bundled SDK type lags publish — type new payload fields from studio's own schema (`z.infer`), not the SDK type.

### ProgressBar

- **Automatically included in `OnboardingProvider`** — never add it manually in individual screens
- Shows/hides based on `step.displayProgressHeader`
- Back button appears when `router.canGoBack()` is true (uses expo-router)
- Control back nav: use `router.push()` vs `router.replace()` in `onContinue` handlers

## Custom Components System

`OnboardingProvider` accepts `customComponents` prop to replace UI components while keeping SDK data flow.

**Context**: `src/infra/provider/CustomComponentsContext.tsx` → `useCustomComponents()` hook

**Customizable components**: `QuestionAnswerButton`, `QuestionAnswersList` (more can be added following same pattern)

**Resolution order**: Custom List → Custom Button → Default implementation

**Pattern in renderers**:
```typescript
const { theme } = useTheme();
const customComponents = useCustomComponents();
const AnswersList = customComponents.QuestionAnswersList || DefaultQuestionAnswersList;
```

**Adding new customizable components**: define props interface → create default impl → add to `CustomComponents` interface → use in renderer → export from module.

## Theme Customization

`OnboardingProvider` accepts `theme`, `lightTheme`, `darkTheme`, `initialColorScheme` props.

### Available Tokens

```typescript
// Colors
colors.primary / secondary / disable
colors.tertiary.{ tertiary1, tertiary2, tertiary3 }
colors.neutral.{ highest, higher, high, medium, low, lower, lowest }
colors.surface.{ lowest..highest, opposite }
colors.text.{ primary, secondary, tertiary, opposite, disable }

// Typography
typography.fontFamily.{ title, text, tagline }   // Names only; load fonts via expo-font
typography.fontSize.{ xs, sm, md, lg, xl, "2xl", "3xl", "4xl" }
typography.fontWeight.{ regular, medium, semibold, bold, extrabold }
typography.lineHeight.{ tight, normal, relaxed }
typography.textStyles.{ heading1, heading2, heading3, body, bodyMedium, label, caption, button }
```

**In components**:
```typescript
import { useTheme, getTextStyle } from "@rocapine/react-native-onboarding-ui";
const { theme } = useTheme();
// theme.colors.*, theme.typography.textStyles.*, getTextStyle(theme, "heading1")
```

**Import default tokens for extension**:
```typescript
import { lightTokens, darkTokens, typography } from "@rocapine/react-native-onboarding-ui";
```

## Peer Dependencies

UI package optional peer deps (install only if using feature):
- `@react-native-picker/picker` — Picker step type
- `@shopify/react-native-skia` — specific visual components
- `expo-store-review` — Ratings step type
- `expo-haptics` — `haptic` prop on Button/RadioGroup/CheckboxGroup

Optional dep for a press-time **side-effect** (not a visual element): wrap in a `try { require() } catch` helper that no-ops when absent (precedent: `Runtime/elements/haptics.ts` — `triggerHaptic`). Don't throw; the feature is opt-in and silent without the dep.

`react-native-purchases` and `expo-iap` are optional too, but live in the **headless** package: `packages/onboarding/src/products/adapters/{revenueCat,expoIap}.ts` dynamically `require()` them the same way. Neither is a peer dep — absent, the adapter throws a clear error at call time instead of at import time.

## Updating ComposableScreen UIElement Schema

**Element schemas live in `packages/onboarding/src/screens/elements/` (headless)
and `packages/onboarding-ui/src/UI/Runtime/elements/` (UI mirror).** The
`steps/ComposableScreen/types.ts` file is now only the *step wrapper*
(`BaseStepType` + `payload.elements`); it re-exports everything screen-agnostic
from `src/screens/types.ts`, so existing import paths — and the
`dist/steps/ComposableScreen/types.js` validation recipe below — still resolve.

**Adding a prop to an existing element** is narrower than adding an element: edit only the headless element `*.ts` (type + Zod schema) and its UI mirror `*.tsx`. The `types.ts` UIElement union/schema is untouched — each variant references the element's props type, so new props flow through automatically.

**A prop type/enum shared across several elements** (e.g. `HapticStyle` on Button/RadioGroup/CheckboxGroup) lives in `packages/onboarding/src/steps/common.types.ts` (export type + Zod schema). Headless elements import it; UI mirrors re-declare the enum inline (mirrors stay self-contained — they don't import headless internals).

**Relocating a shared type with back-compat** — when you move a type out of an element file into `common.types.ts` but keep a re-export from the old file, that file can't both `import { X }` (for local use) **and** `export { X } from "../../common.types"` — TS flags a duplicate export. Split it: `import { X }` then `export type { X }` / `export { Xschema }` (re-exports the local binding).

**A cross-element *behavior* prop** (e.g. `onPress`, `animation`/`transform`) goes on `BaseBoxProps` (both packages) and is wired **once** centrally in `renderElement.tsx` (the `Pressable` / `AnimatedBox` wrappers), never per-element. Skip the elements that own the gesture (`onPress` skips Button/RadioGroup/CheckboxGroup/DatePicker/Input/WheelPicker).

**Animated elements**: `react-native-reanimated` + `react-native-svg` are already available (precedent: `UI/Components/CircularProgress.tsx`) — don't add a peer dep for SVG/animation. Call reanimated hooks (`useAnimatedProps`/`useAnimatedStyle`) **unconditionally** — compute every variant's animated value before any `variant` branch, else rules-of-hooks breaks when the element switches shape.

When adding/changing a `UIElement` type in either ComposableScreen `types.ts`, **always**:

1. **Update `packages/onboarding/src/onboarding-example.ts`** — add/update example step exercising the new/changed element type so default onboarding stays in sync with schema.
2. **Update `example/app/example/composable-screen.tsx`** — add/update element in rendered example payload.
3. **Watch for schema duplication in UI renderers.** Several UI element renderers re-declare their Zod schemas + `*Props` type in lockstep with the headless source (known mirrors: `Runtime/elements/ButtonElement.tsx`, `IconElement.tsx` — grep for `IconElementPropsSchema`-style re-exports to find others). When changing headless `elements/*.ts`, update the UI mirror's field set too — TS won't catch the drift because the UI re-declares its own type. **Drift runs both ways**: a variant added only to the UI mirror (e.g. `setVariable` `ButtonAction`) still fails parsing — the headless schema validates the payload, so a UI-only variant throws `invalid_union` even though the renderer handles it.
4. **Mirror schema docs in-repo** — run `npm run docs:element-props` (regenerates the prop inventory the plugin reads) then `npm run check:element-docs`, which is CI-gated and tells you exactly which hand-written docs are now short: the element table, and every container enumeration if the element has `children`. Then update the prose the check can't write — `claude-plugin/skills/{compose-screen-builder,validate-step-json,customize-onboarding-components}/SKILL.md` + `create-step-json/references/composable-archetypes.md`, and `website/docs/page-types.mdx` (Button/element prop tables). The list of files in this rule was incomplete for months, which is why it no longer lives only here: `SURFACES` in `scripts/check-element-docs.mjs` declares the six authoring surfaces, fails if one is renamed away, and asserts two things across them that used to be on trust — every `ButtonAction` field wherever a surface *declares* an action's shape or speaks for the whole union, and every runtime-projected variable namespace (`product.<slot>.*`, `products.*`) wherever a surface states the "a gate must reference a captured variable" rule. Prefer the check's output over this sentence. Still on trust: `website/docs/page-types.mdx`, and the prose itself — membership and naming are what a script can assert.
6. **Know what an older app does with your new element type.** `UIElementSchema` is a `z.discriminatedUnion("type", …)` (`screens/types.ts`) over the types *that* build knows, so an app pinned to an older SDK misses every branch on a newer element. Since [#209](https://github.com/Rocapine/react-native-onboarding/issues/209) the ComposableScreen boundary **omits** it instead of failing: `resolveRenderableStep(step, getRenderableElementTypes())` runs in front of the `.parse` in `onboarding-ui/src/UI/Pages/ComposableScreen/Renderer.tsx`, the element and its subtree disappear, the rest of the screen renders, and a `console.warn` names the type. Everything else still parses strictly, so a real data bug (`variant` outside its enum, missing `id`) keeps failing loudly.

   Consequences when you add an element type: an older app renders the screen **without** it. If the strip takes the screen's only way forward — the CTA is authored *inside* the element tree, so an unknown root container takes everything with it — the renderer supplies `OnboardingTemplate`'s own Continue button and logs a `console.error`, rather than leaving a blank screen nobody can leave. Don't rely on that: it is an escape hatch, not a layout. `KNOWN_ELEMENT_TYPES` (exported from the headless package, derived from the schema) is the capability list to check a payload against. The paywall boundaries stay strict on purpose — a paywall that cannot parse never opens, which is safer than a full-screen Modal missing its purchase or dismiss control (`resolvePaywallModalDecision`).

   Note which package's list decides: the strip is keyed to `getRenderableElementTypes()`, derived from the **UI** mirror union, because that is what parses and renders. The headless package is a peer dep by range, so the two can be installed at different versions; see `.claude/rules/composable-screen-runtime.md`.

   Still a gap, with no open tracker (#233 was closed not planned on 2026-10-07; #209 is closed and shipped only the strip above): no `sdkVersion` reaches the backend (`OnboardingStudioClient` sends `projectId`/`platform`/optional `appVersion` only), so Studio cannot yet compute a capability floor or gate a publish on it. Until it can, publishing a new element type to an audience running older apps is a **silent partial screen**, not an error anybody sees.

5. **Display this prompt for `onboarding-studio` repo** (CMS backend that must mirror schema changes):

```
The ComposableScreen UIElement schema in the React Native SDK has been updated.
Please mirror these schema changes in onboarding-studio.

Changes made:
<describe what was added/changed — element type name, props, Zod schema>

Files changed in the SDK:
- packages/onboarding/src/screens/types.ts (element union/schemas, headless) + packages/onboarding/src/screens/elements/*.ts
- packages/onboarding-ui/src/UI/Runtime/types.ts (element union/schemas, UI mirror) + packages/onboarding-ui/src/UI/Runtime/elements/*.tsx

In onboarding-studio, update:
- The UIElement union type / discriminated union to include the new element
- The Zod schema (or equivalent validation) for the new element's props
- Any CMS editor UI that lets users pick element types (add the new type to the picker)
- Any JSON serialization/deserialization logic that handles UIElement variants
```

## Publishing Workflow

**One release, one version number, seven files.** Both packages, the `SDK_VERSION` constant the client sends as `sdkVersion` (`packages/onboarding/src/version.ts`), the plugin manifest (`claude-plugin/.claude-plugin/plugin.json`, which tracks the SDK version), both package CHANGELOGs and the lockfile all carry it. `npm run check:versions` asserts they agree, runs in CI, and gates every publish.

```bash
# 1. Bump — use the skill; it edits and stages all seven files
/bump-version [patch|minor|major]

# 2. Open a PR with the bump. Merging it to main IS the release:
#    .github/workflows/publish.yml publishes any package whose version
#    differs from the registry, then tags and creates the GitHub Release.
#    `npm run publish:all` is a manual fallback only.
```

There is no individual-package release. The two packages share a version by policy, so bumping one alone is a contradiction rather than a shortcut — the old `npm run patch` per-package scripts did exactly that (`npm version patch && build && publish`, touching neither the sibling package, the plugin manifest, nor a changelog) and were the mechanism behind the version drift F-11 found. They are removed, and `prepublishOnly` in both packages re-runs the check so no publish path can ship a divergent set, whatever command someone reaches for.

The `rocapine-marketplace` entry states the version too and lives in another repo, so it is a follow-up PR — `check:versions` prints the exact value. It is advertising, not routing: installs resolve the plugin from this repo's default branch by commit sha, so a stale entry misleads humans without breaking installs.

## Debugging ComposableScreen schema parse errors

- Fetch a project's draft payload directly: `curl "$EXPO_PUBLIC_ONBOARDING_BASE_URL/get-onboarding-steps-v2?projectId=$PID&platform=ios&appVersion=1.0.0&draft=true&locale=en"`.
- Env values live in `example/.env` + `example/.env.local` (`.env.local` overrides → local Supabase `localhost:64321`); a fresh **worktree** has empty/missing env, so read the values from the **main repo's** `example/.env*`.
- Validate against the schema in Node using the **headless** dist only (`require('./packages/onboarding/dist/steps/ComposableScreen/types.js')`) — the UI dist imports `react-native` and won't load under Node.
- The parse entry point is the exported `ComposableScreenStepTypeSchema` (`.safeParse(step)`).
- A minimal step for `.safeParse` needs top-level `id`, `name` (string), `type`, `displayProgressHeader` (boolean), and `payload.elements` — missing `name`/`displayProgressHeader` reads as element errors, not obviously a step-shape problem.
- Zod v4 `invalid_union` paths are cumulative across nested variant errors; walk the issue tree and concatenate `prefix + it.path` recursively to surface the real failing path.
- Triage data-vs-schema: many parse failures are CMS **data** bugs, not SDK bugs (e.g. `variant:"clear"` — only `filled/outlined/ghost`; `shadowOpacity:12` — RN bounds `0..1`). Fix in studio, not the schema.

## A schema without a renderer is not a feature

Schema/renderer mismatches ship silently: no validation error, no warning, just a placeholder or the wrong output. Each one below is stated by where it lives in the code, not by an issue's state: #218, #219 and #220 were closed NOT_PLANNED on 2026-10-07 when the legacy project #1 board was retired, with the code unchanged. Re-read the cited line before relying on one being fixed:

- `pickerType` accepts `gender`/`age`/`coach` and renders a "not yet implemented" placeholder (`packages/onboarding-ui/src/UI/Pages/Picker/Renderer.tsx:102`; open as [#210](https://github.com/Rocapine/react-native-onboarding/issues/210)).
- `Loader variant:"texts_fading"` renders bars: `packages/onboarding-ui/src/UI/Pages/Loader/Renderer.tsx:31` branches only on `"circle"`, while `Loader/types.ts:15` accepts `"texts_fading"` (historical issue: #218, closed not planned).
- `Input.variableName` reads as a two-way binding but is write-only after mount: the renderer seeds the field once from a `useState` initializer (`packages/onboarding-ui/src/UI/Runtime/elements/InputElement.tsx`), so a later write to that variable (a preset chip, say) never reaches the field (`InputElement.tsx:71`; historical issue: #219, closed not planned).

A related capability gap, still in the code and not a mismatch, because it fails loudly: `Repeat` rows reach their subtree only through `{{item.*}}` string interpolation, and every animation timing prop is `z.number()`, so repeated rows cannot be staggered (historical issue: #220, closed not planned).

When adding anything, check both halves, and know that they are two different checks. Step 3 of the schema procedure above keeps the headless schema and the UI mirror's re-declared schema in agreement; it cannot see a renderer that parses a value and then ignores it or falls through to another branch, which is what every mismatch above does (both schemas accept the value). So for each variant, enum value or binding the schema accepts, add a renderer test showing it produces its own output, not a placeholder or another variant's. Prefer failing loudly at publish time over rendering a placeholder: if you cannot render a value, do not declare it.

## How SDK tickets are built

`Layer: SDK` tickets are built by the `rno-sdk` agent, defined in `.claude/agents/rno-sdk.md`. It checks a ticket against the code before building anything, then builds test-first in its own worktree and opens a draft PR. The shared `board-run` workflow (roca-helm plugin) drives it from the board config in `Rocapine/onboarding-studio`, `.claude/board.json`, whose routing sends `Layer: SDK` to `rno-sdk`. Do not keep a second workflow or a second `board.json` in this repo. When a PR may leave draft, and when it may be merged, is decided by that agent file's `## PR authority` section; its card moves by its `## Board status` section. Nothing in this file overrides either. `npm run check:agents` (CI) guards the agent file's contracts.

The native onboarding parity programme that used to be described here is retired; its text is kept in `docs/history/native-onboarding-parity-programme.md` as history, not as a plan.
