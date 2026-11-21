import { getInstallationClient } from "./auth.js";
import { ANALYSIS_CHECK_NAME } from "./create-check.js";

type CheckOutcome =
  | { errorSummary: string }
  | {
      breakingChanges: number;
      impactedConsumers: number;
      aiExplanation?: string;
    };

export async function completeAnalysisCheck(
  installationId: number,
  repositoryFullName: string,
  checkRunId: number,
  outcome: CheckOutcome,
) {
  const [owner, repo] = repositoryFullName.split("/");
  const octokit = await getInstallationClient(installationId);

  const analysisError = "errorSummary" in outcome;
  const summary = analysisError
    ? outcome.errorSummary
    : `Breaking changes: ${outcome.breakingChanges}\nImpacted consumers: ${outcome.impactedConsumers}`;
  const conclusion = analysisError
    ? "action_required"
    : outcome.breakingChanges > 0
      ? "failure"
      : "success";

  return octokit.rest.checks.update({
    owner,
    repo,
    check_run_id: checkRunId,
    status: "completed",
    conclusion,
    completed_at: new Date().toISOString(),
    output: {
      title: analysisError
        ? "API Contract Analysis Error"
        : ANALYSIS_CHECK_NAME,
      summary,
      text:
        !analysisError && outcome.aiExplanation
          ? `## AI-Powered Explanation\n\n${outcome.aiExplanation}`
          : "",
    },
  });
}
