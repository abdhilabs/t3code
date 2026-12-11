import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId } from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as ProjectDocs from "../../project/ProjectDocs.ts";
import * as ProviderReplayHarness from "./ProviderReplayHarness.ts";
import { materializeFixtureInput } from "./fixtures/shared.ts";
import { provideDeterministicTestRuntime } from "./DeterministicRuntime.ts";
import { runOrchestratorV2Scenario } from "./OrchestratorScenario.ts";
import { assert, describe, it } from "@effect/vitest";
import * as Tracer from "effect/Tracer";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Logger from "effect/Logger";
import * as Layer from "effect/Layer";
import * as References from "effect/References";

import type { ProviderReplayTranscript } from "@t3tools/contracts";
import { materializeReplayTranscriptWorkspace } from "@t3tools/provider-testing/replayTranscript";
import { CodexOrchestratorReplayHarness } from "../Adapters/CodexAdapterV2.testkit.ts";
import {
  readReplayFixtureTranscript,
  findReplayFixture,
  itRunsReplayFixtures,
  runReplayFixture,
} from "./ProviderReplayFixtures.ts";

/** A transcript borrowed from another scenario names the thread after that scenario's title. */
const renameRecordedThread =
  (recordedScenario: string, scenario: string) =>
  (transcript: ProviderReplayTranscript): ProviderReplayTranscript => ({
    ...transcript,
    entries: transcript.entries.map((entry) =>
      entry.type === "expect_outbound" &&
      Predicate.isObject(entry.frame) &&
      entry.frame.method === "thread/name/set" &&
      Predicate.isObject(entry.frame.params) &&
      entry.frame.params.name === `Replay fixture: ${recordedScenario}`
        ? {
            ...entry,
            frame: {
              ...entry.frame,
              params: { ...entry.frame.params, name: `Replay fixture: ${scenario}` },
            },
          }
        : entry,
    ),
  });

describe("Codex replay fixtures", () => {
  itRunsReplayFixtures("codex", (input) =>
    runReplayFixture({
      ...input,
      harness: CodexOrchestratorReplayHarness,
      materializeWorkspace: (transcript, workspace) =>
        Effect.succeed(materializeReplayTranscriptWorkspace(transcript, workspace)),
      ...(input.driver.recordedScenario === undefined
        ? {}
        : {
            transformTranscript: renameRecordedThread(
              input.driver.recordedScenario,
              input.fixtureName,
            ),
          }),
    }),
  );

  it.effect.each([true, false])("records prompt delivery after Stop (received: %s)", (received) =>
    Effect.gen(function* () {
      const fixture = findReplayFixture("turn_interrupt")!;
      const driver = fixture.providers.find((provider) => provider.driver === "codex")!;
      const result = yield* runReplayFixture({
        fixtureName: fixture.name,
        buildInput: fixture.buildInput,
        driver,
        harness: CodexOrchestratorReplayHarness,
        materializeWorkspace: (transcript, workspace) =>
          Effect.succeed(materializeReplayTranscriptWorkspace(transcript, workspace)),
        // In the early-Stop trace Codex sends the same terminal notification without the user item.
        transformTranscript: (transcript) => ({
          ...transcript,
          entries: transcript.entries.filter(
            (entry) =>
              received ||
              entry.type !== "emit_inbound" ||
              (entry.label !== "item/started" && entry.label !== "item/completed"),
          ),
        }),
      });
      const projection = [...result.projections.values()][0];
      assert.equal(projection?.providerTurns[0]?.promptDropped, received ? undefined : true);
    }),
  );
});

it.effect(
  "persists recorded Codex snapshots through provider transactions in the real run consumer",
  () =>
    Effect.gen(function* () {
      const fixture = findReplayFixture("multi_turn")!;
      const driver = fixture.providers.find((provider) => provider.driver === "codex")!;
      const writes: number[] = [];
      const tracer = Tracer.make({
        span(options) {
          const span = new Tracer.NativeSpan(options);
          const end = span.end.bind(span);
          span.end = (time, exit) => {
            end(time, exit);
            if (span.name === "orchestrationV2.EventSink.providerBatch") {
              writes.push(Number(span.attributes.get("orchestration_v2.batch_writes")));
            }
          };
          return span;
        },
      });
      yield* runReplayFixture({
        fixtureName: fixture.name,
        buildInput: fixture.buildInput,
        driver,
        harness: CodexOrchestratorReplayHarness,
        materializeWorkspace: (transcript, workspace) =>
          Effect.succeed(materializeReplayTranscriptWorkspace(transcript, workspace)),
      }).pipe(Effect.withTracer(tracer), Effect.withTracerEnabled(true));
      assert.equal(
        writes.reduce((total, count) => total + count, 0),
        6,
      );
      assert.isTrue(writes.every((count) => count <= 3));
    }),
);

it.effect(
  "delivers project docs to the real Codex adapter through orchestrator run execution",
  () =>
    Effect.gen(function* () {
      const fixture = findReplayFixture("multi_turn")!;
      const variant = fixture.providers.find((provider) => provider.driver === "codex")!;
      const workspace = yield* checkpointWorkspace("project-docs-provider");
      const recorded = yield* readReplayFixtureTranscript(variant.transcriptFile);
      const projectId = ProjectId.make("project-docs-provider");
      const files = {
        "AGENTS.md": "DOCS_PROVIDER_SENTINEL",
        "architecture.md": "Architecture context",
        "conventions.md": "Conventions context",
      };
      const additionalContext = Object.fromEntries(
        Object.entries(files).map(([file, text]) => [
          `project-docs:${projectId}:${file}`,
          {
            kind: "untrusted",
            value: `<project-docs project="${projectId}" file="${file}">\n${text}\n</project-docs>`,
          },
        ]),
      );
      const transcript = yield* CodexOrchestratorReplayHarness.decodeTranscript(
        materializeReplayTranscriptWorkspace(
          {
            ...recorded,
            entries: recorded.entries.map((entry) => {
              if (
                entry.type !== "expect_outbound" ||
                !Predicate.isObject(entry.frame) ||
                entry.frame.method !== "turn/start" ||
                !Predicate.isObject(entry.frame.params)
              )
                return entry;
              return {
                ...entry,
                frame: { ...entry.frame, params: { ...entry.frame.params, additionalContext } },
              };
            }),
          },
          workspace,
        ),
      );
      const materialized = yield* materializeFixtureInput({
        scenario: "multi_turn",
        fixtureInput: fixture.buildInput(),
        driver: variant.driver,
        modelSelection: variant.modelSelection,
      }).pipe(Effect.provide(IdAllocator.layer), provideDeterministicTestRuntime);
      const injectedFiles: Array<string> = [];
      const logger = Logger.make(({ logLevel, message, fiber }) => {
        if (
          logLevel === "Info" &&
          Array.isArray(message) &&
          message.includes("Injected project documentation")
        ) {
          const filename = fiber.getRef(References.CurrentLogAnnotations)["filename"];
          if (typeof filename === "string") injectedFiles.push(filename);
        }
      });
      const scenario = {
        name: "project-docs/provider",
        transcript,
        commands: materialized.commands.map((command) =>
          command.type === "thread.create" ? { ...command, projectId } : command,
        ),
        steps: materialized.steps.map((step) =>
          step.type === "dispatch" && step.command.type === "thread.create"
            ? { ...step, command: { ...step.command, projectId } }
            : step,
        ),
        projectionThreadIds: materialized.projectionThreadIds,
        runtimePolicyOverride: { cwd: workspace },
      };
      yield* Effect.gen(function* () {
        const docs = yield* ProjectDocs.ProjectDocs;
        for (const [file, content] of Object.entries(files))
          yield* docs.write(projectId, file, content);
        yield* docs.write(projectId, "memory/private.md", "NEVER_DELIVER_MEMORY");
        const result = yield* runOrchestratorV2Scenario(scenario);
        assert.strictEqual([...result.projections.values()][0]?.runs.at(-1)?.status, "completed");
        assert.deepEqual([...new Set(injectedFiles)].sort(), Object.keys(files).sort());
      }).pipe(
        Effect.provide(
          ProviderReplayHarness.layerProviderReplay(scenario, CodexOrchestratorReplayHarness, {
            settings: ProviderReplayHarness.enabledInstanceSettings(variant),
          }).pipe(Layer.provideMerge(Logger.layer([logger]))),
        ),
        provideDeterministicTestRuntime,
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
