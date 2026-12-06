import { errorMessage } from "$lib/utils/error-message";
import { nextProbeDelay, type ConnectionStatus, type ConnectionView } from "./connection-state";
import { coreServerState, type ConnectionState } from "./core-server";

/**
 * Keeps the state of the link to the Zettel Server for a connected app: asks once at start, then at
 * the pace `nextProbeDelay` sets, and again when the app asks (a failed request, the user's retry).
 */
export class ConnectionWatch implements ConnectionStatus {
  /** What the sidebar and the notice over the pages show. */
  view = $state<ConnectionView>({ state: "checking" });

  private started = false;
  private asking: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private firstAnswer: Promise<void>;
  private firstAnswered!: () => void;

  constructor(private readonly probe: () => Promise<ConnectionState>) {
    this.firstAnswer = new Promise((resolve) => (this.firstAnswered = resolve));
  }

  /** Starts asking; once, whoever calls. */
  start(): void {
    if (this.started) return;
    this.started = true;
    void this.refresh();
  }

  async known(): Promise<ConnectionView> {
    await this.firstAnswer;
    return this.view;
  }

  requestFailed(): void {
    void this.refresh();
  }

  /** Asks now; callers that arrive while a question is out share its answer. */
  refresh(): Promise<void> {
    this.asking ??= this.ask().finally(() => (this.asking = null));
    return this.asking;
  }

  /** Back in the window: ask again unless the state is one that waits for the user. */
  refreshIfPolling(): void {
    if (nextProbeDelay(this.view) !== null) void this.refresh();
  }

  private async ask(): Promise<void> {
    clearTimeout(this.timer);
    try {
      this.view = await this.probe();
    } catch (e) {
      this.view = { state: "refused", message: errorMessage(e) };
    }
    this.firstAnswered();
    const delay = nextProbeDelay(this.view);
    if (delay !== null) this.timer = setTimeout(() => void this.refresh(), delay);
  }
}

/** The one link of this app; it asks only once `installDataSource("connected")` has started it. */
export const connectionWatch = new ConnectionWatch(coreServerState);
