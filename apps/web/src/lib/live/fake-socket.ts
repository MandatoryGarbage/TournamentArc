import type { LiveSocket } from "./connection";

/**
 * A stand-in for a Socket.IO client socket, for tests. `receive` delivers a server event, `connect`
 * and `drop` simulate the link coming up and going down. Joining is acknowledged at once.
 */
export class FakeSocket implements LiveSocket {
  readonly emitted: { event: string; args: unknown[] }[] = [];
  disconnected = false;
  private listeners = new Map<string, ((...args: unknown[]) => void)[]>();

  on(event: string, listener: (...args: any[]) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }

  emit(event: string, ...args: unknown[]) {
    this.emitted.push({ event, args });
    const ack = args.at(-1);
    if (event === "tournament:join" && typeof ack === "function") ack({ joined: true });
    return this;
  }

  disconnect() {
    this.disconnected = true;
    return this;
  }

  receive(event: string, ...args: unknown[]) {
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
  }

  connect() {
    this.receive("connect");
  }

  drop() {
    this.receive("disconnect", "transport close");
  }

  get joins() {
    return this.emitted.filter((e) => e.event === "tournament:join").length;
  }
}
