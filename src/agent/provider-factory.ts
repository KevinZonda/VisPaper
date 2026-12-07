import type { ProviderProfile } from "./config.js";
import { CliProvider, doctor, type AIProvider } from "./providers.js";
import { PiProvider } from "./pi-provider.js";

export function createAIProvider(profile: ProviderProfile, name: string): AIProvider {
  return profile.runtime === "pi" ? new PiProvider(profile, name) : new CliProvider(profile.backend, profile, name);
}
export async function diagnoseProvider(profile: ProviderProfile, name: string, smoke = false) {
  return { ...(profile.runtime === "pi" ? await new PiProvider(profile, name).diagnose(smoke)
    : { ...await doctor(profile.backend, smoke, profile), runtime: "cli", backend: profile.backend }), provider: name };
}
