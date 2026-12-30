import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
    removeItem: vi.fn(async () => {}),
    getAllKeys: vi.fn(async () => []),
    multiRemove: vi.fn(async () => {}),
  },
}));

import { OnboardingStudioClient } from "../OnboardingStudioClient";
import type { OnboardingMetadata, StudioApiVersion, StudioAssignment } from "../types";
import type { Paywall, PaywallCatalog } from "../paywalls/types";
import type { CustomPaywallScreenProps } from "../paywalls/customScreens";
import { isReservedUserPropertyKey } from "../userProperties/reserved";

const respond = (body: unknown) => ({
  ok: true,
  status: 200,
  statusText: "OK",
  json: async () => body,
  headers: { get: () => null },
});

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue(respond({ metadata: {}, steps: [], paywalls: {} }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const request = (i = 0) => {
  const [url, init] = fetchMock.mock.calls[i] as [string, RequestInit | undefined];
  return { url: new URL(url), headers: new Headers(init?.headers) };
};

describe.each([
  [
    "getSteps",
    "/get-onboarding-steps-v2",
    (c: OnboardingStudioClient, p?: Record<string, string>) => c.getSteps({ locale: "en" }, p),
  ],
  [
    "getPaywalls",
    "/get-paywalls-v2",
    (c: OnboardingStudioClient, p?: Record<string, string>) => c.getPaywalls({ locale: "en" }, p),
  ],
] as const)("%s on the v2 API", (_name, path, fetchWith) => {
  it("calls the v2 endpoint, on a custom baseUrl too", async () => {
    await fetchWith(new OnboardingStudioClient("proj-1", {}));
    await fetchWith(new OnboardingStudioClient("proj-1", { baseUrl: "https://host.test/api" }));
    expect(request(0).url.pathname.endsWith(path)).toBe(true);
    expect(request(1).url.pathname).toBe(`/api${path}`);
  });

  it("sends rocaId as X-Roca-Id next to the assignment id, never on the URL", async () => {
    await fetchWith(new OnboardingStudioClient("proj-1", { assignmentId: "user-1", rocaId: () => "roca-1" }));
    const { url, headers } = request();
    expect(headers.get("X-Roca-Id")).toBe("roca-1");
    expect(headers.get("X-Assignment-Id")).toBe("user-1");
    expect(url.href).not.toContain("roca-1");
  });

  it("reads the getter on every request", async () => {
    let id: string | undefined;
    const client = new OnboardingStudioClient("proj-1", { rocaId: () => id });
    await fetchWith(client);
    id = "roca-late";
    await fetchWith(client);
    expect(request(0).headers.has("X-Roca-Id")).toBe(false);
    expect(request(1).headers.get("X-Roca-Id")).toBe("roca-late");
  });

  it("without a rocaId sends exactly the headers it sent before", async () => {
    await fetchWith(new OnboardingStudioClient("proj-1", { assignmentId: "user-1" }));
    expect([...request().headers.keys()]).toEqual(["x-assignment-id"]);
  });

  it("drops an audience param named rocaId", async () => {
    await fetchWith(new OnboardingStudioClient("proj-1", {}), { rocaId: "spoofed" });
    expect(request().url.searchParams.has("rocaId")).toBe(false);
    expect(request().headers.has("X-Roca-Id")).toBe(false);
  });

  it("still serves when the getter throws", async () => {
    const client = new OnboardingStudioClient("proj-1", {
      rocaId: () => {
        throw new Error("not ready");
      },
    });
    await expect(fetchWith(client)).resolves.toBeTruthy();
    expect(request().headers.has("X-Roca-Id")).toBe(false);
  });
});

it("reserves the rocaId name", () => {
  expect(isReservedUserPropertyKey("rocaId")).toBe(true);
});

it.each([
  ["getSteps", (c: OnboardingStudioClient, params: Record<string, string>) => c.getSteps({ locale: "en" }, params as never)],
  ["getPaywalls", (c: OnboardingStudioClient, params: Record<string, string>) => c.getPaywalls({ locale: "en" }, params as never)],
] as const)("%s always sends the device's platform, whatever the host's params say", async (_name, fetchWith) => {
  // v2 answers 400 without one.
  const client = new OnboardingStudioClient("proj-1", {});
  await fetchWith(client, {});
  await fetchWith(client, { platform: "" });
  await fetchWith(client, { platform: "windows" });
  expect([0, 1, 2].map((i) => request(i).url.searchParams.getAll("platform"))).toEqual([["ios"], ["ios"], ["ios"]]);
});

describe("split fields on the payloads", () => {
  it("are optional and nullable everywhere", () => {
    expectTypeOf<OnboardingMetadata["apiVersion"]>().toEqualTypeOf<StudioApiVersion | null | undefined>();
    expectTypeOf<PaywallCatalog["metadata"]["apiVersion"]>().toEqualTypeOf<StudioApiVersion | null | undefined>();
    type Split = {
      splitId?: string | null;
      splitRevision?: number | null;
      assignment?: StudioAssignment | null;
      campaignId?: string | null;
      campaignRevision?: number | null;
    };
    type Keys = keyof Split;
    expectTypeOf<Pick<OnboardingMetadata, Keys>>().toEqualTypeOf<Split>();
    expectTypeOf<Pick<Paywall, Keys>>().toEqualTypeOf<Split>();
    expectTypeOf<Pick<CustomPaywallScreenProps["paywall"], Keys>>().toEqualTypeOf<Split>();
  });

  it("come through getSteps and getPaywalls untouched, null included", async () => {
    const split = { splitId: "s-1", splitRevision: 2, assignment: "split", campaignId: "c-1", campaignRevision: 4 };
    const single = { splitId: null, splitRevision: null, assignment: "single", campaignId: null, campaignRevision: null };
    fetchMock.mockResolvedValueOnce(respond({ metadata: { id: "o", apiVersion: "2", ...split }, steps: [] }));
    const client = new OnboardingStudioClient("proj-1", {});
    expect((await client.getSteps({ locale: "en" })).data.metadata).toMatchObject({ apiVersion: "2", ...split });

    fetchMock.mockResolvedValueOnce(
      respond({ metadata: { apiVersion: "2_dual" }, paywalls: { a: split, b: single }, fonts: null }),
    );
    const { data } = await client.getPaywalls({ locale: "en" });
    expect(data.metadata.apiVersion).toBe("2_dual");
    expect(data.paywalls.a).toMatchObject(split);
    expect(data.paywalls.b).toMatchObject(single);
  });
});
