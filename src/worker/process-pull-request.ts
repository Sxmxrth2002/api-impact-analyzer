import { buildAnalysisPrompt } from "../ai/build-prompt.js";
import { generateExplanation } from "../ai/ollama-client.js";
import { saveAnalysis } from "../db/save-analysis.js";
import { analyzePullRequest } from "../github/analyze-pr.js";
import { completeAnalysisCheck } from "../github/complete-check.js";
import { getOrCreateAnalysisCheck } from "../github/create-check.js";
import type { PullRequestJob } from "../server/webhook-types.js";

export async function processPullRequest(
  job: PullRequestJob,
  specPath: string,
  ollama?: Parameters<typeof generateExplanation>[1],
) {
  const {
    installationId,
    repositoryFullName,
    pullRequestNumber,
    baseSha,
    headSha,
  } = job;

  console.log(`Analyzing PR #${pullRequestNumber}`);
  const checkRunId = await getOrCreateAnalysisCheck(job);

  let result: Awaited<ReturnType<typeof analyzePullRequest>>;
  let breakingChanges: number;
  let aiExplanation: string | undefined;
  let errorSummary =
    "Could not load or analyze the OpenAPI specs for this PR. Verify the spec exists and is valid at both revisions, then check the worker logs for details.";

  try {
    result = await analyzePullRequest(
      installationId,
      repositoryFullName,
      specPath,
      baseSha,
      headSha,
    );

    breakingChanges =
      result.removedEndpoints.length +
      result.removedResponseFields.length +
      result.responseTypeChanges.length +
      result.newRequiredRequestFields.length +
      result.removedStatusCodes.length;

    if (ollama && breakingChanges > 0) {
      try {
        aiExplanation = await generateExplanation(
          buildAnalysisPrompt(result),
          ollama,
        );
        console.log("AI explanation generated successfully");
      } catch (error) {
        console.error("AI explanation failed:", error);
      }
    }

    errorSummary =
      "Could not save the analysis. Check the worker logs for details.";
    await saveAnalysis(job, result, breakingChanges, aiExplanation);
  } catch (error) {
    try {
      await completeAnalysisCheck(
        installationId,
        repositoryFullName,
        checkRunId,
        {
          errorSummary,
        },
      );
    } catch (reportingError) {
      console.error(
        `Failed to report analysis error for check ${checkRunId}:`,
        reportingError,
      );
    }
    throw error;
  }

  await completeAnalysisCheck(installationId, repositoryFullName, checkRunId, {
    breakingChanges,
    impactedConsumers: result.impactedConsumers.length,
    aiExplanation,
  });

  console.log("PR analysis result:", JSON.stringify(result, null, 2));
  return result;
}
