import { createFileRoute, redirect } from "@tanstack/react-router";

import { ProjectDocsView } from "../components/ProjectDocsView";

export const Route = createFileRoute("/projects/$projectKey")({
  beforeLoad: async ({ context }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  validateSearch: (search: Record<string, unknown>): { doc?: string | undefined } => ({
    doc: typeof search.doc === "string" ? search.doc : undefined,
  }),
  component: ProjectPage,
});

function ProjectPage() {
  const { projectKey } = Route.useParams();
  const { doc } = Route.useSearch();
  return <ProjectDocsView projectKey={projectKey} doc={doc} />;
}
