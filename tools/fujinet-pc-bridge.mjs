import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createConnection } from "node:net";

// FujiBus packets over SLIP, as specified by FujiNet firmware's fujibus.c.
function checksum(packet) {
  let sum = 0;
  for (const byte of packet) {
    sum += byte;
    sum = (sum & 255) + (sum >> 8);
  }
  return sum;
}

function encode({ device, command, parameterCount, payload }) {
  const isByte = value => Number.isInteger(value) && value >= 0 && value <= 255;
  if (!isByte(device) || !isByte(command) || !Array.isArray(payload) ||
      payload.length > 1024 || !payload.every(isByte) ||
      !Number.isInteger(parameterCount) || parameterCount < 0 || parameterCount > 8) {
    throw new Error("Invalid FujiNet request");
  }
  const formats = [];
  const values = [];
  let offset = 0;
  for (let i = 0; i < parameterCount; i++) {
    const size = payload[offset++];
    const format = { 1: 1, 2: 5, 4: 7 }[size];
    if (!format || offset + size > payload.length) throw new Error("Invalid FujiNet parameter");
    formats.push(format | (i + 1 < parameterCount ? 128 : 0));
    values.push(...payload.slice(offset, offset + size));
    offset += size;
  }
  const packet = [device, command, 0, 0, 0, formats.shift() ?? 0,
    ...formats, ...values, ...payload.slice(offset)];
  packet[2] = packet.length & 255;
  packet[3] = packet.length >> 8;
  packet[4] = checksum(packet);
  return Buffer.from([192, ...packet.flatMap(byte =>
    byte === 192 ? [219, 220] : byte === 219 ? [219, 221] : [byte]), 192]);
}

function decode(packet) {
  if (packet.length < 6 || (packet[2] | (packet[3] << 8)) !== packet.length) {
    throw new Error("Invalid FujiBus reply length");
  }
  const expected = packet[4];
  packet[4] = 0;
  if (checksum(packet) !== expected) throw new Error("Invalid FujiBus checksum");
  let offset = 6;
  let descriptor = packet[5];
  let parameterBytes = 0;
  for (;;) {
    parameterBytes += [0, 1, 2, 3, 4, 2, 4, 4][descriptor & 7];
    if (!(descriptor & 128)) break;
    if (offset >= packet.length || offset >= 21) throw new Error("Invalid FujiBus descriptors");
    descriptor = packet[offset++];
  }
  offset += parameterBytes;
  if (offset > packet.length || packet.length - offset > 1024) throw new Error("Invalid FujiBus data");
  return { device: packet[0], error: 0, replyCommand: packet[1], reply: packet.slice(offset) };
}

const port = Number(process.argv[2] || 9995);
const origin = new URL(process.argv[3] || "https://amypurple.github.io").origin;
const token = randomBytes(24).toString("hex");
let socket;
let session;
let waiting;
let frame = [];
let escaped = false;

function disconnect(error = new Error("FujiNet-PC disconnected")) {
  socket?.destroy();
  socket = null;
  session = null;
  waiting?.reject(error);
  frame = [];
  escaped = false;
}

function connect() {
  return new Promise((resolve, reject) => {
    disconnect();
    const connection = createConnection({ host: "127.0.0.1", port });
    socket = connection;
    connection.setNoDelay(true);
    connection.once("connect", resolve);
    connection.once("error", reject);
    connection.once("close", () => {
      if (connection === socket) disconnect();
    });
    connection.on("data", bytes => {
      if (connection !== socket) return;
      try {
        for (let byte of bytes) {
          if (byte === 192) {
            if (escaped) throw new Error("Truncated SLIP escape");
            if (frame.length) {
              const reply = decode(frame);
              if (waiting && reply.device === waiting.device) waiting.resolve(reply);
              frame = [];
            }
            continue;
          }
          if (escaped) {
            if (byte !== 220 && byte !== 221) throw new Error("Invalid SLIP escape");
            byte = byte === 220 ? 192 : 219;
            escaped = false;
          } else if (byte === 219) {
            escaped = true;
            continue;
          }
          if (frame.length >= 1050) throw new Error("FujiBus reply too large");
          frame.push(byte);
        }
      } catch (error) {
        disconnect(error);
      }
    });
  });
}

function transact(request) {
  if (!socket || waiting) throw new Error("FujiNet-PC is disconnected or busy");
  const packet = encode(request);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => disconnect(new Error("FujiNet-PC reply timed out")), 15000);
    const finish = callback => value => {
      clearTimeout(timer);
      waiting = null;
      callback(value);
    };
    waiting = { device: request.device, resolve: finish(resolve), reject: finish(reject) };
    socket.write(packet);
  });
}

createServer(async (request, response) => {
  if (request.headers.origin !== origin) {
    response.writeHead(403).end();
    return;
  }
  response.setHeader("Access-Control-Allow-Origin", origin);
  response.setHeader("Access-Control-Allow-Methods", "POST");
  response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  response.setHeader("Access-Control-Allow-Private-Network", "true");
  response.setHeader("Content-Type", "application/json");
  if (request.method === "OPTIONS") {
    response.writeHead(204).end();
    return;
  }
  if (request.method !== "POST" || request.headers.authorization !== `Bearer ${token}`) {
    response.writeHead(403).end();
    return;
  }
  try {
    if (request.url === "/connect") {
      await connect();
      session = randomBytes(16).toString("hex");
      response.end(JSON.stringify({ session }));
      return;
    }
    if (!["/disconnect", "/transaction"].includes(request.url)) {
      response.writeHead(404).end();
      return;
    }
    let body = "";
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 8192) throw new Error("Request too large");
    }
    const data = JSON.parse(body);
    if (!session || data.session !== session) throw new Error("FujiNet-PC session expired");
    if (request.url === "/transaction") {
      response.end(JSON.stringify(await transact(data)));
      return;
    }
    disconnect();
    response.end("{}");
  } catch (error) {
    response.writeHead(502).end(JSON.stringify({ message: error.message }));
  }
}).listen(8765, "127.0.0.1", () => {
  console.log(`FujiNet-PC bridge at http://127.0.0.1:8765 for ${origin}`);
  console.log(`Test & Debug bridge token: ${token}`);
});
