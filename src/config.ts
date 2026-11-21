import "dotenv/config";

export function readSetting(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} must be set to a non-empty value`);
  }
  return value;
}

export function readPort(name: string, fallback: number): number {
  const value = readSetting(name, String(fallback));
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error(`${name} must be an integer between 1 and 65535`);
  }
  return port;
}

export function readHttpUrl(name: string, fallback: string): URL {
  const url = URL.parse(readSetting(name, fallback));
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new Error(`${name} must be an HTTP or HTTPS URL`);
  }
  return url;
}
