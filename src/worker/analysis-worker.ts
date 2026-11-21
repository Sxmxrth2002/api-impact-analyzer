import { Worker } from "bullmq";
import { readHttpUrl, readSetting } from "../config.js";
import { redisConnection } from "../queue/connection.js";
import { ANALYSIS_QUEUE_NAME } from "../queue/analysis-queue.js";
import type { PullRequestJob } from "../server/webhook-types.js";
import { analyzePullRequest } from "../github/analyze-pr.js";
import { createAnalysisCheck } from "../github/create-check.js";
import { completeAnalysisCheck } from "../github/complete-check.js";
import { generateExplanation } from "../ai/ollama-client.js";
import { buildAnalysisPrompt } from "../ai/build-prompt.js";
import { saveAnalysis } from "../db/save-analysis.js";

const specPath = readSetting("OPENAPI_SPEC_PATH", "examples/old-api.yaml");
const aiEnabled = readSetting("AI_ENABLED", "true");
if (aiEnabled !== "true" && aiEnabled !== "false") {
  throw new Error("AI_ENABLED must be true or false");
}
const ollama =
  aiEnabled === "true"
    ? {
        url: readHttpUrl("OLLAMA_URL", "http://localhost:11434/api/generate"),
        model: readSetting("OLLAMA_MODEL", "llama3.2"),
      }
    : undefined;

const worker = new Worker<PullRequestJob>(
  ANALYSIS_QUEUE_NAME,
  async (job) => {
    const {
      installationId,
      repositoryFullName,
      pullRequestNumber,
      baseSha,
      headSha,
    } = job.data;

    console.log(`Analyzing PR #${pullRequestNumber}`);

    const check = await createAnalysisCheck(
      installationId,
      repositoryFullName,
      headSha,
    );

    try {
      const result = await analyzePullRequest(
        installationId,
        repositoryFullName,
        specPath,
        baseSha,
        headSha,
      );

      const breakingChanges =
        result.removedEndpoints.length +
        result.removedResponseFields.length +
        result.responseTypeChanges.length +
        result.newRequiredRequestFields.length;

      let aiExplanation: string | undefined;

      if (ollama && breakingChanges > 0) {
        try {
          const prompt = buildAnalysisPrompt(result);

          aiExplanation = await generateExplanation(prompt, ollama);
          console.log("AI explanation generated successfully");
        } catch (error) {
          console.error("AI explanation failed:", error);
        }
      }

      await saveAnalysis(job.data, result, breakingChanges, aiExplanation);

      await completeAnalysisCheck(
        installationId,
        repositoryFullName,
        check.data.id,
        breakingChanges,
        result.impactedConsumers.length,
        aiExplanation,
      );

      console.log("PR analysis result:", JSON.stringify(result, null, 2));
      return result;
    } catch (error) {
      await completeAnalysisCheck(
        installationId,
        repositoryFullName,
        check.data.id,
        1,
        0,
      );

      throw error;
    }
  },
  {
    connection: redisConnection,
    concurrency: 2,
  },
);

worker.on("completed", (job) => {
  console.log(`Job ${job.id} completed successfully`);
});

worker.on("failed", (job, error) => {
  console.error(`Job ${job?.id} failed:`, error);
});

worker.on("error", (error) => {
  console.error("Worker error:", error);
});

console.log("PR analysis worker started");
