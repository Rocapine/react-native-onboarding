/**
 * `rocaId`: the Rocalytics id of this install, sent as the `X-Roca-Id` header
 * on every `getSteps` / `getPaywalls` request. The server draws an A/B split on
 * it, and it is the id analytics know the person by, so the arm served and the
 * results measured are about the same person.
 *
 * Unlike `assignmentId` there is no generated default: with no usable value the
 * header is not sent, and a split serves its Control without counting the
 * person as part of the test.
 */

export type RocaIdValue = string | null | undefined;

/** The `OnboardingStudioClientOptions.rocaId` option. */
export type RocaIdOption = RocaIdValue | (() => RocaIdValue | Promise<RocaIdValue>);

/** How long a host getter may take before the request leaves without the id. */
export const ROCA_ID_TIMEOUT_MS = 2000;
export const ROCA_ID_MAX_LENGTH = 128;

/** Printable ASCII only: `fetch` throws on a header value it cannot encode. */
const HEADER_SAFE = /^[\x21-\x7e]+$/;

/** Never throws and never waits past the bound. Warnings never carry the value. */
export const resolveRocaId = async (option: RocaIdOption): Promise<string | undefined> => {
  let raw: unknown = option;
  if (typeof option === "function") {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      raw = await Promise.race([
        Promise.resolve().then(option),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => {
            console.warn(
              `[roca-id] The rocaId getter did not settle within ${ROCA_ID_TIMEOUT_MS}ms; sending no rocaId for this request.`,
            );
            resolve(undefined);
          }, ROCA_ID_TIMEOUT_MS);
        }),
      ]);
    } catch (error) {
      console.warn("[roca-id] The rocaId getter threw; sending no rocaId for this request:", error);
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }
  if (raw === undefined || raw === null) return undefined;
  const id = typeof raw === "string" ? raw.trim() : undefined;
  if (id === "") return undefined;
  if (id === undefined || id.length > ROCA_ID_MAX_LENGTH || !HEADER_SAFE.test(id)) {
    console.warn(
      `[roca-id] rocaId must be a string of at most ${ROCA_ID_MAX_LENGTH} printable ASCII characters; sending none.`,
    );
    return undefined;
  }
  return id;
};
