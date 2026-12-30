import { useCallback, useContext, useEffect, useMemo, useRef } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import {
  hasPaywallDevHook,
  OnboardingProgressContext as HeadlessProgressContext,
  useOnboardingHeaderHeight,
  usePaywall,
  usePaywallHost,
} from "@rocapine/react-native-onboarding";
import type { CustomPaywallScreenProps } from "@rocapine/react-native-onboarding";
import { PaywallStepTypeSchema, type PaywallStepType } from "./types";
import type { OnboardingStepType } from "../../types";
import { resolvePaywallStepDecision } from "./resolvePaywallStepDecision";
import { shouldAdvanceOnComplete } from "./shouldAdvanceOnComplete";
import { usePaywallStepObservation } from "./usePaywallStepObservation";
import { takeTransaction } from "../../Paywall/presentationBinding";
import { usePaywallShownNotifier } from "../../Paywall/usePaywallShownNotifier";
import { ErrorBoundary, withErrorBoundary } from "../../ErrorBoundary";
import { OnboardingTemplate } from "../../Templates/OnboardingTemplate";
import {
  OnboardingProgressContext,
  ComposableVariableEntry,
} from "../../Provider/OnboardingProgressProvider";
import { useTheme } from "../../Theme/useTheme";
import { ScreenRenderer } from "../../Runtime/ScreenRenderer";
import type { ScreenHost, CompleteOutcome } from "../../Runtime/ScreenHost";
import type { PermissionResolver } from "../../Runtime/elements/permissions";
import { ScreenElementsSchema } from "../../Runtime/types";

type ContentProps = {
  step: PaywallStepType;
  onContinue: () => void;
  keyboardVerticalOffset?: number;
  /**
   * See `OnboardingPageProps` — host override for the `requestPermission`
   * action's resolver, forwarded from there because a paywall's own elements can
   * carry that action just as an onboarding step's can.
   *
   * Threading it is not tidiness. Review round 1 of #196: with the field unset
   * here, a consumer who passed a resolver to `OnboardingPage` got it for a
   * `ComposableScreen` step and NOT for a byte-identical action inside a
   * `Paywall` step in the same flow — the bundled resolver answered
   * `"unavailable"` and the user was recorded as refusing a permission nobody
   * asked them for. Same payload, two answers, no error anywhere.
   */
  requestPermission?: PermissionResolver;
};

/** The fields this renderer reads off a resolved catalog entry. */
type ResolvedPaywall = {
  id: string;
  name: string;
  moment: string;
  // Read only to report the presentation to `PaywallProvider`'s observer.
  audienceId?: number | null;
  billing?: "store" | "stripe";
  products?: Array<{ key: string; ios?: string; android?: string }>;
  elements: unknown;
  renderMode?: "elements" | "custom" | null;
  customScreenId?: string | null;
  customPayload?: Record<string, { ios?: string; android?: string }> | null;
  // Passed through to a custom screen's `paywall` prop, untouched.
  variantKey?: string | null;
  deploymentId?: number | null;
  splitId?: string | null;
  splitRevision?: number | null;
  assignment?: "split" | "single" | "no_id" | null;
  campaignId?: string | null;
  campaignRevision?: number | null;
};

/**
 * A paywall in flow position — the sibling of
 * `Pages/ComposableScreen/Renderer.tsx`, sharing its `OnboardingTemplate`
 * wrapper and `ScreenHost` construction, and the third consumer of
 * `ScreenRenderer` after that adapter and `PaywallHost`.
 *
 * The step's payload is one field, a `moments.key`. `get-paywalls` already
 * returns the catalog keyed by moment with the audience waterfall applied, so
 * resolving it is a lookup — which is why targeting and weighted A/B work here
 * with no new machinery and no wire change.
 *
 * HARD GATE: only a purchase advances (`shouldAdvanceOnComplete`). There are
 * exactly three exceptions, all structural, all of which SKIP the step rather
 * than trap the user — a paywall that cannot appear must not brick the funnel:
 * no `PaywallProvider`, a moment absent from a settled catalog, and a paywall
 * that cannot render (bad elements, or an unregistered custom screen).
 */
const PaywallStepRendererBase = ({
  step,
  onContinue,
  keyboardVerticalOffset,
  requestPermission,
}: ContentProps) => {
  const { theme } = useTheme();
  const { headerHeight } = useOnboardingHeaderHeight();
  const validated = useMemo(() => PaywallStepTypeSchema.parse(step), [step]);
  const { moment } = validated.payload;

  const { catalog, catalogStatus, isProviderMounted, customScreens } = usePaywall();
  const { observePresentation, client } = usePaywallHost();
  const { composableVariables, setComposableVariable } = useContext(OnboardingProgressContext);
  const { setVariable: setHeadlessVariable, customActions, products, navigation } =
    useContext(HeadlessProgressContext);

  const decision = useMemo(
    () =>
      resolvePaywallStepDecision<ResolvedPaywall>({
        isProviderMounted,
        catalog: catalog as { paywalls: Record<string, ResolvedPaywall> } | null,
        catalogStatus,
        moment,
      }),
    [isProviderMounted, catalog, catalogStatus, moment],
  );

  const paywall = decision.type === "show" ? decision.paywall : null;
  const isCustom = paywall?.renderMode === "custom";
  const customScreenId = (paywall?.customScreenId ?? "").trim();
  const CustomScreen = isCustom && customScreenId ? customScreens?.[customScreenId] : undefined;

  // Elements are parsed only for the elements path. A custom paywall's
  // `elements` is `[]` by construction and is never rendered, so parsing it
  // would be meaningless work whose failure would skip a perfectly good screen.
  const parsedElements = useMemo(
    () => (paywall && !isCustom ? ScreenElementsSchema.safeParse(paywall.elements) : null),
    [paywall, isCustom],
  );

  // Reports this step to `PaywallProvider`'s `observer` (surface
  // "paywall_step"). Starts only on a `show` decision, once per focused visit
  // (`navigation.useFocusEffect`, the `useOnboardingStep` precedent: a Stack
  // keeps an advanced step mounted and shows it again on back); see the hook
  // for the whole lifecycle. Declared BEFORE the skip effect below, so a
  // paywall that resolves and then cannot render is started before it is failed.
  const renderable = isCustom ? Boolean(CustomScreen) : Boolean(parsedElements?.success);
  const { beginPurchase, advance, fail, visit, isCurrentVisit, isVisiting, currentVisit } = usePaywallStepObservation(observePresentation, paywall, {
    renderable,
    useFocusEffect: navigation?.useFocusEffect,
  });

  // Every skip path, as one effect. Each logs the diagnosis rather than
  // skipping quietly: a silently skipped paywall in a paid funnel is the most
  // expensive thing this file could do without saying so.
  useEffect(() => {
    if (decision.type === "no-provider") {
      console.error(
        `[Paywall step] "${validated.name}" names moment "${moment}", but no PaywallProvider is ` +
          "mounted above this onboarding, so no paywall can ever load. SKIPPING the step so the " +
          "user is not trapped. Mount it above OnboardingProvider: <PaywallProvider client={client} " +
          "productProvider={…}><App/></PaywallProvider>.",
      );
      onContinue();
      return;
    }
    if (decision.type === "unknown-moment") {
      const available = Object.keys(catalog?.paywalls ?? {})
        .map((k) => `"${k}"`)
        .join(", ");
      console.error(
        `[Paywall step] "${validated.name}" names moment "${moment}", which is not in the paywall ` +
          `catalog. SKIPPING the step so the user is not trapped. Moments available: ` +
          `${available || "(none)"}. Likely causes: the key is mis-typed, the paywall was never ` +
          "published, or the moment's audience waterfall matched nothing for this user (a moment " +
          "with no catch-all audience serves nothing to unmatched users).",
      );
      onContinue();
      return;
    }
    if (isCustom && !CustomScreen) {
      const registered = Object.keys(customScreens ?? {})
        .map((k) => `"${k}"`)
        .join(", ");
      console.error(
        `[Paywall step] The paywall for moment "${moment}" renders a custom screen, but ` +
          (customScreenId
            ? `no screen is registered under "${customScreenId}". `
            : "the studio gave it no customScreenId at all. ") +
          `SKIPPING the step so the user is not trapped. Registered ids: ${registered || "(none)"}. ` +
          "Pass the screen via <PaywallProvider customScreens={{ … }} />.",
      );
      fail("unknown-custom-screen");
      onContinue();
      return;
    }
    if (parsedElements && !parsedElements.success) {
      console.error(
        `[Paywall step] The paywall for moment "${moment}" has elements that failed validation, so ` +
          "it cannot render. SKIPPING the step so the user is not trapped. This is a data problem " +
          "in the authored paywall — fix it in the studio.",
        parsedElements.error,
      );
      fail("parse-error");
      onContinue();
    }
  }, [
    decision.type,
    validated.name,
    moment,
    catalog,
    isCustom,
    CustomScreen,
    customScreenId,
    customScreens,
    parsedElements,
    onContinue,
    fail,
  ]);

  const setVariableAndSync = useCallback(
    (key: string, entry: ComposableVariableEntry) => {
      setComposableVariable(key, entry);
      setHeadlessVariable(key, entry.value);
    },
    [setComposableVariable, setHeadlessVariable],
  );

  // THE GATE. `ScreenHost.complete` is how every authored action reports an
  // outcome, so filtering here is what makes "only a purchase advances" true
  // without tracking purchases anywhere. A custom screen gets `completeCustom`
  // below, the same gate plus its transaction, so the gate applies identically
  // to it.
  const complete = useCallback(
    (outcome?: CompleteOutcome) => {
      // A custom screen's own `complete({status:"cancelled"})` never passes the
      // gate, but it is the store outcome `present()` would report, so record
      // it before the gate (r1-6). An elements purchase is already recorded by
      // `observedProducts` below; recording it twice is harmless (a settled purchase is never overwritten).
      if (outcome?.status === "cancelled") beginPurchase()(outcome);
      if (!shouldAdvanceOnComplete(outcome)) return;
      // Status only: the elements path never reports a transaction (#287).
      advance(outcome && { status: outcome.status });
      onContinue();
    },
    [onContinue, beginPurchase, advance],
  );

  // A custom screen's `complete`, the only one that may carry the purchase
  // `transaction` its billing SDK made (#287). Same gate and recording as
  // `complete` above; the transaction rides on the advance, which forwards it
  // only with `purchased`. Separate so an authored or custom action on the
  // elements path cannot report one through the open `CompleteOutcome`.
  //
  // BOUND TO ITS VISIT (#287 round 2), as `PaywallProvider` binds the Modal's
  // `complete` to its presentation: a Stack keeps this step mounted after a
  // blur, so a screen's async purchase from one visit can call the `complete`
  // it captured after the user came back. That call never ends the visit on
  // screen now and never carries its transaction there (it describes a
  // purchase visit 2 did not show). One exception, so a payer is never
  // stranded (round 3): a stale `purchased` still advances, but only while the
  // step is focused, so it never navigates from a screen the user is not on.
  // Every other stale call does nothing. `takeTransaction` reads the
  // transaction so a throwing one costs only itself.
  //
  // AT MOST ONE `onContinue` PER VISIT on this path (round 4), whichever branch
  // gets there first: a stale `purchased` and the current visit's own landing
  // in one tick would otherwise advance a push-based router two steps. The
  // current visit's call still ends its presentation either way. Keyed by
  // visit id, so the next visit starts fresh.
  const advancedOnVisit = useRef<number | null>(null);
  const completeCustom = useCallback<CustomPaywallScreenProps["complete"]>(
    (outcome) => {
      const continueOnce = (v: number) => {
        if (advancedOnVisit.current === v) return;
        advancedOnVisit.current = v;
        onContinue();
      };
      if (!isCurrentVisit(visit)) {
        const now = currentVisit();
        if (outcome?.status === "purchased" && isVisiting() && advancedOnVisit.current !== now) {
          console.warn(
            "[Paywall step] A custom screen reported a purchase from an earlier visit of this step; " +
              "advancing so the user is not stranded, without reporting it on the visit now on screen.",
          );
          continueOnce(now);
        }
        return;
      }
      const transaction = takeTransaction(outcome);
      if (outcome?.status === "cancelled") beginPurchase()(outcome);
      if (!shouldAdvanceOnComplete(outcome)) return;
      advance(outcome && { status: outcome.status, transaction });
      continueOnce(visit);
    },
    [onContinue, beginPurchase, advance, isCurrentVisit, isVisiting, currentVisit, visit],
  );

  // The step's own purchases, recorded so the observer's `end()` reports what
  // the store did (`purchased` with the slot, or `cancelled`). Wraps the runtime
  // rather than reading the provider's per-`present()` tracking, which a step is
  // not part of. `beginPurchase` runs BEFORE the await, binding the result to
  // the presentation open when the purchase started (the provider's own
  // purchase wrapper does the same): a result that settles after the step
  // blurred or unmounted still ends THAT presentation (a late purchase counts),
  // and never reaches a later one.
  const observedProducts = useMemo(
    () =>
      products && {
        ...products,
        purchase: async (key: string) => {
          const record = beginPurchase();
          let result: Awaited<ReturnType<typeof products.purchase>>;
          try {
            result = await products.purchase(key);
          } catch (error) {
            // Settle it anyway: a step left with this purchase in flight waits
            // for it to settle (a late purchase counts), and a rejection is a
            // settle with no store outcome, which the mirrors map to nothing.
            record({ status: "error" });
            throw error;
          }
          record(result);
          return result;
        },
      },
    [products, beginPurchase],
  );

  const host: ScreenHost = useMemo(
    () => ({
      variables: composableVariables,
      setVariable: setVariableAndSync,
      complete,
      customActions,
      products: observedProducts,
      // A paywall step opening ANOTHER paywall is out of scope for now; the
      // engine requires the field, so this is an explicit no-op rather than an
      // accidental one.
      presentPaywall: () => {},
      requestPermission,
      keyboardVerticalOffset: keyboardVerticalOffset ?? headerHeight,
    }),
    [
      composableVariables,
      setVariableAndSync,
      complete,
      customActions,
      observedProducts,
      requestPermission,
      keyboardVerticalOffset,
      headerHeight,
    ],
  );

  // Narrowed to a plain value (or null) so the JSX below needs no non-null
  // assertion — `safeParse`'s union does not narrow through the early returns.
  const elements = parsedElements?.success ? parsedElements.data : null;

  // Dev hook (`setPaywallDevHook`): shown once the resolved paywall's content
  // is what renders below, custom screen or element tree. Called BEFORE the
  // early returns (Rules of Hooks).
  const shownViewRef = usePaywallShownNotifier({
    shown: Boolean(paywall) && (isCustom ? Boolean(CustomScreen) : Boolean(elements)),
    paywall: paywall && {
      id: paywall.id,
      name: paywall.name,
      renderMode: isCustom ? "custom" : "elements",
      customScreenId: isCustom ? customScreenId : null,
    },
    client,
  });

  const spinner = (
    <View style={[styles.center, { backgroundColor: theme.colors.neutral.lowest }]}>
      <ActivityIndicator />
    </View>
  );

  // Loading, or one of the skip cases whose effect above has fired and is one
  // tick from unmounting. A spinner is the honest thing to show in all of them.
  if (!paywall) return spinner;

  // The inner boundary exists to REPORT a render-time crash as
  // `end(error, render-error)`: the outer `withErrorBoundary` sits above this
  // component, so a crash caught there unmounts it and could only ever read as
  // a dismissal. Same `ErrorBoundary`, same `stepType`, wrapping the whole
  // output — the fallback the user sees is the one they saw before.
  // Keyed by paywall id, as `PaywallHost` keys its content
  // (`UI/Paywall/PaywallHost.tsx:384,399`): a revalidation that swaps the
  // variant after a crash remounts the boundary and renders the new one rather
  // than A's fallback forever (r1-7). The presentation itself is not restarted
  // by the swap (see the hook), so the new variant is shown unreported.
  const template = (children: React.ReactNode) => (
    <ErrorBoundary
      key={paywall.id}
      stepType="PaywallStep"
      onError={() => fail("render-error")}
    >
      <OnboardingTemplate
        step={validated as unknown as OnboardingStepType}
        onContinue={onContinue}
        theme={theme}
        disableTopPadding
      >
        {/* The view a paywall dev hook captures: the paywall alone, not the
            template chrome. `flex: 1` inside the template's `flex: 1`
            container, so the content lays out exactly as without it.
            Collapsable (no native view on Android) unless a hook is there to
            capture it. */}
        <View ref={shownViewRef} collapsable={!hasPaywallDevHook()} style={styles.flex}>
          {children}
        </View>
      </OnboardingTemplate>
    </ErrorBoundary>
  );

  if (isCustom) {
    if (!CustomScreen) return spinner;
    return template(
      <CustomScreen
        payload={paywall.customPayload ?? {}}
        complete={completeCustom}
        paywall={{
          id: paywall.id,
          name: paywall.name,
          moment: paywall.moment,
          customScreenId,
          variantKey: paywall.variantKey,
          deploymentId: paywall.deploymentId,
          splitId: paywall.splitId,
          splitRevision: paywall.splitRevision,
          assignment: paywall.assignment,
          campaignId: paywall.campaignId,
          campaignRevision: paywall.campaignRevision,
        }}
      />,
    );
  }

  if (!elements) return spinner;
  return template(<ScreenRenderer elements={elements} host={host} />);
};

export const PaywallStepRenderer = withErrorBoundary(PaywallStepRendererBase, "PaywallStep");

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  flex: { flex: 1 },
});
