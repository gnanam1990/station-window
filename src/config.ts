export interface AppConfig {
  databaseUrl: string;
  port: number;
  /** Listen host; loopback by default for local services. */
  host: string;
  /** Deployment mode: dev | replay | competition. Competition mode is required for live Delphi transport. */
  mode: "dev" | "replay" | "competition";
  /** Base URL of the Delphi evidence API including /v1. Empty disables live transport. */
  delphiBaseUrl: string;
  /** Bearer credential for the Delphi evidence API. Never exposed via API or web. */
  delphiApiKey: string;
  /** Provider account label used for idempotency scoping. */
  delphiAccount: string;
  delphiAgentId: string;
  /** Explicit operator opt-in required before any real submission is sent. */
  liveSubmissionsEnabled: boolean;
  /** Max bytes a source fetcher will download. */
  fetchMaxBytes: number;
  fetchTimeoutMs: number;
  /** Stormproof "Ask the claim": replay (default, no key) or live model generation. */
  askMode: "replay" | "live";
  thesysApiKey: string;
  modelName: string;
  modelBaseUrl: string;
  modelTimeoutMs: number;
  /** Pause between replay lines so the screen visibly streams; 0 in tests. */
  askDelayMs: number;
  askPerMinute: number;
  /** Monid data: committed fixtures (default) or live. Live is blocked until the owner approves paid calls. */
  monidMode: "fixture" | "live";
  /** Test injection point for the model provider fetch. Never from env. */
  askFetchOverride?: typeof fetch;
  /** Test/operator injection point for a non-live Delphi transport. Never from env. */
  transportOverride?: import("./modules/delphi.ts").DelphiTransport;
}

export function loadConfig(env = process.env): AppConfig {
  return {
    databaseUrl:
      env.SW_DATABASE_URL ?? "postgres://station:station_local_dev@127.0.0.1:55432/station_window",
    port: Number(env.SW_PORT ?? 8787),
    host: env.SW_HOST ?? "127.0.0.1",
    mode: (env.SW_MODE as AppConfig["mode"]) ?? "dev",
    delphiBaseUrl: env.DELPHI_BASE_URL ?? "",
    delphiApiKey: env.DELPHI_API_KEY ?? "",
    delphiAccount: env.DELPHI_ACCOUNT ?? "default",
    delphiAgentId: env.DELPHI_AGENT_ID ?? "station-window",
    liveSubmissionsEnabled: env.SW_LIVE_SUBMISSIONS === "yes",
    fetchMaxBytes: Number(env.SW_FETCH_MAX_BYTES ?? 2_000_000),
    fetchTimeoutMs: Number(env.SW_FETCH_TIMEOUT_MS ?? 15_000),
    askMode: env.GENERATION_MODE === "live" ? "live" : "replay",
    thesysApiKey: env.THESYS_API_KEY ?? "",
    modelName: env.MODEL_NAME ?? "",
    modelBaseUrl: env.MODEL_BASE_URL ?? "https://api.thesys.dev/v1",
    modelTimeoutMs: Number(env.MODEL_TIMEOUT_MS ?? 30_000),
    askDelayMs: Number(env.SW_ASK_DELAY_MS ?? 0),
    askPerMinute: Number(env.SW_ASK_PER_MINUTE ?? 20),
    // LIVE MONID SWITCH: MONID_MODE=live is blocked in code until the owner approves paid calls.
    monidMode: env.MONID_MODE === "live" ? "live" : "fixture",
  };
}
