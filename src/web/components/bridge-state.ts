import type { BridgeJob, BridgeSession } from "../../core/bridge-protocol.js";

export interface BridgeSubmission {
  urls: string;
  files: File[];
  reader: BridgeSession["reader"];
}
export interface BridgePanelState extends BridgeSubmission {
  open: boolean;
  connected: boolean;
  generate: boolean;
  busy: boolean;
  cancelling: boolean;
  link: string;
  message: string;
  summary: string;
  route: string;
  selectedJob?: BridgeJob;
}
export interface BridgePanelActions {
  connect(link: string): void;
  submit(value: BridgeSubmission): void;
  cancel(): void;
}

const initial: BridgePanelState = {
  open: false, connected: false, generate: false, busy: false, cancelling: false,
  link: "", urls: "", files: [],
  reader: { audience: "", minutes: 12, language: "zh" },
  message: "运行 vispaper web 自动打开本地工作区，也可在这里粘贴终端中的连接链接。",
  summary: "连接本机 CLI / 生成论文讲解", route: "",
};

/** The server snapshot never observes a live browser connection or credentials. */
export function createBridgeStore(seed: Partial<BridgePanelState> = {}) {
  const serverSnapshot = { ...initial, ...seed, files: [...(seed.files ?? initial.files)], reader: { ...initial.reader, ...seed.reader } };
  let state = serverSnapshot;
  let actions: BridgePanelActions = { connect() {}, submit() {}, cancel() {} };
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => state,
    getServerSnapshot: () => serverSnapshot,
    patch(patch: Partial<BridgePanelState>) { state = { ...state, ...patch }; listeners.forEach(listener => listener()); },
    reset() { state = { ...serverSnapshot }; listeners.forEach(listener => listener()); },
    setActions(value: BridgePanelActions) { actions = value; },
    get actions() { return actions; },
  };
}

export type BridgeStore = ReturnType<typeof createBridgeStore>;
export const bridgeStore = createBridgeStore();
