/**
 * Property names a host may NOT use, because `OnboardingStudioClient` puts them
 * on the querystring itself.
 *
 * Three of them — `moment`, `now` and `appleReview` — are server-owned audience
 * variables: the server sets them per request. They mirror the server's own
 * list of server-owned names (`moment`, `now`, `appleReview`), which strips
 * any client-supplied value (a client supplying `now` is self-selecting into a
 * time-gated audience).
 *
 * The others are the params the client writes on every request: `projectId`,
 * `platform`, the request identity (`appVersion`, `build`, `sdkVersion`,
 * `environment` — see `requestIdentity.ts`), `assignmentId` (see
 * `assignmentId.ts`), `rocaId` (see `rocaId.ts`), `draft`, `locale`, `omitNulls`.
 * The client adds user params FIRST, then writes its own with
 * `URLSearchParams.set`, which replaces any same-named user param (and removes
 * a user `appVersion`/`build` when it has none of its own to send):
 *
 *     Object.entries(userDefinedParams).forEach(([k, v]) => urlParams.append(k, v));
 *     urlParams.set("projectId", this.projectId);
 *
 * It used to `append` them, and the server's two readers disagree about which
 * duplicate wins: `url.searchParams.get("projectId")` returns the FIRST
 * occurrence (the user's value — so the request resolved the wrong project, or
 * 400ed), while `Object.fromEntries(...)` is last-wins. `set` closes that on the
 * wire, but a user property that silently loses to the SDK's value is still a
 * bug in the host, so this is where it gets refused.
 *
 * A store whose whole purpose is to let a host name keys freely makes that a
 * plausible accident. Refusing — rather than prefixing or escaping — keeps the
 * wire format unchanged and puts the warning at the call site responsible.
 */
export const RESERVED_USER_PROPERTY_KEYS = [
  "projectId",
  "platform",
  "appVersion",
  "build",
  "sdkVersion",
  "environment",
  "assignmentId",
  "rocaId",
  "draft",
  "locale",
  "omitNulls",
  "moment",
  "now",
  "appleReview",
] as const;

export type ReservedUserPropertyKey = (typeof RESERVED_USER_PROPERTY_KEYS)[number];

/** Exact match, never a prefix — `projectIdentifier` is a perfectly good property. */
export const isReservedUserPropertyKey = (key: string): boolean =>
  (RESERVED_USER_PROPERTY_KEYS as readonly string[]).includes(key);
