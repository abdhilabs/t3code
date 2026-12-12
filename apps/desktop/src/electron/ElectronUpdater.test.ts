import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { make } from "./ElectronUpdater.ts";

it.effect("blocks checks, downloads and installers without loading electron-updater", () =>
  Effect.gen(function* () {
    yield* make.setFeedURL({ provider: "generic", url: "https://upstream.invalid" });
    yield* make.setAutoDownload(true);
    yield* make.setAutoInstallOnAppQuit(true);
    assert.isTrue(Result.isFailure(yield* make.checkForUpdates.pipe(Effect.result)));
    assert.isTrue(Result.isFailure(yield* make.downloadUpdate.pipe(Effect.result)));
    assert.isTrue(
      Result.isFailure(
        yield* make.quitAndInstall({ isSilent: true, isForceRunAfter: true }).pipe(Effect.result),
      ),
    );
  }),
);
