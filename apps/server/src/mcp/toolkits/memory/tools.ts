import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as ProjectDocs from "../../../project/ProjectDocs.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

export const MemoryToolkit = Toolkit.make(
  Tool.make("memory_append", {
    description:
      "Record a decision, trade-off, or non-obvious state you want future sessions to know in this thread's project memory. Use decision for choices and their reasons, note for useful state. Supply a one-line title and your own markdown body. Optional files are related paths. commit defaults to true; false leaves a draft for operator review in the docs panel. Returns the docs-repo-relative path and short commit SHA when committed.",
    parameters: Schema.Struct({
      kind: Schema.Literals(["decision", "note"]),
      title: Schema.String.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(4000),
        Schema.isPattern(/^[^\x00-\x1f\x7f\u2028\u2029]+$/),
      ),
      body: Schema.String,
      files: Schema.optional(Schema.Array(Schema.String)),
      commit: Schema.optional(Schema.Boolean.annotate({ default: true })),
    }),
    success: Schema.Struct({ path: Schema.String, revision: Schema.NullOr(Schema.String) }),
    failure: OrchestratorMcpFailure,
    failureMode: "return" as const,
    dependencies: [
      ProjectDocs.ProjectDocs,
      ServerSettings.ServerSettingsService,
      ThreadManagement.ThreadManagementService,
      McpInvocationContext.McpInvocationContext,
    ],
  })
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
);
