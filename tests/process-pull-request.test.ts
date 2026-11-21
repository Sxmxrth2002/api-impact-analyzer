import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateExplanation } from "../src/ai/ollama-client.js";
import { saveAnalysis } from "../src/db/save-analysis.js";
import { analyzePullRequest } from "../src/github/analyze-pr.js";
import type { PullRequestJob } from "../src/server/webhook-types.js";
import { processPullRequest } from "../src/worker/process-pull-request.js";

const github = vi.hoisted(() => ({
  listForRef: vi.fn(),
  iterate: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
}));

vi.mock("../src/github/auth.js", () => ({
  getGitHubAppId: async () => 7,
  getInstallationClient: async () => ({
    rest: { checks: github },
    paginate: { iterator: github.iterate },
  }),
}));
vi.mock("../src/github/analyze-pr.js", () => ({
  analyzePullRequest: vi.fn(),
}));
vi.mock("../src/db/save-analysis.js", () => ({ saveAnalysis: vi.fn() }));
vi.mock("../src/ai/ollama-client.js", () => ({
  generateExplanation: vi.fn(),
}));

const job: PullRequestJob = {
  repositoryId: 10,
  repositoryFullName: "owner/repo",
  installationId: 3,
  pullRequestNumber: 2,
  baseSha: "a".repeat(40),
  headSha: "b".repeat(40),
};
const specPath = "api/openapi.yaml";
const emptyResult: Awaited<ReturnType<typeof analyzePullRequest>> = {
  removedEndpoints: [],
  removedResponseFields: [],
  responseTypeChanges: [],
  newRequiredRequestFields: [],
  removedStatusCodes: [],
  impactedConsumers: [],
};

type Check = { id: number; external_id: string; app: { id: number } };
let checks: Check[];
let createCheck: (params: { external_id: string }) => { data: Check };

beforeEach(() => {
  vi.resetAllMocks();
  checks = [];
  createCheck = ({ external_id }) => {
    const check = { id: 100 + checks.length, external_id, app: { id: 7 } };
    checks.push(check);
    return { data: check };
  };
  github.create.mockImplementation(createCheck);
  github.iterate.mockImplementation(async function* () {
    for (const check of checks) yield { data: [check] };
  });
  vi.mocked(analyzePullRequest).mockResolvedValue(emptyResult);
});

describe("PR analysis Check", () => {
  it("counts a removed response status code in persistence, GitHub, and the AI prompt", async () => {
    const result = {
      ...emptyResult,
      removedStatusCodes: [{ endpoint: "GET /users", statusCode: "404" }],
    };
    vi.mocked(analyzePullRequest).mockResolvedValue(result);
    vi.mocked(generateExplanation).mockResolvedValue(
      "Restore the 404 response.",
    );

    await processPullRequest(job, specPath, {
      url: new URL("http://localhost:11434/api/generate"),
      model: "llama3.2",
    });

    expect(saveAnalysis).toHaveBeenCalledWith(
      job,
      result,
      1,
      "Restore the 404 response.",
    );
    const prompt = vi.mocked(generateExplanation).mock.calls[0][0];
    expect(prompt).toContain('"removedStatusCodes"');
    expect(prompt).toContain('"statusCode": "404"');
    expect(github.update).toHaveBeenCalledWith(
      expect.objectContaining({
        check_run_id: 100,
        conclusion: "failure",
        output: expect.objectContaining({
          summary: "Breaking changes: 1\nImpacted consumers: 0",
          text: expect.stringContaining("Restore the 404 response."),
        }),
      }),
    );
  });

  it.each(["OpenAPI spec missing", "OpenAPI spec invalid"])(
    "reports an analysis error when the %s",
    async (message) => {
      const error = new Error(message);
      vi.mocked(analyzePullRequest).mockRejectedValue(error);

      await expect(processPullRequest(job, specPath)).rejects.toBe(error);

      expect(saveAnalysis).not.toHaveBeenCalled();
      expect(github.update).toHaveBeenCalledWith(
        expect.objectContaining({
          check_run_id: 100,
          conclusion: "action_required",
          output: {
            title: "API Contract Analysis Error",
            summary: expect.stringContaining(
              "Could not load or analyze the OpenAPI specs",
            ),
            text: "",
          },
        }),
      );
    },
  );

  it("reports a persistence failure and keeps the original error when GitHub is also unavailable", async () => {
    const error = new Error("Database unavailable");
    vi.mocked(saveAnalysis).mockRejectedValue(error);
    github.update.mockRejectedValue(new Error("GitHub unavailable"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(processPullRequest(job, specPath)).rejects.toBe(error);
    } finally {
      log.mockRestore();
    }
    expect(github.update).toHaveBeenCalledWith(
      expect.objectContaining({
        conclusion: "action_required",
        output: expect.objectContaining({
          summary: expect.stringContaining("Could not save the analysis"),
        }),
      }),
    );
  });

  it("retries publishing against the same Check without publishing a false analysis error", async () => {
    const error = new Error("GitHub update failed");
    github.update.mockRejectedValueOnce(error);

    await expect(processPullRequest(job, specPath)).rejects.toBe(error);
    await expect(processPullRequest(job, specPath)).resolves.toEqual(
      emptyResult,
    );

    expect(github.create).toHaveBeenCalledTimes(1);
    expect(github.update).toHaveBeenCalledTimes(2);
    for (const [update] of github.update.mock.calls) {
      expect(update).toMatchObject({
        check_run_id: 100,
        conclusion: "success",
      });
    }
  });

  it("finds the Check on retry even if GitHub created it before the response was lost", async () => {
    const error = new Error("GitHub create response was lost");
    github.create.mockImplementationOnce((params) => {
      createCheck(params);
      throw error;
    });

    await expect(processPullRequest(job, specPath)).rejects.toBe(error);
    await expect(processPullRequest(job, specPath)).resolves.toEqual(
      emptyResult,
    );

    expect(github.create).toHaveBeenCalledTimes(1);
    expect(github.create).toHaveBeenCalledWith(
      expect.objectContaining({
        request: { retries: 0 },
      }),
    );
    expect(github.update).toHaveBeenCalledWith(
      expect.objectContaining({
        check_run_id: 100,
        conclusion: "success",
      }),
    );
  });

  it("matches by app and revision across pages with the same head SHA", async () => {
    const otherBase = { ...job, baseSha: "c".repeat(40) };
    checks.push({
      id: 99,
      app: { id: 8 },
      external_id: `10-2-${job.baseSha}-${job.headSha}`,
    });

    await processPullRequest(job, specPath);
    await processPullRequest(otherBase, specPath);
    await processPullRequest(job, specPath);

    expect(github.iterate).toHaveBeenCalledWith(github.listForRef, {
      owner: "owner",
      repo: "repo",
      ref: job.headSha,
      app_id: 7,
      check_name: "API Contract Impact Analysis",
      filter: "all",
      per_page: 100,
    });
    expect(github.create).toHaveBeenCalledTimes(2);
    expect(
      github.update.mock.calls.map(([update]) => update.check_run_id),
    ).toEqual([101, 102, 101]);
  });
});
