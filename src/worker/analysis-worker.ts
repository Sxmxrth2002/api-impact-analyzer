import { Worker } from "bullmq";
import { readHttpUrl, readSetting } from "../config.js";
import { redisConnection } from "../queue/connection.js";
import { ANALYSIS_QUEUE_NAME } from "../queue/analysis-queue.js";
import type { PullRequestJob } from "../server/webhook-types.js";
import { processPullRequest } from "./process-pull-request.js";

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
  (job) => processPullRequest(job.data, specPath, ollama),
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
