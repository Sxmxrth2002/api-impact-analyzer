import {
  pullRequestRevisionId,
  type PullRequestJob,
} from "../server/webhook-types.js";
import { getGitHubAppId, getInstallationClient } from "./auth.js";

export const ANALYSIS_CHECK_NAME = "API Contract Impact Analysis";

export async function getOrCreateAnalysisCheck(job: PullRequestJob) {
  const [owner, repo] = job.repositoryFullName.split("/");
  const octokit = await getInstallationClient(job.installationId);
  const appId = await getGitHubAppId();
  const externalId = pullRequestRevisionId(job);

  for await (const { data: checks } of octokit.paginate.iterator(
    octokit.rest.checks.listForRef,
    {
      owner,
      repo,
      ref: job.headSha,
      app_id: appId,
      check_name: ANALYSIS_CHECK_NAME,
      filter: "all",
      per_page: 100,
    },
  )) {
    const existing = checks.find(
      (check) => check.app?.id === appId && check.external_id === externalId,
    );
    if (existing) return existing.id;
  }

  const { data: check } = await octokit.rest.checks.create({
    owner,
    repo,
    name: ANALYSIS_CHECK_NAME,
    head_sha: job.headSha,
    external_id: externalId,
    status: "in_progress",
    // Let a job retry look up the run before attempting another creation.
    request: { retries: 0 },
  });
  return check.id;
}
