import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as DesktopUpdates from "./DesktopUpdates.ts";
import { makeHarness } from "./updatesTestHarness.ts";

describe("DesktopUpdates", () => {
  it.effect("hard-disables packaged fork updates even with a feed and update actions", () => {
    const harness = makeHarness({
      env: { T3CODE_DESKTOP_MOCK_UPDATES: "true" },
      policy: {
        mode: "auto",
        message: null,
        allowNightly: true,
        feedUrl: "https://upstream.invalid",
      },
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* updates.check("manual");
      yield* updates.download;
      yield* updates.install;
      yield* updates.installPrepared("1.2.4");
      yield* updates.setChannel("nightly");
      const state = yield* updates.getState;
      assert.equal(state.status, "disabled");
      assert.include(state.message ?? "", "TriCode");
      assert.equal(harness.checkCount(), 0);
      assert.equal(harness.downloadCount(), 0);
      assert.equal(harness.quitAndInstalls(), 0);
    }).pipe(Effect.scoped, Effect.provide(harness.layer));
  });
});
