import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  EventId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ProviderDriverKind,
  RunId,
  ThreadId,
  TurnItemId,
  PlanId,
  type OrchestrationV2TurnItem,
  type OrchestrationV2AppThread,
  type OrchestrationV2Run,
  type OrchestrationV2StoredEvent,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectionMaintenance from "../orchestration-v2/ProjectionMaintenance.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectDocs from "./ProjectDocs.ts";
import * as ProjectMemory from "./ProjectMemory.ts";
import { assert, it } from "@effect/vitest";
import { memorySlug, memoryThreadPrefix, serializeMemory } from "./memoryEntry.ts";

it.each([
  ["thread:12345678-1234-1234-1234-123456789abc", "12345678"],
  ["12345678-without-colon", "12345678"],
  ["thread:abc", "hbb1648c5"],
  ["thread:!?@#$%^a", "h3073ecfb"],
  ["nested:thread:abcdefgh-rest", "abcdefgh"],
  ["thread:ab!cd_-$remaining", "abcd_-"],
])("uses a portable memory filename handle for %s", (thread, expected) => {
  assert.strictEqual(memoryThreadPrefix(thread), expected);
});

it("uses a bounded path-safe slug with a fallback", () => {
  assert.strictEqual(memorySlug("  Fix: Cache / ../ 🧠  "), "fix-cache");
  assert.strictEqual(memorySlug("🧠 / .."), "run");
  assert.isAtMost(memorySlug("a".repeat(200)).length, 64);
});

it("serializes untrusted metadata safely and keeps unknown metrics unknown", () => {
  const text = serializeMemory({
    thread: "thread\nstatus: forged",
    run: "run-1",
    title: 'Fix "cache"\n---',
    date: "2026-12-12T12:34:56+00:00",
    provider: "codex",
    model: "sol",
    status: "failed",
    duration: null,
    files: ["src/a:b.ts"],
    commits: [],
    changed: ["Fixed cache\n# forged"],
    next: [],
  });
  assert.isTrue(text.startsWith('---\nrun: "run-1"\n'));
  assert.include(text, 'thread: "thread\\nstatus: forged"');
  assert.include(text, 'tests: {"ran":null,"failed":null}');
  assert.include(text, 'files: ["src/a:b.ts"]');
  assert.include(text, "- Fixed cache # forged");
  assert.strictEqual(
    text.slice(text.indexOf("\n---\n") + 5),
    "\nChanged:\n- Fixed cache # forged\n",
  );
  assert.include(text, 'duration: "unknown"');
});

it.effect.each([
  "disabled",
  "broken",
  "defect",
  "blocked",
  "details",
  "custom-provider",
  "removed-provider",
  "shutdown",
  "shutdown-blocked",
  "deleted",
] as const)("contains automatic memory work (%s) and provides a deterministic drain", (mode) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const base = yield* fs.makeTempDirectoryScoped();
    const now = DateTime.makeUnsafe("2026-12-12T12:00:00Z");
    const threadId = ThreadId.make("abcdefgh-thread");
    const projectId = ProjectId.make("memory-unit");
    const provider = ProviderInstanceId.make(mode.endsWith("provider") ? "office-codex" : "codex");
    const thread = {
      id: threadId,
      projectId,
      title: "Fix cache",
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      modelSelection: { instanceId: provider, model: "sol" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: "/workspace",
      activeProviderThreadId: null,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    } satisfies OrchestrationV2AppThread;
    const run = {
      id: RunId.make("unit-run"),
      threadId,
      ordinal: 1,
      providerInstanceId: provider,
      modelSelection: thread.modelSelection,
      providerThreadId: null,
      userMessageId: MessageId.make("unit-message"),
      rootNodeId: null,
      activeAttemptId: null,
      status: mode === "deleted" ? "cancelled" : "completed",
      requestedAt: now,
      startedAt: now,
      completedAt: now,
      checkpointId: null,
      contextHandoffId: null,
    } satisfies OrchestrationV2Run;
    const event = {
      sequence: 1,
      commandId: null,
      event: {
        type: "run.updated",
        id: EventId.make("unit-event"),
        threadId,
        occurredAt: now,
        payload: run,
      },
    } satisfies OrchestrationV2StoredEvent;
    const warnings: Array<unknown> = [];
    const logger = Logger.make(({ logLevel, fiber }) => {
      if (logLevel === "Warn")
        warnings.push(fiber.getRef(References.CurrentLogAnnotations)["threadId"]);
    });
    const entered = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const closing = yield* Deferred.make<void>();
    const cancelled = yield* Deferred.make<void>();
    const docLayer = ProjectDocs.layer.pipe(
      Layer.provide(
        Layer.succeed(FileSystem.FileSystem, {
          ...fs,
          writeFileString: (target, content, options) => {
            const write = fs.writeFileString(target, content, options);
            if (!target.includes("/memory/") || !target.endsWith(".md")) return write;
            if (mode === "defect") return Effect.die("broken store defect");
            if (mode === "blocked" || mode.startsWith("shutdown"))
              return Deferred.succeed(entered, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(write),
                Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined)),
              );
            return write;
          },
        }),
      ),
    );
    const stores = Layer.mergeAll(
      ProjectionStore.layer,
      ProjectStore.layer,
      ProjectionMaintenance.layer,
      docLayer,
    );
    const testLayer = ProjectMemory.layer.pipe(
      Layer.provideMerge(stores),
      Layer.provide(
        ServerSettings.layerTest({
          ...(mode === "custom-provider"
            ? {
                providerInstances: {
                  [provider]: { driver: ProviderDriverKind.make("codex"), enabled: true },
                },
              }
            : {}),
          projectSettingsOverrides: { [projectId]: { autoMemoryEnabled: mode !== "disabled" } },
        }),
      ),
      Layer.provide(Sqlite.layerMemory),
      Layer.provide(ServerConfig.layerTest(base, base)),
      Layer.provide(
        Layer.merge(Logger.layer([logger]), Layer.succeed(References.MinimumLogLevel, "Info")),
      ),
    );
    const program = Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      yield* projections.apply({
        type: "thread.created",
        id: EventId.make("unit-thread"),
        threadId,
        occurredAt: now,
        payload: thread,
      });
      if (mode === "details" || mode === "deleted") {
        const baseItem = {
          threadId,
          runId: run.id,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          title: null,
          parentItemId: null,
          startedAt: now,
          completedAt: now,
          status: "completed",
          createdAt: now,
          updatedAt: now,
        } as const;
        const planId = PlanId.make("unit-plan");
        const items = [
          {
            ...baseItem,
            id: TurnItemId.make("files"),
            ordinal: 1,
            type: "file_change",
            fileName: "2 files",
            changes: [
              { operation: "update", path: "/workspace/src/cache.ts" },
              { operation: "update", path: "/outside/ignore.ts" },
            ],
          },
          {
            ...baseItem,
            id: TurnItemId.make("declined-file"),
            ordinal: 6,
            type: "file_change",
            fileName: "src/declined.ts",
            toolNonExecutionKind: "declined",
          },
          {
            ...baseItem,
            id: TurnItemId.make("failed-patch"),
            ordinal: 7,
            type: "file_change",
            fileName: "src/failed.ts",
            status: "failed",
          },
          {
            ...baseItem,
            id: TurnItemId.make("proposed-patch"),
            ordinal: 8,
            type: "file_change",
            fileName: "src/proposed.ts",
            status: "running",
          },
          {
            ...baseItem,
            id: TurnItemId.make("todo-old"),
            ordinal: 2,
            type: "todo_list",
            planId,
            steps: [{ id: "1", text: "Fix cache", status: "pending" }],
          },
          {
            ...baseItem,
            id: TurnItemId.make("todo-new"),
            ordinal: 3,
            type: "todo_list",
            planId,
            steps: [
              { id: "1", text: "Fix cache", status: "completed" },
              { id: "2", text: "Review cache", status: "pending" },
            ],
          },
          {
            ...baseItem,
            id: TurnItemId.make("commit"),
            ordinal: 4,
            type: "command_execution",
            input: "git commit -m fix",
            output: "[main abcdef1] fix\n 1 file changed",
            exitCode: 0,
          },
          {
            ...baseItem,
            id: TurnItemId.make("claude-commit"),
            ordinal: 9,
            type: "command_execution",
            input: "git commit -m claude",
            output: "[main c1a0de1] claude success",
          },
          {
            ...baseItem,
            id: TurnItemId.make("failed-commit"),
            ordinal: 10,
            type: "command_execution",
            input: "git commit -m failed",
            output: "[main bad0001] failure",
            status: "failed",
          },
          {
            ...baseItem,
            id: TurnItemId.make("nonzero-commit"),
            ordinal: 11,
            type: "command_execution",
            input: "git commit -m failed",
            output: "[main bad0002] failure",
            exitCode: 1,
          },
          {
            ...baseItem,
            id: TurnItemId.make("declined-commit"),
            ordinal: 12,
            type: "command_execution",
            input: "git commit -m declined",
            output: "[main bad0003] declined",
            exitCode: 0,
            toolNonExecutionKind: "declined",
          },
          {
            ...baseItem,
            id: TurnItemId.make("error-output-commit"),
            ordinal: 13,
            type: "command_execution",
            input: "git commit -m failed",
            output: "[main bad0004] failure",
            outputIndicatesFailure: true,
          },
          {
            ...baseItem,
            id: TurnItemId.make("old-commit"),
            ordinal: 5,
            type: "command_execution",
            input: "git log -1",
            output: "[main deadbee] prior work",
            exitCode: 0,
          },
        ] satisfies ReadonlyArray<OrchestrationV2TurnItem>;
        for (const item of items)
          yield* projections.apply({
            type: "turn-item.updated",
            id: EventId.make(`item-${item.id}`),
            threadId,
            occurredAt: now,
            payload: item,
          });
      }
      if (mode === "broken") {
        yield* fs.makeDirectory(`${base}/docs`, { recursive: true });
        yield* fs.symlink(base, `${base}/docs/${projectId}`);
      }
      const memory = yield* ProjectMemory.ProjectMemory;
      if (mode === "deleted") {
        const snapshots = yield* memory.prepare([event]);
        yield* projections.apply({
          type: "thread.deleted",
          id: EventId.make("delete-thread"),
          threadId,
          occurredAt: now,
          payload: { ...thread, deletedAt: now },
        });
        const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
        yield* maintenance.purgeDeletedThread(threadId);
        assert.notStrictEqual((yield* projections.getThread(threadId)).title, "Fix cache");
        assert.lengthOf(
          (yield* projections.getThreadRecords(threadId, ["turnItems"])).turnItems,
          0,
        );
        yield* memory.schedule(snapshots);
      } else yield* memory.schedule(yield* memory.prepare([event]));
      if (mode.startsWith("shutdown")) {
        yield* Deferred.await(entered);
        yield* Deferred.succeed(closing, undefined);
        return;
      }
      if (mode === "blocked") {
        yield* Deferred.await(entered);
        yield* Deferred.succeed(release, undefined);
      }
      yield* memory.drain;
      assert.deepEqual(warnings, mode === "broken" || mode === "defect" ? [threadId] : []);
      if (mode.endsWith("provider")) {
        const docs = yield* ProjectDocs.ProjectDocs;
        const file = (yield* docs.list(projectId)).find((file) =>
          file.path.endsWith("fix-cache.md"),
        )!;
        assert.include(
          yield* docs.read(projectId, file.path),
          `provider: "${mode === "custom-provider" ? "codex" : "unknown"}"`,
        );
      }
      if (mode === "details" || mode === "deleted") {
        const docs = yield* ProjectDocs.ProjectDocs;
        const file = (yield* docs.list(projectId)).find((file) =>
          file.path.endsWith("fix-cache.md"),
        )!;
        const content = yield* docs.read(projectId, file.path);
        assert.include(content, 'duration: "0ms"');
        assert.include(content, 'files: ["src/cache.ts"]');
        assert.include(content, 'commits: ["abcdef1","c1a0de1"]');
        assert.include(content, "Changed:\n- Fix cache");
        assert.include(content, "Next:\n- Review cache");
        assert.notInclude(content, "- Fix cache\n- Review cache");
        assert.notInclude(content, "deadbee");
        if (mode === "deleted") {
          assert.include(content, 'status: "aborted"');
          assert.strictEqual(
            (yield* docs.log(projectId))[0]?.message,
            "memory: Fix cache (2026-12-12)",
          );
        }
      }
      if (mode === "disabled") assert.isFalse(yield* fs.exists(`${base}/docs/${projectId}`));
    }).pipe(Effect.provide(testLayer));
    if (mode.startsWith("shutdown")) {
      const fiber = yield* program.pipe(Effect.forkChild);
      yield* Deferred.await(closing);
      yield* TestClock.adjust("1 millis");
      assert.isUndefined(fiber.pollUnsafe(), "shutdown waits for its pending memory capture");
      if (mode === "shutdown") yield* Deferred.succeed(release, undefined);
      else yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(fiber);
      const file = `${base}/docs/${projectId}/memory/2026-12-12-abcdefgh-fix-cache.md`;
      assert.strictEqual(yield* fs.exists(file), mode === "shutdown");
      assert.strictEqual(yield* Deferred.isDone(cancelled), mode === "shutdown-blocked");
      if (mode === "shutdown") {
        const vcs = yield* VcsProcess.VcsProcess;
        const log = yield* vcs.run({
          operation: "test",
          command: "git",
          args: ["log", "-1", "--format=%s"],
          cwd: `${base}/docs/${projectId}`,
        });
        assert.include(log.stdout, "memory: Fix cache (2026-12-12)");
      }
    } else yield* program;
  }).pipe(
    Effect.scoped,
    Effect.provide(
      VcsProcess.layer.pipe(
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest)),
      ),
    ),
  ),
);
