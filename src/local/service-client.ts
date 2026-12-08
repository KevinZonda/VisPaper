import { discoverBridge } from "./bridge-discovery.js";

export async function serviceClient(directory: string) {
  const connection = await discoverBridge(directory);
  if (!connection) return;
  return {
    endpoint: connection.endpoint,
    async request(path: string, init: RequestInit = {}): Promise<unknown> {
      const response = await fetch(`${connection.endpoint}/v1/${path}`, { ...init,
        headers: { Origin: connection.endpoint, Authorization: `Bearer ${connection.token}`, "Content-Type": "application/json", ...init.headers },
        signal: init.signal ?? AbortSignal.timeout(10000), redirect: "error" });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? `Service request failed (${response.status})`);
      return result;
    },
  };
}
