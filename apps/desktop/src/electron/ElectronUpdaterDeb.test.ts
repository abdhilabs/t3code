import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as ElectronUpdater from "./ElectronUpdater.ts";

it.effect("refuses direct installation rather than invoking a deb installer", () =>
  Effect.gen(function* () {
    const updater = yield* ElectronUpdater.ElectronUpdater;
    const error = yield* updater
      .quitAndInstall({
        isSilent: true,
        isForceRunAfter: true,
      })
      .pipe(Effect.flip);
    assert.instanceOf(error, ElectronUpdater.ElectronUpdaterQuitAndInstallError);
    assert.equal(error.channel, null);
    assert.equal(error.isSilent, true);
    assert.equal(error.isForceRunAfter, true);
  }).pipe(Effect.provide(ElectronUpdater.layer)),
);
