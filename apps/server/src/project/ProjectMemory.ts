/**
 * Best-effort automatic memory: no durable outbox or hard-crash recovery.
 * Abrupt exit or capture exceeding the bounded shutdown drain can lose pending entries.
 */
import type { OrchestrationV2Run, OrchestrationV2StoredEvent } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProjectDocs from "./ProjectDocs.ts";
import type { MemoryEntry } from "./memoryEntry.ts";

export interface SettledMemory {
  readonly projectId: string;
  readonly entry: MemoryEntry;
}

export class ProjectMemory extends Context.Service<
  ProjectMemory,
  {
    readonly prepare: (
      events: ReadonlyArray<OrchestrationV2StoredEvent>,
    ) => Effect.Effect<ReadonlyArray<SettledMemory>>;
    readonly schedule: (memories: ReadonlyArray<SettledMemory>) => Effect.Effect<void>;
    readonly drain: Effect.Effect<void>;
  }
>()("t3/project/ProjectMemory") {}

const make = Effect.gen(function* () {
  const docs = yield* ProjectDocs.ProjectDocs;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const path = yield* Path.Path;
  const pending = yield* FiberSet.make<void>();
  // Register after FiberSet so graceful shutdown drains before its interrupting finalizer.
  yield* Effect.addFinalizer(() =>
    FiberSet.awaitEmpty(pending).pipe(
      Effect.interruptible,
      Effect.timeoutOption("5 seconds"),
      Effect.flatMap((result) =>
        Option.isNone(result)
          ? Effect.logWarning("Automatic project memory shutdown drain timed out")
          : Effect.void,
      ),
    ),
  );
  // Publication can carry a SQL transaction; workers use their construction context.
  const context = yield* Effect.context<never>();
  const prepareRun = Effect.fn("ProjectMemory.prepareRun")(function* (run: OrchestrationV2Run) {
    const thread = yield* projections.getThread(run.threadId);
    const currentSettings = yield* settings.getSettings;
    if (currentSettings.projectSettingsOverrides[thread.projectId]?.autoMemoryEnabled === false)
      return;
    const { turnItems } = yield* projections.getThreadRecords(run.threadId, ["turnItems"], {
      turnItemRunId: run.id,
    });
    const project = yield* projects.get(thread.projectId);
    const cwd = thread.worktreePath ?? Option.getOrUndefined(project)?.workspaceRoot;
    const changedPaths = turnItems.flatMap((item) =>
      item.type !== "file_change" ||
      item.status !== "completed" ||
      item.toolNonExecutionKind !== undefined
        ? []
        : item.changes?.length
          ? item.changes.flatMap((change) => [
              change.path,
              ...(change.oldPath ? [change.oldPath] : []),
            ])
          : [item.fileName],
    );
    const files = [
      ...new Set(
        changedPaths.flatMap((changedPath) => {
          const file = path.isAbsolute(changedPath)
            ? cwd === undefined
              ? undefined
              : path.relative(cwd, changedPath)
            : path.normalize(changedPath);
          if (!file || path.isAbsolute(file) || file === ".." || file.startsWith(`..${path.sep}`))
            return [];
          return [file.replace(/\\/g, "/")];
        }),
      ),
    ];
    const plans = new Map<string, Extract<(typeof turnItems)[number], { type: "todo_list" }>>();
    for (const item of turnItems) {
      if (item.type !== "todo_list") continue;
      const previous = plans.get(item.planId);
      if (previous === undefined || item.ordinal >= previous.ordinal) plans.set(item.planId, item);
    }
    const todos = [...plans.values()].flatMap((item) => item.steps);
    const changed = todos.filter((step) => step.status === "completed").map((step) => step.text);
    const commits = turnItems.flatMap((item) =>
      item.type === "command_execution" &&
      item.status === "completed" &&
      item.toolNonExecutionKind === undefined &&
      item.outputIndicatesFailure !== true &&
      (item.exitCode === undefined || item.exitCode === 0) &&
      /^git\s+commit(?:\s|$)/.test(item.input.trim())
        ? [...(item.output ?? "").matchAll(/^\[[^\]\n]+ ([a-f0-9]{7,40})\]/gm)].map(
            (match) => match[1]!,
          )
        : [],
    );
    return {
      projectId: thread.projectId,
      entry: {
        run: run.id,
        thread: thread.id,
        title: thread.title,
        date: DateTime.formatIso(run.completedAt ?? (yield* DateTime.now)).replace(/Z$/, "+00:00"),
        provider: currentSettings.providerInstances[run.providerInstanceId]?.driver ?? "unknown",
        model: run.modelSelection.model,
        status: run.status === "cancelled" || run.status === "interrupted" ? "aborted" : run.status,
        duration:
          run.startedAt === null || run.completedAt === null
            ? null
            : Duration.format(DateTime.distance(run.startedAt, run.completedAt)),
        files,
        commits: [...new Set(commits)],
        changed: changed.length > 0 ? changed : files,
        next: todos.filter((step) => step.status !== "completed").map((step) => step.text),
      },
    } satisfies SettledMemory;
  });
  const prepare = Effect.fn("ProjectMemory.prepare")(function* (
    events: ReadonlyArray<OrchestrationV2StoredEvent>,
  ) {
    const memories: SettledMemory[] = [];
    for (const { event } of events) {
      if (
        event.type !== "run.updated" ||
        !["completed", "failed", "cancelled", "interrupted"].includes(event.payload.status)
      )
        continue;
      const memory = yield* prepareRun(event.payload).pipe(
        Effect.catchCause(() =>
          Effect.logWarning("Automatic project memory snapshot unavailable").pipe(
            Effect.annotateLogs({ threadId: event.threadId }),
            Effect.as(undefined),
          ),
        ),
      );
      if (memory !== undefined) memories.push(memory);
    }
    return memories;
  });
  const schedule = Effect.fn("ProjectMemory.schedule")(function* (
    memories: ReadonlyArray<SettledMemory>,
  ) {
    for (const { projectId, entry } of memories) {
      yield* docs.appendMemory(projectId, entry).pipe(
        Effect.catchCause(() =>
          Effect.logWarning("Automatic project memory unavailable").pipe(
            Effect.annotateLogs({ threadId: entry.thread }),
          ),
        ),
        Effect.provideContext(context),
        Effect.interruptible,
        FiberSet.run(pending, { startImmediately: false }),
      );
    }
  });
  return ProjectMemory.of({ prepare, schedule, drain: FiberSet.awaitEmpty(pending) });
});

export const layer = Layer.effect(ProjectMemory, make);
