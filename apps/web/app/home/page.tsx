// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { ProjectHome } from "@web/components/project-launcher/ProjectHome";

export default async function ProjectHomePage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; entry?: string }>;
}) {
  const { project, entry } = await searchParams;
  return <ProjectHome expectedProjectId={project} expectedEntryId={entry} />;
}
