import { RegistryContext } from "@effect/atom-react";
import { msg, useGT } from "gt-react";
import { m, type MessageResolver } from "../i18n/messages";
import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ProjectDocsFile, ScopedProjectRef } from "@t3tools/contracts";
import { useContext, useState } from "react";
import {
  projectDocsContent,
  projectDocsList,
  projectDocsLog,
  projectDocsStatus,
} from "../state/projectDocs";
import { AsyncResult } from "effect/reactivity";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironment } from "../state/environments";

export function useProjectDocs(ref: ScopedProjectRef) {
  const environment = useEnvironment(ref.environmentId);
  const supported = environment?.serverConfig?.environment.capabilities.projectDocs === 1;
  const target = { environmentId: ref.environmentId, input: { projectId: ref.projectId } };
  const status = useEnvironmentQuery(supported ? projectDocsStatus(target) : null);
  const list = useEnvironmentQuery(supported ? projectDocsList(target) : null);
  const refresh = () => {
    status.refresh();
    list.refresh();
  };
  return {
    supported,
    target,
    status: status.data,
    files: list.data ?? [],
    error: status.error ?? list.error,
    refresh,
  };
}

export function useDocsCommand(ref: ScopedProjectRef) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run<Input, A, E>(
    command: AtomCommand<{ environmentId: ScopedProjectRef["environmentId"]; input: Input }, A, E>,
    input: Input,
  ): Promise<{ value: A } | null> {
    setBusy(true);
    setError(null);
    try {
      const result = await runAtomCommand(registry, command, {
        environmentId: ref.environmentId,
        input,
      });
      setBusy(false);
      if (result._tag !== "Success") {
        setError(gt`Could not update project documents. Check the connection and try again.`);
        return null;
      }
      const target = { environmentId: ref.environmentId, input: { projectId: ref.projectId } };
      const files = AsyncResult.getOrElse(registry.get(projectDocsList(target)), () => []);
      for (const file of files) {
        registry.refresh(
          projectDocsContent({ ...target, input: { ...target.input, path: file.path } }),
        );
      }
      registry.refresh(projectDocsStatus(target));
      registry.refresh(projectDocsList(target));
      registry.refresh(projectDocsLog(target));
      return { value: result.value };
    } catch {
      setBusy(false);
      setError(gt`Could not update project documents. Check the connection and try again.`);
      return null;
    }
  }
  return { run, busy, error };
}

export function docMeta(
  file: ProjectDocsFile,
  age: (value: string) => string,
  resolve: MessageResolver = m,
) {
  return file.state !== "synced"
    ? resolve(msg`edited ${{ age: age(file.updatedAt) }}`)
    : file.revision
      ? resolve(
          msg`commit ${{ revision: file.revision.slice(0, 7) }} · ${{ age: age(file.committedAt ?? file.updatedAt) }}`,
        )
      : resolve(msg("Not committed"));
}
