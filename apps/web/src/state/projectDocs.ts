import {
  createEnvironmentRpcCommand,
  createEnvironmentQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";
import { connectionAtomRuntime } from "../connection/runtime";

import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import type { EnvironmentRpcInput, EnvironmentUnaryRpcTag } from "@t3tools/client-runtime/rpc";
import * as Effect from "effect/Effect";
import { AtomRegistry } from "effect/reactivity";

// Read RPCs are permission-guarded too. Reuse the native command authorization
// path inside a shared, environment-scoped query instead of bypassing that guard.
function docsQuery<Tag extends EnvironmentUnaryRpcTag>(tag: Tag, refreshIntervalMs?: number) {
  const command = createEnvironmentRpcCommand(connectionAtomRuntime, { label: tag, tag });
  return createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
    label: tag,
    ...(refreshIntervalMs === undefined ? {} : { refreshIntervalMs }),
    execute: Effect.fn("ProjectDocs.query")(function* (input: EnvironmentRpcInput<Tag>) {
      const registry = yield* AtomRegistry.AtomRegistry;
      const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      return yield* command.run(registry, {
        environmentId: supervisor.target.environmentId,
        input,
      });
    }),
  });
}
// Shared atoms keep the project view and every sidebar reader in agreement.
export const projectDocsStatus = docsQuery(WS_METHODS.projectDocsStatus, 5_000);
export const projectDocsList = docsQuery(WS_METHODS.projectDocsList, 5_000);
export const projectDocsLog = docsQuery(WS_METHODS.projectDocsLog);
export const projectDocsContent = docsQuery(WS_METHODS.projectDocsRead);
export const projectDocsBase = docsQuery(WS_METHODS.projectDocsShow);
export const projectDocsWrite = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "project-docs:write",
  tag: WS_METHODS.projectDocsWrite,
});
export const projectDocsCommit = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "project-docs:commit",
  tag: WS_METHODS.projectDocsCommit,
});
export const projectDocsCheckout = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "project-docs:checkout",
  tag: WS_METHODS.projectDocsCheckout,
});
export const projectDocsSync = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "project-docs:sync",
  tag: WS_METHODS.projectDocsSync,
});
