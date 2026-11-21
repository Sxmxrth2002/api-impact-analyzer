import { readFileSync } from "node:fs";
import { App } from "octokit";
import { readSetting } from "../config.js";

const appId = readSetting("GITHUB_APP_ID");
const privateKeyPath = readSetting("GITHUB_PRIVATE_KEY_PATH");

let privateKey: string;
try {
  privateKey = readFileSync(privateKeyPath, "utf8");
} catch (error) {
  throw new Error("GITHUB_PRIVATE_KEY_PATH must point to a readable file", {
    cause: error,
  });
}
if (privateKey.trim() === "") {
  throw new Error("GITHUB_PRIVATE_KEY_PATH points to an empty file");
}

export const githubApp = new App({
  appId,
  privateKey,
});

export async function getGitHubAppId(): Promise<number> {
  const numericId = Number(appId);
  if (Number.isSafeInteger(numericId) && numericId > 0) {
    return numericId;
  }

  const { data } = await githubApp.octokit.rest.apps.getAuthenticated();
  if (!data) throw new Error("GitHub did not return the authenticated App");
  return data.id;
}

export async function getInstallationClient(installationId: number) {
  return githubApp.getInstallationOctokit(installationId);
}
