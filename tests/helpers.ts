import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

const root = process.env.APP_DIR ?? path.resolve(import.meta.dirname, "..");
const PASSWORD = "a long test password";
const freePort = () => new Promise<number>((done) => {
  const s = net.createServer().listen(0, () => { const { port } = s.address() as net.AddressInfo; s.close(() => done(port)); });
});

/** The real server on a throwaway database. No key or address from .env is used. */
export async function startApp() {
  const mongo = await MongoMemoryServer.create({ binary: { version: "7.0.14" } });
  const client = await mongoose.mongo.MongoClient.connect(mongo.getUri());
  const db = client.db("projectflow_test");
  const port = await freePort(), url = `http://localhost:${port}`;
  let log = "", visitor = 0;
  const child: ChildProcess = spawn(process.execPath, ["--import", "tsx", "server.ts"], {
    cwd: root, stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
      NODE_ENV: "production", PORT: String(port), APP_URL: url, ALLOWED_ORIGINS: url, SETUP_TOKEN: "test-setup-token", TRUST_PROXY: "1",
      MONGODB_URI: mongo.getUri("projectflow_test"), VERCEL: "",
      CLOUDINARY_URL: "", CLOUDINARY_CLOUD_NAME: "", CLOUDINARY_API_KEY: "", CLOUDINARY_API_SECRET: "",
      RESEND_API_KEY: "", RESEND_FROM_EMAIL: "", GEMINI_API_KEY: "",
    },
  });
  child.stdout!.on("data", (d) => (log += d)); child.stderr!.on("data", (d) => (log += d));
  const stop = async () => { child.kill(); await client.close(); await mongo.stop(); };
  for (let i = 0; ; i++) {
    try { await fetch(`${url}/api/auth/session`); break; } catch {
      if (i > 240) { await stop(); throw new Error(`The server did not start:\n${log.slice(-2000)}`); }
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  /** Each call comes from a new address, so the limits per address do not mix up the tests. */
  async function call(method: string, address: string, body?: unknown, cookie = "") {
    const n = ++visitor;
    const res = await fetch(url + address, {
      method, signal: AbortSignal.timeout(20_000), body: body === undefined ? undefined : JSON.stringify(body),
      headers: { "content-type": "application/json", "x-forwarded-for": `10.2.${n >> 8}.${n & 255}`, ...(cookie ? { cookie } : {}) },
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as any, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
  }
  /** Creates an approved account and signs in. The first one is the Super Admin. */
  let admin = "";
  async function person(username: string, role = "JUNIOR") {
    const made = await call("POST", "/api/auth/register", { name: username, username, email: `${username}@example.test`, password: PASSWORD, ...(admin ? {} : { setupToken: "test-setup-token" }) });
    if (made.status !== 201) throw new Error(`register ${username}: ${JSON.stringify(made.body)}`);
    const { _id: id } = (await db.collection("users").findOne({ username })) as any;
    if (admin) {
      await call("PUT", `/api/users/${id}/status`, { status: "APPROVED" }, admin);
      if (role !== "JUNIOR") await call("PUT", `/api/users/${id}/role`, { role }, admin);
    }
    const { cookie } = await call("POST", "/api/auth/login", { usernameOrEmail: username, password: PASSWORD });
    admin ||= cookie;
    return { id: String(id), cookie };
  }
  return { url, db, call, person, stop, password: PASSWORD };
}
