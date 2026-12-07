import { formatTokenUsage, type PiUsageSummary } from "../../core/usage.js";
import { usageHint } from "../usage-html.js";

export function TokenUsage({ usage, pending = false, id }: { usage?: PiUsageSummary; pending?: boolean; id?: string }) {
  return <p id={id} className="token-usage" data-token-usage="" title={usageHint} hidden={!usage && !pending}>{formatTokenUsage(usage)}</p>;
}
