// Who is asked to sign in, what the cookies look like, and that a wrong NODE_ENV on Vercel does no harm.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./helpers.js";

type App = Awaited<ReturnType<typeof startApp>>;
let app: App, vercel: App, cookies: string[];
const ask = (on: App, address: string, { method = "GET", cookie = "", origin = "", body }: { method?: string; cookie?: string; origin?: string; body?: unknown } = {}) =>
  fetch(on.url + address, { method, headers: { "content-type": "application/json", ...(cookie && { cookie }), ...(origin && { origin }) }, body: body === undefined ? undefined : JSON.stringify(body) });
const signIn = async (on: App) => (await ask(on, "/api/auth/login", { method: "POST", body: { usernameOrEmail: "root", password: on.password } })).headers.getSetCookie();
const jar = (list: string[]) => list.map((c) => c.split(";")[0]).join("; ");
const named = (list: string[], name: string) => list.find((c) => c.startsWith(`${name}=`)) ?? "";

before(async () => {
  app = await startApp(); await app.person("root");
  vercel = await startApp({ entry: "tests/vercel-server.ts", env: { VERCEL: "1", VERCEL_ENV: "production", NODE_ENV: "development" } }); await vercel.person("root");
  cookies = await signIn(app);
});
after(async () => { await Promise.all([app?.stop(), vercel?.stop()]); });

test("a visitor without a session is refused and learns nothing", async () => {
  for (const cookie of ["", "signed_in=1", "session_token=; signed_in=1", `session_token=${"0".repeat(64)}; signed_in=1`]) {
    const r = await ask(app, "/api/auth/session", { cookie });
    assert.equal(r.status, 401, cookie); assert.deepEqual(Object.keys(await r.json() as object), ["error"]);
    assert.equal(/signed_in=;/.test(r.headers.getSetCookie().join()), cookie !== "", "a wrong hint is removed");
  }
  assert.equal((await ask(app, "/api/projects", { cookie: "signed_in=1" })).status, 401);
});
test("signing in sets a protected session cookie for 30 days, and a hint that holds nothing", async () => {
  const session = named(cookies, "session_token"), hint = named(cookies, "signed_in");
  for (const c of [session, hint]) { assert.match(c, /Max-Age=2592000/); assert.match(c, /; Secure/); assert.match(c, /SameSite=Strict/); }
  assert.match(session, /HttpOnly/); assert.doesNotMatch(hint, /HttpOnly/); assert.match(hint, /^signed_in=1;/);
  assert.equal((await ask(app, "/api/auth/session", { cookie: jar(cookies) })).status, 200);
});
test("someone who signed in before the hint existed gets it", async () => {
  const r = await ask(app, "/api/auth/session", { cookie: jar([named(cookies, "session_token")]) });
  assert.equal(r.status, 200); assert.match(named(r.headers.getSetCookie(), "signed_in"), /^signed_in=1;/);
});
test("an expired session is refused and removed", async () => {
  const mine = await signIn(app), before = await app.db.collection("sessions").countDocuments();
  const newest: any = await app.db.collection("sessions").find().sort({ createdAt: -1 }).limit(1).next();
  await app.db.collection("sessions").updateOne({ _id: newest._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const r = await ask(app, "/api/auth/session", { cookie: jar(mine) });
  assert.equal(r.status, 401); assert.match(named(r.headers.getSetCookie(), "signed_in"), /^signed_in=;/);
  assert.equal(await app.db.collection("sessions").countDocuments(), before - 1);
});
test("signing out removes both cookies and ends the session", async () => {
  const mine = await signIn(app), r = await ask(app, "/api/auth/logout", { method: "POST", cookie: jar(mine), body: {} });
  assert.equal(r.status, 200); for (const name of ["session_token", "signed_in"]) assert.match(named(r.headers.getSetCookie(), name), /=;.*Expires=Thu, 01 Jan 1970/);
  assert.equal((await ask(app, "/api/auth/session", { cookie: jar(mine) })).status, 401);
});
test("on Vercel the protections stay on, even with NODE_ENV=development", async () => {
  const mine = await signIn(vercel);
  assert.match(named(mine, "session_token"), /; Secure/); assert.match(named(mine, "session_token"), /HttpOnly/);
  assert.equal((await ask(vercel, "/api/auth/session", { cookie: jar(mine) })).status, 200);
  for (const origin of ["http://localhost:5173", "http://127.0.0.1:3000"]) {
    assert.equal((await ask(vercel, "/api/auth/session", { origin })).headers.get("access-control-allow-origin"), null);
    assert.equal((await ask(vercel, "/api/auth/logout", { method: "POST", cookie: jar(mine), origin, body: {} })).status, 403);
  }
  assert.match((await ask(vercel, "/api/auth/session")).headers.get("content-security-policy") ?? "", /default-src 'self'/);
});
