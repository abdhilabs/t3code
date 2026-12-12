import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as ProjectDocs from "../../../project/ProjectDocs.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller, unavailable } from "../../threadAccess.ts";
import { MemoryToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(MemoryToolkit, {
  memory_append: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { caller } = yield* readCaller();
      if (caller === undefined) return yield* unavailable();
      const docs = yield* ProjectDocs.ProjectDocs;
      const settings = yield* ServerSettings.ServerSettingsService;
      const configured = yield* settings.getSettings.pipe(Effect.mapError(unavailable));
      const result = yield* docs
        .appendAgentMemory(
          caller.projectId,
          {
            thread: caller.id,
            date: DateTime.formatIso(yield* DateTime.now).replace(/Z$/, "+00:00"),
            provider: configured.providerInstances[caller.providerInstanceId]?.driver ?? "unknown",
            model: caller.modelSelection.model,
            kind: input.kind,
            title: input.title,
            body: input.body,
            files: input.files ?? [],
          },
          input.commit ?? true,
        )
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: error.reason === "invalid-input" ? "invalid_request" : "orchestration_error",
                message: error.message,
              }),
          ),
        );
      return { path: result.path, revision: result.revision?.slice(0, 8) ?? null };
    }).pipe(Effect.catchDefect(() => Effect.fail(unavailable()))),
  ),
});
