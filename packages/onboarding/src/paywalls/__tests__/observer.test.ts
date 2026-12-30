import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  openPaywallPresentation,
  sanitizePaywallTransaction,
  type PaywallObserver,
  type PaywallPresentationSource,
} from "../observer";

const PAYWALL: PaywallPresentationSource = {
  id: "pw-1",
  moment: "onboarding_end",
  audienceId: 42,
  billing: "store",
  products: [
    { key: "annual", ios: "com.app.annual.ios", android: "com.app.annual.android" },
    { key: "monthly", ios: "com.app.monthly" },
  ],
};

const recordingObserver = () => {
  const calls: Array<[string, unknown?]> = [];
  const observer: PaywallObserver = {
    start: (info) => {
      calls.push(["start", info]);
      return {
        shown: () => void calls.push(["shown"]),
        end: (outcome) => void calls.push(["end", outcome]),
      };
    },
  };
  return { observer, calls };
};

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("openPaywallPresentation — the served arm on start() (#237)", () => {
  const startInfo = (extra: Partial<PaywallPresentationSource>) => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, { ...PAYWALL, ...extra }, "present", "ios");
    return calls[0][1] as Record<string, unknown>;
  };

  it("carries a served variant's key, and its deploymentId as a decimal string", () => {
    expect(startInfo({ variantKey: "b", deploymentId: 42 })).toMatchObject({ variantKey: "b", deploymentId: "42" });
  });

  it("carries the reserved main key for the parent paywall", () => {
    expect(startInfo({ variantKey: "main", deploymentId: 7 })).toMatchObject({ variantKey: "main", deploymentId: "7" });
  });

  it("keeps a deploymentId of 0 rather than treating it as absent", () => {
    expect(startInfo({ variantKey: "b", deploymentId: 0 })).toMatchObject({ deploymentId: "0" });
  });

  it("carries the key alone when the server sent no deploymentId", () => {
    const info = startInfo({ variantKey: "b", deploymentId: null });
    expect(info.variantKey).toBe("b");
    expect(Object.keys(info)).not.toContain("deploymentId");
  });

  it.each([
    ["an older server (both absent)", {}],
    ["a null variantKey", { variantKey: null, deploymentId: null }],
    ["an empty variantKey", { variantKey: "", deploymentId: 42 }],
    ["a deploymentId with no variantKey", { deploymentId: 42 }],
  ])("sets neither key for %s", (_label, extra) => {
    const info = startInfo(extra as Partial<PaywallPresentationSource>);
    expect(Object.keys(info)).not.toContain("variantKey");
    expect(Object.keys(info)).not.toContain("deploymentId");
  });
});

describe("openPaywallPresentation — the served split on start()", () => {
  const KEYS = ["splitId", "splitRevision", "assignment"];
  const splitOf = (extra: Partial<PaywallPresentationSource>, surface: "present" | "paywall_step" = "present") => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, { ...PAYWALL, ...extra }, surface, "ios");
    return Object.fromEntries(
      Object.entries(calls[0][1] as Record<string, unknown>).filter(([k]) => KEYS.includes(k))
    );
  };
  const SPLIT = { splitId: "s-1", splitRevision: 3, assignment: "split" } as const;

  it.each(["present", "paywall_step"] as const)("carries all three on the %s surface, without needing an arm", (surface) => {
    expect(splitOf(SPLIT, surface)).toEqual(SPLIT);
  });

  it("carries no_id with the split it could not draw", () => {
    expect(splitOf({ ...SPLIT, assignment: "no_id" })).toEqual({ ...SPLIT, assignment: "no_id" });
  });

  it("leaves the null ids of a single candidate unset", () => {
    expect(splitOf({ splitId: null, splitRevision: null, assignment: "single" })).toEqual({ assignment: "single" });
  });

  it.each([
    ["an older server or an entry cached by an older SDK", {}],
    ["nulls", { splitId: null, splitRevision: null, assignment: null }],
    ["ids with no assignment", { splitId: "s-1", splitRevision: 3 }],
  ])("sets no key for %s", (_label, extra) => {
    expect(splitOf(extra)).toEqual({});
  });
});

describe("openPaywallPresentation — the served campaign on start()", () => {
  const campaignOf = (extra: Partial<PaywallPresentationSource>, surface: "present" | "paywall_step" = "present") => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, { ...PAYWALL, ...extra }, surface, "ios");
    return Object.fromEntries(
      Object.entries(calls[0][1] as Record<string, unknown>).filter(([k]) => k.startsWith("campaign"))
    );
  };

  it.each(["present", "paywall_step"] as const)("carries it on the %s surface, with or without a split", (surface) => {
    const campaign = { campaignId: "c-1", campaignRevision: 4 };
    expect(campaignOf(campaign, surface)).toEqual(campaign);
  });

  it.each([
    ["an older server", {}],
    ["a project without campaigns", { campaignId: null, campaignRevision: null }],
    ["a revision with no id", { campaignRevision: 4 }],
  ])("sets no key for %s", (_label, extra) => {
    expect(campaignOf(extra)).toEqual({});
  });
});

describe("openPaywallPresentation — the info handed to start()", () => {
  it("stringifies audienceId, defaults renderMode to elements, and names the surface", () => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, PAYWALL, "present", "ios");
    expect(calls).toEqual([
      [
        "start",
        {
          moment: "onboarding_end",
          paywallId: "pw-1",
          audienceId: "42",
          renderMode: "elements",
          billing: "store",
          surface: "present",
        },
      ],
    ]);
    // variantKey, deploymentId and onboardingRun stay UNSET, not undefined-valued.
    const info = calls[0][1] as Record<string, unknown>;
    expect(Object.keys(info)).not.toContain("variantKey");
    expect(Object.keys(info)).not.toContain("deploymentId");
    expect(Object.keys(info)).not.toContain("onboardingRun");
  });

  it("keeps a null audienceId null, passes renderMode custom through, and defaults a missing billing to store", () => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(
      observer,
      { id: "pw-2", moment: "m", audienceId: null, renderMode: "custom" },
      "paywall_step",
      "android"
    );
    expect(calls[0][1]).toMatchObject({
      audienceId: null,
      renderMode: "custom",
      billing: "store",
      surface: "paywall_step",
    });
  });
});

describe("openPaywallPresentation — once-guards", () => {
  it("calls end() exactly once, however often it is asked", () => {
    const { observer, calls } = recordingObserver();
    const p = openPaywallPresentation(observer, PAYWALL, "present", "ios");
    p.end({ status: "dismissed" });
    p.end({ status: "error", reason: "render-error" });
    p.end({ status: "purchased" }, "annual");
    expect(calls.filter(([n]) => n === "end")).toEqual([["end", { status: "dismissed" }]]);
  });

  it("calls shown() at most once, and never after end()", () => {
    const { observer, calls } = recordingObserver();
    const p = openPaywallPresentation(observer, PAYWALL, "present", "ios");
    p.shown();
    p.shown();
    expect(calls.filter(([n]) => n === "shown")).toHaveLength(1);

    const { observer: o2, calls: c2 } = recordingObserver();
    const q = openPaywallPresentation(o2, PAYWALL, "present", "ios");
    q.end({ status: "dismissed" });
    q.shown();
    expect(c2.map(([n]) => n)).toEqual(["start", "end"]);
  });
});

describe("openPaywallPresentation — the outcome handed to end()", () => {
  it("forwards an error reason as a string and sends no transaction", () => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, PAYWALL, "present", "ios").end({
      status: "error",
      reason: "host-never-presented",
    });
    expect(calls[1]).toEqual(["end", { status: "error", reason: "host-never-presented" }]);
  });

  it("resolves a purchase's productId from the purchased slot for the running platform", () => {
    const ios = recordingObserver();
    openPaywallPresentation(ios.observer, PAYWALL, "present", "ios").end({ status: "purchased" }, "annual");
    expect(ios.calls[1]).toEqual([
      "end",
      { status: "purchased", transaction: { productId: "com.app.annual.ios" } },
    ]);

    const android = recordingObserver();
    openPaywallPresentation(android.observer, PAYWALL, "present", "android").end(
      { status: "purchased" },
      "annual"
    );
    expect(android.calls[1]).toEqual([
      "end",
      { status: "purchased", transaction: { productId: "com.app.annual.android" } },
    ]);
  });

  it("resolves productId against the paywall the purchase was made on, when it differs from the one started", () => {
    // A variant swap keeps one presentation (started on PAYWALL) but the user
    // bought on the variant shown after it, whose slot has its own store id.
    const swapped: PaywallPresentationSource = {
      ...PAYWALL,
      id: "pw-2",
      products: [{ key: "annual", ios: "com.app.annual.b" }],
    };
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, PAYWALL, "paywall_step", "ios").end(
      { status: "purchased" },
      "annual",
      swapped
    );
    expect(calls[0]).toEqual(["start", expect.objectContaining({ paywallId: "pw-1" })]);
    expect(calls[1]).toEqual(["end", { status: "purchased", transaction: { productId: "com.app.annual.b" } }]);
  });

  it("omits transaction entirely when no id resolves (unknown key, empty platform slot, web, no key)", () => {
    for (const [key, platform] of [
      ["nope", "ios"],
      ["monthly", "android"],
      ["annual", "web"],
      [undefined, "ios"],
    ] as const) {
      const { observer, calls } = recordingObserver();
      openPaywallPresentation(observer, PAYWALL, "present", platform).end({ status: "purchased" }, key);
      expect(calls[1]).toEqual(["end", { status: "purchased" }]);
    }
  });

  it("never sends a transaction with a status other than purchased", () => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, PAYWALL, "present", "ios").end({ status: "cancelled" }, "annual");
    expect(calls[1]).toEqual(["end", { status: "cancelled" }]);
  });
});

describe("openPaywallPresentation — a hostile observer cannot hurt the caller", () => {
  it("is a silent no-op with no observer at all", () => {
    const p = openPaywallPresentation(undefined, PAYWALL, "present", "ios");
    expect(() => {
      p.shown();
      p.end({ status: "dismissed" });
    }).not.toThrow();
  });

  it("accepts a start() that returns void, or a non-handle", () => {
    for (const returned of [undefined, null, 42, "x", {}, { shown: 1, end: 2 }]) {
      const observer = { start: () => returned } as unknown as PaywallObserver;
      const p = openPaywallPresentation(observer, PAYWALL, "present", "ios");
      expect(() => {
        p.shown();
        p.end({ status: "dismissed" });
      }).not.toThrow();
    }
  });

  it("swallows a throw from start(), shown() and end()", () => {
    const boom = () => {
      throw new Error("observer bug");
    };
    const throwingStart = { start: boom } as unknown as PaywallObserver;
    expect(() => openPaywallPresentation(throwingStart, PAYWALL, "present", "ios")).not.toThrow();

    const throwingHandle: PaywallObserver = { start: () => ({ shown: boom, end: boom }) };
    const p = openPaywallPresentation(throwingHandle, PAYWALL, "present", "ios");
    expect(() => {
      p.shown();
      p.end({ status: "dismissed" });
    }).not.toThrow();
    expect(console.warn).toHaveBeenCalled();
  });

  it("tolerates an observer that is not an object, or whose start is not a function", () => {
    for (const observer of [42, "x", {}, { start: "nope" }]) {
      expect(() =>
        openPaywallPresentation(observer as unknown as PaywallObserver, PAYWALL, "present", "ios").end({
          status: "dismissed",
        })
      ).not.toThrow();
    }
  });

  it("swallows a rejected promise returned by an async observer", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const observer = {
        start: () => ({
          shown: () => Promise.reject(new Error("async shown")),
          end: () => Promise.reject(new Error("async end")),
        }),
      } as unknown as PaywallObserver;
      const p = openPaywallPresentation(observer, PAYWALL, "present", "ios");
      p.shown();
      p.end({ status: "dismissed" });
      await new Promise((r) => setTimeout(r, 10));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});

describe("sanitizePaywallTransaction — what a custom screen may report (#287)", () => {
  it("keeps non-empty string ids and restored: true", () => {
    expect(
      sanitizePaywallTransaction({
        originalTransactionIdentifier: "2000000123",
        purchaseToken: "tok",
        productId: "com.app.annual.ios",
        restored: true,
      })
    ).toEqual({
      originalTransactionIdentifier: "2000000123",
      purchaseToken: "tok",
      productId: "com.app.annual.ios",
      restored: true,
    });
  });

  it("drops non-string and empty ids, a restored that is not true, and unknown fields", () => {
    expect(
      sanitizePaywallTransaction({
        originalTransactionIdentifier: 2000000123,
        purchaseToken: "",
        productId: "com.app.annual.ios",
        restored: "true",
        price: 9.99,
      })
    ).toEqual({ productId: "com.app.annual.ios" });
    expect(sanitizePaywallTransaction({ productId: "p", restored: false })).toEqual({ productId: "p" });
    expect(sanitizePaywallTransaction({ productId: "p", restored: 1 })).toEqual({ productId: "p" });
  });

  it("returns undefined for a non-object, an array, or an object with nothing left", () => {
    for (const value of [undefined, null, "tx", 42, true, ["a"], {}, { productId: "" }, { restored: false }]) {
      expect(sanitizePaywallTransaction(value)).toBeUndefined();
    }
  });
});

describe("openPaywallPresentation — a transaction reported by a custom screen (#287)", () => {
  const reported = { originalTransactionIdentifier: "2000000123", productId: "com.app.annual.ios" };

  it("forwards it, sanitized, with a purchased end", () => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, PAYWALL, "present", "ios").end({ status: "purchased" }, null, null, {
      ...reported,
      restored: "yes",
      extra: 1,
    });
    expect(calls[1]).toEqual(["end", { status: "purchased", transaction: reported }]);
  });

  it("never forwards it with an end other than purchased", () => {
    for (const status of ["dismissed", "cancelled", "error"] as const) {
      const { observer, calls } = recordingObserver();
      openPaywallPresentation(observer, PAYWALL, "present", "ios").end({ status }, null, null, reported);
      expect(calls[1]).toEqual(["end", { status }]);
    }
  });

  it("omits transaction entirely when nothing survives sanitizing", () => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, PAYWALL, "present", "ios").end({ status: "purchased" }, null, null, {
      productId: 1,
    });
    expect(calls[1]).toEqual(["end", { status: "purchased" }]);
  });

  it("with a recorded purchase, adds the reported ids only when the reported productId is present and equal", () => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, PAYWALL, "present", "ios").end({ status: "purchased" }, "annual", null, {
      originalTransactionIdentifier: "2000000123",
      productId: "com.app.annual.ios",
    });
    expect(calls[1]).toEqual([
      "end",
      { status: "purchased", transaction: { originalTransactionIdentifier: "2000000123", productId: "com.app.annual.ios" } },
    ]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("with a recorded purchase, drops reported ids that name no productId, with a warning", () => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, PAYWALL, "present", "ios").end({ status: "purchased" }, "annual", null, {
      originalTransactionIdentifier: "2000000123",
    });
    expect(calls[1]).toEqual(["end", { status: "purchased", transaction: { productId: "com.app.annual.ios" } }]);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("never merges restored onto a recorded purchase, even for the same product", () => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, PAYWALL, "present", "ios").end({ status: "purchased" }, "annual", null, {
      originalTransactionIdentifier: "2000000123",
      productId: "com.app.annual.ios",
      restored: true,
    });
    expect(calls[1]).toEqual([
      "end",
      { status: "purchased", transaction: { originalTransactionIdentifier: "2000000123", productId: "com.app.annual.ios" } },
    ]);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("with a recorded purchase that resolves no store id here, drops the reported ids rather than replace it", () => {
    for (const reportedTx of [{ originalTransactionIdentifier: "2000000123" }, { productId: "com.app.other" }]) {
      vi.mocked(console.warn).mockClear();
      const { observer, calls } = recordingObserver();
      // `monthly` has no android id: a purchase is recorded, but names nothing on this platform.
      openPaywallPresentation(observer, PAYWALL, "present", "android").end(
        { status: "purchased" },
        "monthly",
        null,
        reportedTx
      );
      expect(calls[1]).toEqual(["end", { status: "purchased" }]);
      expect(console.warn).toHaveBeenCalledTimes(1);
    }
  });

  it("with a recorded purchase of a DIFFERENT product, keeps the recorded one alone and drops the reported ids", () => {
    const { observer, calls } = recordingObserver();
    openPaywallPresentation(observer, PAYWALL, "present", "ios").end({ status: "purchased" }, "annual", null, {
      originalTransactionIdentifier: "2000000123",
      productId: "com.app.monthly",
    });
    expect(calls[1]).toEqual(["end", { status: "purchased", transaction: { productId: "com.app.annual.ios" } }]);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("com.app.monthly"));
  });
});

describe("openPaywallPresentation — a hostile reported transaction costs only the transaction (#287 round 2)", () => {
  const hostile = () => {
    const revocable = Proxy.revocable({}, {});
    revocable.revoke();
    return [
      revocable.proxy,
      Object.defineProperty({}, "originalTransactionIdentifier", {
        enumerable: true,
        get() {
          throw new Error("getter bug");
        },
      }),
    ];
  };

  it("sanitizes a throwing getter or a revoked proxy to undefined", () => {
    for (const value of hostile()) expect(sanitizePaywallTransaction(value)).toBeUndefined();
  });

  it("still reaches the observer exactly once, without a transaction", () => {
    for (const value of hostile()) {
      const { observer, calls } = recordingObserver();
      const p = openPaywallPresentation(observer, PAYWALL, "present", "ios");
      expect(() => p.end({ status: "purchased" }, "annual", null, value)).not.toThrow();
      p.end({ status: "dismissed" });
      expect(calls.slice(1)).toEqual([
        ["end", { status: "purchased", transaction: { productId: "com.app.annual.ios" } }],
      ]);
    }
  });
});
