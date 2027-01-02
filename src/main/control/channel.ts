import { randomBytes } from "node:crypto";
import type { TokenVault, XbpmClient } from "../client";
import { AppError } from "../errors";
import type { ControlResult, RecordingPayload, SavedTarget, SavedTests } from "@shared/control";
import { fingerprint, newKeys, sign, verify, type KeyPair } from "./keys";

export type MachineStatus = "pending" | "approved" | "revoked";

/** One step of a path, as XBPM hands it over. The step `look` only shows the screen to AI, which chooses the next ones. */
export interface StepCommand {
  run_id: string;
  token: string;
  test: string;
  started_by: string;
  point: { id: string; title: string; n: number; of: number };
  step: { action: string; target: string; value: string; expected: string; url: string; /** Name of a Windows program to start, from a newer Tester. */ program?: string; /** False: nobody wants a picture of this step when it passes. */ shot?: boolean; /** The value is a saved password, typed only on this host or program. */ secret_where?: string; /** Start signed out: the point signs in itself. */ fresh?: boolean; n: number; of: number };
}

interface Remembered {
  server: string;
  keys: KeyPair;
  serverKey: string;
}

interface Envelope {
  payload: string;
  signature: string;
}

const PATH = "/addons/tester/machine";

/** Talks to the Tester add-on: registration, questions for work and results, all signed in both directions. */
export class ControlChannel {
  private number = 0;
  private machineId = "";

  constructor(
    private readonly client: Pick<XbpmClient, "request">,
    private readonly vault: TokenVault,
    private readonly server: string,
  ) {}

  /** Keys made for this XBPM. Another XBPM gets another pair. */
  private remembered(): Remembered {
    try {
      const saved = JSON.parse(this.vault.load() ?? "") as Remembered;
      if (saved.server === this.server && saved.keys.private && saved.keys.public) return saved;
    } catch {
      // nothing saved yet
    }
    const fresh: Remembered = { server: this.server, keys: newKeys(), serverKey: "" };
    this.vault.save(JSON.stringify(fresh));
    return fresh;
  }

  get fingerprint(): string {
    return fingerprint(this.remembered().keys.public);
  }

  async register(name: string): Promise<MachineStatus> {
    const mine = this.remembered();
    const nonce = randomBytes(16).toString("base64url");
    const payload = JSON.stringify({ public_key: mine.keys.public, name, nonce });
    const reply = await this.client.request<Envelope>("POST", `${PATH}/register`, { payload, signature: sign(mine.keys, payload) });
    // the first answer introduces the key of the server, later ones must be signed with the same one
    const claimed = (JSON.parse(reply.payload) as { body?: { server_key?: string } }).body?.server_key ?? "";
    if (mine.serverKey && mine.serverKey !== claimed) throw new AppError("control.changed");
    const body = this.opened<{ machine_id: string; status: MachineStatus; server_key: string; number: number }>(claimed, reply, nonce);
    if (!mine.serverKey) this.vault.save(JSON.stringify({ ...mine, serverKey: claimed }));
    this.machineId = body.machine_id;
    this.number = body.number;
    return body.status;
  }

  /** Forgets the keys, so the computer asks for approval again (after XBPM was set up from scratch). */
  reset(): void {
    this.vault.save(null);
  }

  private opened<T>(serverKey: string, reply: Envelope, nonce: string): T {
    if (!serverKey || !verify(serverKey, reply.payload, reply.signature)) throw new AppError("control.changed");
    const data = JSON.parse(reply.payload) as { nonce: string; body: T };
    if (data.nonce !== nonce) throw new AppError("control.changed");
    return data.body;
  }

  private async send<T>(op: string, data: object, poll: boolean): Promise<T> {
    const mine = this.remembered();
    const nonce = randomBytes(16).toString("base64url");
    const payload = JSON.stringify({ ...data, op, number: ++this.number, nonce });
    const body = { machine_id: this.machineId, payload, signature: sign(mine.keys, payload) };
    const reply = poll
      ? await this.client.request<Envelope>("GET", `${PATH}/poll?${new URLSearchParams(body).toString()}`, undefined, undefined, 45_000)
      : await this.client.request<Envelope>("POST", `${PATH}/call`, body, undefined, 180_000);
    return this.opened<T>(mine.serverKey, reply, nonce);
  }

  hello(): Promise<{ status: MachineStatus }> {
    return this.send("hello", {}, true);
  }

  /** The next step. XBPM holds the answer for a while when there is no work. */
  next(): Promise<{ status: MachineStatus; command?: StepCommand | null }> {
    // without this Tester does not hand over steps an older application would do wrong
    return this.send("next", { can: ["move_mouse", "read", "secret"] }, true);
  }

  async alive(c: StepCommand): Promise<boolean> {
    return (await this.send<{ go?: boolean }>("alive", { run_id: c.run_id, token: c.token }, true)).go === true;
  }

  find(c: StepCommand, title: string, elements: object[]): Promise<{ go: boolean; i?: number | null; why?: string }> {
    return this.send("find", { run_id: c.run_id, token: c.token, title, elements }, false);
  }

  report(c: StepCommand, outcome: object): Promise<{ go: boolean; again?: boolean; finished?: boolean; summary?: Omit<ControlResult, "test"> }> {
    return this.send("report", { run_id: c.run_id, token: c.token, ...outcome }, false);
  }

  /** What the person noticed while leading the test step by step. */
  remark(c: StepCommand, text: string): Promise<{ go: boolean; fixed?: boolean; why?: string; step?: Partial<StepCommand["step"]> }> {
    // "corrects": this application takes the corrected step from the answer
    return this.send("remark", { run_id: c.run_id, token: c.token, text, corrects: true }, false);
  }

  /** What the person wants tested: AI plans the points and goes through them on this computer. */
  auto(goal: string, target: { url: string } | { program: string }): Promise<{ go: boolean; run_id: string; link: string }> {
    return this.send("auto", { goal, ...target }, false);
  }

  /** Saved tests and suites this person can run here. An older Tester answers without them. */
  tests(): Promise<Partial<SavedTests>> {
    return this.send("tests", {}, true);
  }

  /** Runs a saved test or suite on this computer. */
  start(target: SavedTarget): Promise<{ go: boolean }> {
    return this.send("start", target, false);
  }

  /** Paths the person clicked through: a new test, or new points of one. */
  record(recording: RecordingPayload): Promise<{ go: boolean; test_id: string; added: number; link: string }> {
    return this.send("record", recording, false);
  }

  async stop(): Promise<void> {
    await this.send("stop", {}, false);
  }
}
