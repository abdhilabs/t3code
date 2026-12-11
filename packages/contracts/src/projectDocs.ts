import * as Schema from "effect/Schema";
import { ProjectId } from "./baseSchemas.ts";

export const ProjectDocsInput = Schema.Struct({ projectId: ProjectId });
export const ProjectDocsPathInput = Schema.Struct({
  ...ProjectDocsInput.fields,
  path: Schema.String,
});
export const ProjectDocsWriteInput = Schema.Struct({
  ...ProjectDocsPathInput.fields,
  content: Schema.String,
});
export const ProjectDocsCommitInput = Schema.Struct({
  ...ProjectDocsInput.fields,
  message: Schema.String,
});
export const ProjectDocsRevisionInput = Schema.Struct({
  ...ProjectDocsInput.fields,
  revision: Schema.String,
});
export const ProjectDocsShowInput = Schema.Struct({
  ...ProjectDocsRevisionInput.fields,
  path: Schema.String,
});
export const ProjectDocsRemoteInput = Schema.Struct({
  ...ProjectDocsInput.fields,
  url: Schema.NullOr(Schema.String),
});
export const ProjectDocsSyncInput = Schema.Struct({
  ...ProjectDocsInput.fields,
  direction: Schema.Literals(["pull", "push"]),
});
export const ProjectDocsFile = Schema.Struct({
  path: Schema.String,
  bytes: Schema.Number,
  lines: Schema.Number,
  updatedAt: Schema.String,
  state: Schema.Literals(["dirty", "new", "synced"]),
  revision: Schema.NullOr(Schema.String),
  committedAt: Schema.NullOr(Schema.String),
});
export type ProjectDocsFile = typeof ProjectDocsFile.Type;
export const ProjectDocsStatus = Schema.Struct({
  dirty: Schema.Boolean,
  state: Schema.Literals(["dirty", "new", "synced"]),
  branch: Schema.NullOr(Schema.String),
  head: Schema.String,
  remoteUrl: Schema.NullOr(Schema.String),
  lastSync: Schema.NullOr(Schema.String),
});
export type ProjectDocsStatus = typeof ProjectDocsStatus.Type;
export const ProjectDocsCommit = Schema.Struct({
  revision: Schema.String,
  message: Schema.String,
  authoredAt: Schema.String,
});
export type ProjectDocsCommit = typeof ProjectDocsCommit.Type;
export class ProjectDocsRequestError extends Schema.TaggedError<ProjectDocsRequestError>()(
  "ProjectDocsRequestError",
  {
    reason: Schema.Literals(["invalid-input", "filesystem", "git", "database", "dirty", "missing"]),
  },
) {
  override get message(): string {
    return `Project documentation operation failed (${this.reason}).`;
  }
}
