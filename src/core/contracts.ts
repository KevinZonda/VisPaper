/** Application adapters run inside the same cancellation and publication boundary. */
export interface GenerationContext {
  runId: string;
  signal: AbortSignal;
  assertAvailable(): void;
}
