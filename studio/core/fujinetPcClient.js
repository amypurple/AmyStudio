const bridge = "http://127.0.0.1:8765";

export class FujiNetPcClient {
  constructor(token) {
    this.token = token;
    this.session = null;
    this.trace = [];
  }

  async post(path, data) {
    const options = {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(17000),
    };
    let request;
    try { request = new Request(bridge + path, { ...options, targetAddressSpace: "loopback" }); }
    catch { request = new Request(bridge + path, options); }
    let response;
    try { response = await fetch(request); }
    catch (error) {
      if (!(error instanceof TypeError)) throw error;
      throw new Error("Cannot reach the FujiNet-PC bridge. Check that it is running and allow local network access for Studio.", { cause: error });
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || `FujiNet bridge HTTP ${response.status}`);
    return result;
  }

  async connect() {
    if (!/^[a-f\d]{48}$/i.test(this.token)) throw new Error("Paste the token printed by the FujiNet-PC bridge.");
    const result = await this.post("/connect", {});
    if (typeof result.session !== "string") throw new Error("FujiNet-PC bridge returned no session");
    this.session = result.session;
    try {
      const reply = await this.handle({
        device: 0x70, command: 0xc4, sequence: 0, parameterCount: 0, payload: new Uint8Array(),
      });
      if (reply.error || reply.replyCommand !== 0x06) throw new Error("FujiNet-PC did not acknowledge the adapter probe.");
    } catch (error) {
      this.disconnect();
      throw error;
    }
  }

  getTrace() { return this.trace; }

  record(direction, request, command, payload) {
    this.trace.push({ direction, device: request.device, command, sequence: request.sequence, payload });
    if (this.trace.length > 64) this.trace.shift();
  }

  async handle(request) {
    const payload = Array.from(request.payload);
    this.record("tx", request, request.command, payload);
    const response = await this.post("/transaction", { ...request, payload, session: this.session });
    this.record("rx", request, response.replyCommand, response.reply);
    return { ...response, reply: Uint8Array.from(response.reply) };
  }

  disconnect() {
    const session = this.session;
    this.session = null;
    if (session) void this.post("/disconnect", { session }).catch(() => {});
  }
}
