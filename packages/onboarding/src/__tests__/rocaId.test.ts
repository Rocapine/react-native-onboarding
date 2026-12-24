import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROCA_ID_MAX_LENGTH, ROCA_ID_TIMEOUT_MS, resolveRocaId } from "../rocaId";

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("resolveRocaId", () => {
  it("resolves a string, a sync getter and an async getter, trimmed", async () => {
    expect(await resolveRocaId("roca-1")).toBe("roca-1");
    expect(await resolveRocaId(() => " roca-2\n")).toBe("roca-2");
    expect(await resolveRocaId(async () => "roca-3")).toBe("roca-3");
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ["omitted", undefined],
    ["null", null],
    ["empty", ""],
    ["blank", "   "],
    ["a getter with nothing yet", () => undefined],
  ])("resolves nothing, silently, when %s", async (_label, option) => {
    expect(await resolveRocaId(option)).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it("keeps an id at the limit and drops a longer one", async () => {
    expect(await resolveRocaId("x".repeat(ROCA_ID_MAX_LENGTH))).toHaveLength(ROCA_ID_MAX_LENGTH);
    expect(await resolveRocaId("x".repeat(ROCA_ID_MAX_LENGTH + 1))).toBeUndefined();
  });

  it.each([
    ["a newline inside", "secret\nX-Evil: 1"],
    ["a character a header cannot carry", "secret-✓"],
    ["a non-string", { secret: 1 } as unknown as string],
  ])("drops %s with a warning that never prints it", async (_label, option) => {
    expect(await resolveRocaId(option)).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret");
  });

  it("resolves nothing when the getter throws or rejects", async () => {
    expect(
      await resolveRocaId(() => {
        throw new Error("not ready");
      }),
    ).toBeUndefined();
    expect(await resolveRocaId(() => Promise.reject(new Error("not ready")))).toBeUndefined();
  });

  it("stops waiting for a getter that never settles", async () => {
    vi.useFakeTimers();
    const pending = resolveRocaId(() => new Promise<string>(() => {}));
    await vi.advanceTimersByTimeAsync(ROCA_ID_TIMEOUT_MS);
    expect(await pending).toBeUndefined();
  });
});
