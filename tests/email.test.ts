// Email and password reset, against a small mail server on this computer. Nothing leaves it, and .env is not used.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import net from "node:net";
import path from "node:path";
import { describeFailure, passwordResetEmail, readMailConfig, sendMessage, verifyMail } from "../server/mail.js";
import { startApp } from "./helpers.js";

const USER = "sender@example.test", PASS = "abcdefghijklmnop";
type Mail = { to: string; raw: string };

async function mailServer() {
  const state = { refuseSignIn: false, refuseRecipient: false, refuseMessage: false, delay: 0, inbox: [] as Mail[], port: 0, close: () => server.close() };
  const server = net.createServer((socket) => {
    let buffer = "", to = "", inData = false;
    const say = (line: string) => socket.write(`${line}\r\n`);
    socket.on("error", () => {}); setTimeout(() => say("220 test ESMTP"), state.delay);
    socket.on("data", (d) => {
      buffer += d;
      for (;;) {
        if (inData) {
          const end = buffer.indexOf("\r\n.\r\n"); if (end < 0) return;
          const raw = buffer.slice(0, end); buffer = buffer.slice(end + 5); inData = false;
          if (state.refuseMessage) say("552 5.7.0 content refused"); else { state.inbox.push({ to, raw }); say("250 2.0.0 OK queued"); }
          continue;
        }
        const at = buffer.indexOf("\r\n"); if (at < 0) return;
        const line = buffer.slice(0, at); buffer = buffer.slice(at + 2);
        if (/^EHLO/i.test(line)) socket.write("250-test\r\n250 AUTH PLAIN\r\n");
        else if (/^AUTH PLAIN/i.test(line)) say(!state.refuseSignIn && line.split(" ")[2] === Buffer.from(`\0${USER}\0${PASS}`).toString("base64") ? "235 2.7.0 Accepted" : `535 5.7.8 Username and Password not accepted for ${USER} ${line.split(" ")[2]}`);
        else if (/^RCPT TO/i.test(line)) { to = line.match(/<(.*?)>/)![1]; say(state.refuseRecipient ? `550 5.1.1 <${to}> no such user` : "250 OK"); }
        else if (/^DATA/i.test(line)) { inData = true; say("354 go"); }
        else if (/^QUIT/i.test(line)) { say("221 bye"); socket.end(); }
        else say("250 OK");
      }
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  state.port = (server.address() as net.AddressInfo).port;
  return state;
}
const settings = (port: number, extra = {}) => ({ SMTP_HOST: "127.0.0.1", SMTP_PORT: String(port), SMTP_SECURE: "false", SMTP_USER: USER, SMTP_PASS: PASS, MAIL_FROM: USER, ...extra });
const until = async (what: () => unknown) => { for (let i = 0; i < 100; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail("waited too long"); };
/** The text part is quoted-printable: long lines are folded and "=" is written as =3D. */
const readable = (m: Mail) => m.raw.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const linkToken = (m: Mail) => readable(m).match(/#\/reset-password\?token=([a-f0-9]{64})/)![1];

let mail: Awaited<ReturnType<typeof mailServer>>, app: Awaited<ReturnType<typeof startApp>>;
before(async () => { mail = await mailServer(); app = await startApp({ env: settings(mail.port) }); await app.person("root"); await app.person("ann", "DEVELOPER"); await app.person("ben", "DEVELOPER"); await app.person("cat", "DEVELOPER"); mail.inbox.length = 0; });
after(async () => { mail?.close(); await app?.stop(); });
const ask = (email: unknown) => app.call("POST", "/api/auth/forgot-password", { email });
const reset = (token: unknown, newPassword: string) => app.call("POST", "/api/auth/reset-password", { token, newPassword });
const signIn = async (who: string, password: string) => (await app.call("POST", "/api/auth/login", { usernameOrEmail: who, password })).status;
const mailsTo = (who: string) => mail.inbox.filter((m) => m.to === `${who}@example.test`);

// ─── Settings ─────────────────────────────────────────────────────────────────
test("Gmail settings are read, with and without SSL", () => {
  const gmail = { SMTP_HOST: "smtp.gmail.com", SMTP_USER: "someone@gmail.com", SMTP_PASS: "abcd efgh ijkl mnop" };
  assert.deepEqual(readMailConfig({ ...gmail, SMTP_PORT: "465", SMTP_SECURE: "true" }), { config: { host: "smtp.gmail.com", port: 465, secure: true, user: "someone@gmail.com", pass: "abcdefghijklmnop", from: "ProjectFlow <someone@gmail.com>" } });
  const other: any = readMailConfig({ ...gmail, SMTP_PORT: "587", SMTP_SECURE: "false", MAIL_FROM: "Team <team@gmail.com>" });
  assert.equal(other.config.secure, false); assert.equal(other.config.from, "Team <team@gmail.com>");
});
test("missing and wrong settings are all named, without their values", async () => {
  assert.deepEqual(readMailConfig({}), { problems: ["SMTP_HOST is not set.", "SMTP_USER is not set.", "SMTP_PASS is not set."] });
  const example: any = readMailConfig({ SMTP_HOST: "smtp.gmail.com", SMTP_USER: "your-gmail@gmail.com", SMTP_PASS: "your-google-app-password" });
  assert.equal(example.problems.length, 2); assert.doesNotMatch(example.problems.join(), /@/);
  for (const extra of [{ SMTP_PORT: "465" }, { SMTP_PORT: "587", SMTP_SECURE: "true" }, { SMTP_PORT: "x" }, { SMTP_SECURE: "maybe" }, { MAIL_FROM: "nobody" }]) assert.ok("problems" in readMailConfig(settings(2525, extra)), JSON.stringify(extra));
  const r = await sendMessage({ to: "a@example.test", subject: "x", html: "x" }, {});
  assert.ok(!r.ok); assert.match((r as any).reason, /not set up.*SMTP_PASS is not set/);
});

// ─── The mail server ──────────────────────────────────────────────────────────
test("a refused sign-in, recipient or message is a failure, with a reason that holds no secrets", async () => {
  const own = await mailServer(), env = settings(own.port), { config } = readMailConfig(env) as any;
  const send = () => sendMessage({ to: "a@example.test", subject: "x", html: "x" }, env) as Promise<any>;
  try {
    assert.deepEqual(await verifyMail(config), { ok: true }); assert.equal((await send()).ok, true);
    const reasons: string[] = [];
    for (const [key, expected] of [["refuseSignIn", /App Password.*EAUTH.*535/], ["refuseRecipient", /refused the sender or the recipient.*550/], ["refuseMessage", /552/]] as const) { own[key] = true; const r = await send(); own[key] = false; assert.equal(r.ok, false, key); assert.match(r.reason, expected); reasons.push(r.reason); }
    own.refuseSignIn = true; const v: any = await verifyMail(config); assert.equal(v.ok, false); reasons.push(v.reason);
    assert.equal(own.inbox.length, 1);
    for (const r of reasons) { assert.ok(!r.includes(PASS)); assert.ok(!r.includes(Buffer.from(`\0${USER}\0${PASS}`).toString("base64"))); assert.doesNotMatch(r, /@/); }
  } finally { own.close(); }
  assert.match(((await sendMessage({ to: "a@example.test", subject: "x", html: "x" }, env)) as any).reason, /ECONNECTION|ESOCKET|ECONNREFUSED/);
  assert.doesNotMatch(describeFailure(new Error(`bad ${"a".repeat(64)}`)), /a{64}/);
});
test("an address with a comma does not reach a second person", async () => {
  const own = await mailServer();
  try { await sendMessage({ to: "a@example.test,b@example.test", subject: "x", html: "x" }, settings(own.port)); assert.ok(own.inbox.length <= 1); assert.ok(own.inbox.every((m) => m.to !== "b@example.test")); } finally { own.close(); }
});
test("npm run email:test reports success, a refused sign-in and missing settings", async () => {
  const own = await mailServer(), root = process.env.APP_DIR ?? path.resolve(import.meta.dirname, "..");
  const run = (env: Record<string, string>) => new Promise<{ code: number | null; out: string }>((done) => {
    const child = spawn(process.execPath, ["--import", "tsx", "server/email-test.ts"], { cwd: root, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, EMAIL_TEST_TO: "tester@example.test", ...env } as any });
    let out = ""; child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d)); child.on("close", (code) => done({ code, out }));
  });
  try {
    const good = await run(settings(own.port)); assert.equal(good.code, 0, good.out); assert.match(good.out, /accepted a test message for t\*\*\*@example\.test/); assert.equal(own.inbox[0].to, "tester@example.test");
    own.refuseSignIn = true;
    const bad = await run(settings(own.port)); assert.equal(bad.code, 1); assert.match(bad.out, /FAILED.*App Password/); assert.equal(own.inbox.length, 1);
    const empty = await run(settings(own.port, { SMTP_PASS: "", SMTP_USER: "" })); assert.equal(empty.code, 1); assert.match(empty.out, /SMTP_PASS is not set/);
    for (const r of [good, bad, empty]) assert.ok(!r.out.includes(PASS) && !r.out.includes(USER));
  } finally { own.close(); }
});

// ─── The message ──────────────────────────────────────────────────────────────
test("the reset email has a button, an expiry, a warning and a text version, and escapes names", () => {
  const url = "https://app.example.test/#/reset-password?token=abc", m = passwordResetEmail({ name: "<b>Eve</b>", url, minutes: 30 });
  assert.match(m.subject, /ProjectFlow/); assert.ok(m.html.includes(`<a href="${url}"`)); assert.doesNotMatch(m.html, /<b>Eve/);
  for (const part of [m.html, m.text]) { assert.ok(part.includes(url)); assert.match(part, /expires in 30 minutes/); assert.match(part, /did not ask for this/); }
  assert.doesNotMatch(m.text, /<(p|a|h1|table|html)\b/i);
});

// ─── The whole reset ──────────────────────────────────────────────────────────
test("the emailed link changes the password once, and the old password stays until then", async () => {
  assert.equal((await ask(" ANN@example.test ")).status, 200); await until(() => mailsTo("ann").length);
  const message = mailsTo("ann")[0], token = linkToken(message);
  assert.match(readable(message), new RegExp(`${app.url}/#/reset-password`)); assert.match(message.raw, /multipart\/alternative/); assert.match(message.raw, /text\/plain/);
  const saved: any = await app.db.collection("users").findOne({ username: "ann" });
  assert.equal(saved.resetToken, crypto.createHash("sha256").update(token).digest("hex"));
  const left = Date.parse(saved.resetTokenExpiry) - Date.now(); assert.ok(left > 28 * 60_000 && left <= 30 * 60_000, String(left));
  assert.equal(await signIn("ann", app.password), 200);
  for (const wrong of ["x", "0".repeat(64), { $ne: null }]) assert.equal((await reset(wrong, "another password 1")).status, 400);
  assert.equal((await reset(token, "short")).status, 400);
  assert.equal((await reset(token, "a brand new password")).status, 200);
  assert.equal((await reset(token, "used a second time")).status, 400);
  assert.equal(await signIn("ann", app.password), 400); assert.equal(await signIn("ann", "a brand new password"), 200);
  assert.ok(!app.log().includes(token)); assert.match(app.log(), /accepted a password reset email/);
});
test("an expired link is refused", async () => {
  await ask("ben@example.test"); await until(() => mailsTo("ben").length);
  await app.db.collection("users").updateOne({ username: "ben" }, { $set: { resetTokenExpiry: new Date(Date.now() - 1000).toISOString() } });
  assert.equal((await reset(linkToken(mailsTo("ben")[0]), "a brand new password")).status, 400); assert.equal(await signIn("ben", app.password), 200);
});
test("the answer is the same for known and unknown addresses, even when the mail server is slow", async () => {
  mail.delay = 3000;
  const timed = async (email: string) => { const t = Date.now(), r = await ask(email); return { ms: Date.now() - t, status: r.status, body: r.body }; };
  const before = mail.inbox.length, [known, unknown] = await Promise.all([timed("root@example.test"), timed("nobody@example.test")]);
  mail.delay = 0;
  assert.deepEqual([known.status, known.body], [unknown.status, unknown.body]); assert.ok(Math.abs(known.ms - unknown.ms) < 500, `${known.ms} and ${unknown.ms}`);
  await until(() => mail.inbox.length > before); assert.equal(mail.inbox.length, before + 1); assert.equal(mailsTo("nobody").length, 0);
  for (const bad of ["not an address", "root", "", 5, { $ne: null }]) assert.equal((await ask(bad)).status, 400);
});
test("a failed email is logged, is not called a success, and does not block the next try", async () => {
  mail.refuseSignIn = true;
  const answer = await ask("cat@example.test"); assert.equal(answer.status, 200); await until(() => /was not sent.*App Password/.test(app.log()));
  await until(async () => !((await app.db.collection("users").findOne({ username: "cat" })) as any).resetToken);
  mail.refuseSignIn = false; assert.equal(mailsTo("cat").length, 0);
  await ask("cat@example.test"); await until(() => mailsTo("cat").length === 1);
  await ask("cat@example.test"); await new Promise((r) => setTimeout(r, 500)); assert.equal(mailsTo("cat").length, 1, "at most one link a minute");
  assert.ok(!app.log().includes(PASS)); assert.ok(!app.log().includes(linkToken(mailsTo("cat")[0]))); assert.doesNotMatch(app.log().split("\n").filter((l) => l.includes("[EMAIL]")).join("\n"), /@example/);
});
test("a link left over from when links lasted an hour does not block a new one", async () => {
  const had = mailsTo("ben").length;
  await app.db.collection("users").updateOne({ username: "ben" }, { $set: { resetToken: "0".repeat(64), resetTokenExpiry: new Date(Date.now() + 48 * 60_000).toISOString() } });
  await ask("ben@example.test"); await until(() => mailsTo("ben").length === had + 1);
  await ask("ben@example.test"); await until(() => /a link was made less than a minute ago/.test(app.log())); assert.equal(mailsTo("ben").length, had + 1);
  assert.match(app.log(), /no account has the address that was entered/);
});
test("one visitor can only ask a few times", async () => {
  const from = () => fetch(`${app.url}/api/auth/forgot-password`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.77.0.1" }, body: JSON.stringify({ email: "nobody@example.test" }) }).then((r) => r.status);
  const got = await Promise.all(Array.from({ length: 14 }, from));
  assert.equal(got.filter((s) => s === 200).length, 10); assert.equal(got.filter((s) => s === 429).length, 4);
});
