import { describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  intentLifecycleReducer,
  isActionableIntentStatus,
  isSubmittedIntentStatus,
  pollIntentLifecycle,
  submittedIntentStatus,
  type IntentLifecycleState,
} from "./intentLifecycle.ts";
import { AGENT_INTENT_STATUSES, type AgentIntentRecord } from "./intentPage.ts";

describe("intent statuses", () => {
  // Status, actionable, submitted, status after this app's accepted broadcast.
  const statuses = [
    ["created", true, false, "broadcast"],
    ["crafted", true, false, "broadcast"],
    ["signed", false, true, "broadcast"],
    ["broadcast", false, true, "broadcast"],
    ["success", false, true, "success"],
    ["failed", false, true, "failed"],
    ["rejected", false, false, "broadcast"],
    ["cancelled", false, false, "broadcast"],
    ["expired", false, false, "broadcast"],
  ] as const;

  it("covers every status", () => {
    expect(statuses.map(([status]) => status)).toEqual([...AGENT_INTENT_STATUSES]);
  });

  it.each(statuses)("classifies %s", (status, actionable, submitted, afterBroadcast) => {
    expect(isActionableIntentStatus(status)).toBe(actionable);
    expect(isSubmittedIntentStatus(status)).toBe(submitted);
    expect(submittedIntentStatus(status)).toBe(afterBroadcast);
  });

  it("treats a status a newer BFF adds as neither actionable nor submitted", () => {
    expect(isActionableIntentStatus("queued")).toBe(false);
    expect(isSubmittedIntentStatus("queued")).toBe(false);
    expect(submittedIntentStatus("queued")).toBe("broadcast");
  });
});

describe("intentLifecycleReducer", () => {
  it("keeps the receipt while the lifecycle reaches a terminal status", () => {
    let state: IntentLifecycleState = intentLifecycleReducer(
      { lifecycle: "crafted" },
      { type: "RECEIPT", transactionId: "0xtx" },
    );
    expect(state).toEqual({
      lifecycle: "broadcast",
      broadcastAccepted: true,
      transactionId: "0xtx",
    });

    state = intentLifecycleReducer(state, { type: "LIFECYCLE", lifecycle: "broadcast" });
    state = intentLifecycleReducer(state, { type: "LIFECYCLE", lifecycle: "failed" });
    expect(state).toEqual({ lifecycle: "failed", broadcastAccepted: true, transactionId: "0xtx" });
    expect(intentLifecycleReducer(state, { type: "LIFECYCLE", lifecycle: "broadcast" })).toBe(
      state,
    );
  });

  it("keeps the first terminal status after an accepted broadcast", () => {
    let state: IntentLifecycleState = intentLifecycleReducer(
      { lifecycle: "crafted" },
      { type: "ACCEPTED" },
    );
    state = intentLifecycleReducer(state, { type: "LIFECYCLE", lifecycle: "success" });

    expect(intentLifecycleReducer(state, { type: "LIFECYCLE", lifecycle: "failed" })).toBe(state);
  });

  it.each(["created", "crafted", "signed", "rejected", "expired"] as const)(
    "ignores a late %s status once the broadcast was accepted",
    (lateStatus) => {
      const state = intentLifecycleReducer(
        { lifecycle: "crafted" },
        { type: "RECEIPT", transactionId: "0xtx" },
      );

      expect(intentLifecycleReducer(state, { type: "LIFECYCLE", lifecycle: lateStatus })).toBe(
        state,
      );
    },
  );

  it.each(["created", "crafted", "signed"] as const)(
    "ignores a late %s status once the broadcast was accepted without a receipt",
    (lateStatus) => {
      const state = intentLifecycleReducer({ lifecycle: "crafted" }, { type: "ACCEPTED" });

      expect(state).toEqual({ lifecycle: "broadcast", broadcastAccepted: true });
      expect(intentLifecycleReducer(state, { type: "LIFECYCLE", lifecycle: lateStatus })).toBe(
        state,
      );
      expect(intentLifecycleReducer(state, { type: "LIFECYCLE", lifecycle: "success" })).toEqual({
        lifecycle: "success",
        broadcastAccepted: true,
      });
    },
  );

  it.each(["success", "failed"] as const)(
    "follows any change of a %s intent this app didn't broadcast",
    (terminalStatus) => {
      expect(
        intentLifecycleReducer(
          { lifecycle: terminalStatus },
          { type: "LIFECYCLE", lifecycle: "created" },
        ),
      ).toEqual({ lifecycle: "created" });
    },
  );

  it("keeps the app's own fields", () => {
    const state = { lifecycle: "crafted", deviceAction: { status: "pending" } } as const;
    const accepted = intentLifecycleReducer(state, { type: "ACCEPTED" });

    expect(accepted).toEqual({
      lifecycle: "broadcast",
      broadcastAccepted: true,
      deviceAction: { status: "pending" },
    });
    expectTypeOf(accepted.lifecycle).toEqualTypeOf<AgentIntentRecord["status"]>();
    expectTypeOf(accepted.deviceAction).toEqualTypeOf<{ readonly status: "pending" }>();
    expect(intentLifecycleReducer(accepted, { type: "LIFECYCLE", lifecycle: "success" })).toEqual({
      lifecycle: "success",
      broadcastAccepted: true,
      deviceAction: { status: "pending" },
    });
    expect(intentLifecycleReducer(state, { type: "LIFECYCLE", lifecycle: "signed" })).toEqual({
      lifecycle: "signed",
      deviceAction: { status: "pending" },
    });
    expect(intentLifecycleReducer(state, { type: "RECEIPT", transactionId: "0xtx" })).toEqual({
      lifecycle: "broadcast",
      broadcastAccepted: true,
      transactionId: "0xtx",
      deviceAction: { status: "pending" },
    });
  });

  it("keeps a terminal status on a late receipt and records its transaction", () => {
    expect(
      intentLifecycleReducer({ lifecycle: "success" }, { type: "RECEIPT", transactionId: "0xtx" }),
    ).toEqual({ lifecycle: "success", broadcastAccepted: true, transactionId: "0xtx" });
  });

  it("keeps a terminal status on a repeated acceptance", () => {
    let state: IntentLifecycleState = intentLifecycleReducer(
      { lifecycle: "crafted" },
      { type: "ACCEPTED" },
    );
    state = intentLifecycleReducer(state, { type: "LIFECYCLE", lifecycle: "failed" });

    expect(intentLifecycleReducer(state, { type: "ACCEPTED" })).toEqual({
      lifecycle: "failed",
      broadcastAccepted: true,
    });
  });
});

describe("pollIntentLifecycle", () => {
  it.each(["success", "failed"] as const)("reads until the intent is %s", async (status) => {
    const refresh = vi
      .fn()
      .mockResolvedValueOnce({ status: "broadcast" })
      .mockResolvedValue({ status });
    const wait = vi.fn(async () => {});
    const onRefreshed = vi.fn();

    await pollIntentLifecycle({ intentId: "intent-1", refresh, wait, onRefreshed });

    expect(refresh).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledWith("intent-1");
    expect(onRefreshed.mock.calls).toEqual([[{ status: "broadcast" }], [{ status }]]);
  });

  it("doesn't read again once the app stopped following the run during the wait", async () => {
    let current = true;
    const refresh = vi.fn(async () => ({ status: "broadcast" as const }));

    await pollIntentLifecycle({
      intentId: "intent-1",
      refresh,
      wait: async () => {
        current = false;
      },
      isCurrentRun: () => current,
      onRefreshed: vi.fn(),
    });

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("stops a run the app no longer follows before applying a late read", async () => {
    let resolveRefresh!: (value: { status: "success" }) => void;
    const refresh = vi.fn(
      () =>
        new Promise<{ status: "success" }>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    let current = true;
    const onRefreshed = vi.fn();
    const polling = pollIntentLifecycle({
      intentId: "intent-1",
      attempts: 3,
      refresh,
      wait: vi.fn(async () => {}),
      isCurrentRun: () => current,
      onRefreshed,
    });

    current = false;
    resolveRefresh({ status: "success" });
    await polling;

    expect(onRefreshed).not.toHaveBeenCalled();
  });

  it("bounds failed reads, one second apart", async () => {
    const refresh = vi.fn(async () => {
      throw new Error("temporary failure");
    });
    const wait = vi.fn(async () => {});

    await pollIntentLifecycle({
      intentId: "intent-1",
      attempts: 3,
      refresh,
      wait,
      onRefreshed: vi.fn(),
    });

    expect(refresh).toHaveBeenCalledTimes(3);
    expect(wait.mock.calls).toEqual([[1_000], [1_000]]);
  });

  it("reads 8 times by default", async () => {
    const refresh = vi.fn(async () => ({ status: "broadcast" as const }));

    await pollIntentLifecycle({
      intentId: "intent-1",
      refresh,
      wait: async () => {},
      onRefreshed: vi.fn(),
    });

    expect(refresh).toHaveBeenCalledTimes(8);
  });

  it("waits one second between reads by default", async () => {
    vi.useFakeTimers();
    try {
      const refresh = vi
        .fn()
        .mockResolvedValueOnce({ status: "broadcast" })
        .mockResolvedValue({ status: "success" });
      const polling = pollIntentLifecycle({ intentId: "intent-1", refresh, onRefreshed: vi.fn() });

      await vi.advanceTimersByTimeAsync(999);
      expect(refresh).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      await polling;
      expect(refresh).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects when the app's callback throws, without reading again", async () => {
    const refresh = vi.fn(async () => ({ status: "broadcast" as const }));
    const failure = new Error("cache update failed");

    await expect(
      pollIntentLifecycle({
        intentId: "intent-1",
        refresh,
        wait: async () => {},
        onRefreshed: () => {
          throw failure;
        },
      }),
    ).rejects.toBe(failure);
    expect(refresh).toHaveBeenCalledOnce();
  });
});
