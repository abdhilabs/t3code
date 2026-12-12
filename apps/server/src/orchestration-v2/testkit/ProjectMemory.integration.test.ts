import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, type ProviderReplayTranscript } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import { materializeReplayTranscriptWorkspace } from "@t3tools/provider-testing/replayTranscript";
import * as ProjectDocs from "../../project/ProjectDocs.ts";
import * as ProjectMemory from "../../project/ProjectMemory.ts";
import { ClaudeOrchestratorReplayHarness } from "../Adapters/ClaudeAdapterV2.testkit.ts";
import { CodexOrchestratorReplayHarness } from "../Adapters/CodexAdapterV2.testkit.ts";
import * as ProviderReplayHarness from "./ProviderReplayHarness.ts";
import { findReplayFixture, readReplayFixtureTranscript } from "./ProviderReplayFixtures.ts";
import { materializeFixtureInput } from "./fixtures/shared.ts";
import { provideDeterministicTestRuntime } from "./DeterministicRuntime.ts";
import { runOrchestratorV2Scenario } from "./OrchestratorScenario.ts";

const proveMemory = Effect.fn("proveMemory")(
  function* <Transcript extends ProviderReplayTranscript, E>(
    fixtureName: string,
    harness: ProviderReplayHarness.OrchestratorV2ProviderReplayHarness<Transcript, E>,
    statuses: ReadonlyArray<string>,
  ) {
    const fixture = findReplayFixture(fixtureName)!;
    const variant = fixture.providers.find((provider) => provider.driver === harness.driver)!;
    const workspace = yield* checkpointWorkspace("automatic-memory");
    const projectId = ProjectId.make("automatic-memory");
    const recorded = yield* readReplayFixtureTranscript(variant.transcriptFile);
    const additionalContext = Object.fromEntries(
      Object.entries({
        "AGENTS.md":
          "# Project instructions\n\nDocument instructions for agents working on this project.\n",
        "architecture.md": "# Architecture\n",
        "conventions.md": "# Conventions\n",
      }).map(([file, text]) => [
        `project-docs:${projectId}:${file}`,
        {
          kind: "untrusted",
          value: `<project-docs project="${projectId}" file="${file}">\n${text}\n</project-docs>`,
        },
      ]),
    );
    const transcript = yield* harness.decodeTranscript(
      materializeReplayTranscriptWorkspace(
        {
          ...recorded,
          entries: recorded.entries.map((entry) =>
            entry.type === "expect_outbound" &&
            Predicate.isObject(entry.frame) &&
            entry.frame.method === "turn/start" &&
            Predicate.isObject(entry.frame.params)
              ? {
                  ...entry,
                  frame: { ...entry.frame, params: { ...entry.frame.params, additionalContext } },
                }
              : entry,
          ),
        },
        workspace,
      ),
    );
    const materialized = yield* materializeFixtureInput({
      scenario: fixtureName,
      fixtureInput: fixture.buildInput(),
      driver: variant.driver,
      modelSelection: variant.modelSelection,
    }).pipe(Effect.provide(IdAllocator.layer), provideDeterministicTestRuntime);
    const scenario = {
      ...materialized,
      commands: materialized.commands.map((command) =>
        command.type === "thread.create" ? { ...command, projectId } : command,
      ),
      steps: materialized.steps.map((step) =>
        step.type === "dispatch" && step.command.type === "thread.create"
          ? { ...step, command: { ...step.command, projectId } }
          : step,
      ),
      name: `automatic-memory-${fixtureName}`,
      transcript,
      runtimePolicyOverride: { ...variant.runtimePolicyOverride, cwd: workspace },
    };
    yield* Effect.gen(function* () {
      if (harness.driver === "claudeAgent") {
        const docs = yield* ProjectDocs.ProjectDocs;
        const context = yield* docs.promptContext(projectId);
        for (const entry of transcript.entries) {
          if (
            entry.type !== "expect_outbound" ||
            !Predicate.isObject(entry.frame) ||
            entry.frame.type !== "prompt.offer" ||
            !Predicate.isObject(entry.frame.message) ||
            !Predicate.isObject(entry.frame.message.message)
          )
            continue;
          const message = entry.frame.message.message;
          if (typeof message.content !== "string") continue;
          Object.assign(message, {
            content: [
              ...context.map((item) => ({
                type: "text",
                text: `<external_${item.key} updated_at="${item.updatedAt}">${item.text}</external_${item.key}>`,
              })),
              { type: "text", text: message.content },
            ],
          });
        }
      }
      const result = yield* runOrchestratorV2Scenario(scenario);
      const memory = yield* ProjectMemory.ProjectMemory;
      yield* memory.drain;
      const docs = yield* ProjectDocs.ProjectDocs;
      const projection = [...result.projections.values()][0]!;
      const project = projection.thread.projectId;
      const files = (yield* docs.list(project)).filter(
        (file) => file.path.startsWith("memory/") && file.path.endsWith(".md"),
      );
      assert.lengthOf(files, statuses.length);
      if (statuses.length > 1) assert.isTrue(files.some((file) => file.path.endsWith("-2.md")));
      const history = yield* docs.log(project);
      assert.lengthOf(
        history.filter((commit) => commit.message.startsWith("memory: ")),
        statuses.length,
      );
      assert.deepEqual(
        projection.runs.map((run) => run.status),
        statuses,
      );
      for (const run of projection.runs) {
        const contents = yield* Effect.forEach(files, (file) => docs.read(project, file.path));
        const matches = contents.filter((text) =>
          text.includes(`run: ${JSON.stringify(run.id)}\n`),
        );
        assert.lengthOf(matches, 1);
        const status =
          run.status === "cancelled" || run.status === "interrupted" ? "aborted" : run.status;
        assert.include(matches[0]!, `status: "${status}"`);
      }
    }).pipe(
      Effect.provide(
        ProviderReplayHarness.layerProviderReplay(scenario, harness, {
          settings: ProviderReplayHarness.enabledInstanceSettings(variant),
        }),
      ),
      provideDeterministicTestRuntime,
    );
  },
  Effect.scoped,
  Effect.provide(NodeServices.layer),
);

it.effect(
  "commits memory for every actual completed run without overwriting a same-day thread entry",
  () => proveMemory("multi_turn", CodexOrchestratorReplayHarness, ["completed", "completed"]),
);
it.effect("commits memory for an actual aborted run", () =>
  proveMemory("turn_interrupt", CodexOrchestratorReplayHarness, ["interrupted"]),
);
it.effect("commits memory for an actual failed run and its successful followup", () =>
  proveMemory("claude_result_is_error", ClaudeOrchestratorReplayHarness, ["failed", "completed"]),
);
