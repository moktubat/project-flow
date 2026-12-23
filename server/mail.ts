import nodemailer from "nodemailer";

/** All email goes through one SMTP account, for example a free Gmail account with an App Password. */
export interface MailConfig { host: string; port: number; secure: boolean; user: string; pass: string; from: string }
type Env = Record<string, string | undefined>;
export type SendResult = { ok: true; response: string } | { ok: false; reason: string };

const EXAMPLES = /^your-/i;
const isLocal = (host: string) => ["localhost", "127.0.0.1", "::1"].includes(host);

/** Reads the settings, or lists everything that is wrong with them. The values themselves are never repeated. */
export function readMailConfig(env: Env = process.env): { config: MailConfig } | { problems: string[] } {
  const get = (key: string) => (env[key] ?? "").trim();
  const problems: string[] = [];
  for (const key of ["SMTP_HOST", "SMTP_USER", "SMTP_PASS"]) {
    if (!get(key)) problems.push(`${key} is not set.`);
    else if (EXAMPLES.test(get(key))) problems.push(`${key} still has the example value.`);
  }
  const port = Number(get("SMTP_PORT") || 465);
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push("SMTP_PORT must be a port number, such as 465 or 587.");
  const mode = get("SMTP_SECURE").toLowerCase();
  if (!["", "true", "false"].includes(mode)) problems.push("SMTP_SECURE must be true or false.");
  const secure = mode ? mode === "true" : port === 465;
  if (port === 465 && !secure) problems.push("Port 465 needs SMTP_SECURE=true.");
  if (port === 587 && secure) problems.push("Port 587 needs SMTP_SECURE=false. The connection is still encrypted, with STARTTLS.");
  const from = get("MAIL_FROM") || get("SMTP_USER");
  if (EXAMPLES.test(from) && !EXAMPLES.test(get("SMTP_USER"))) problems.push("MAIL_FROM still has the example value.");
  else if (from && !/[^\s@<>]+@[^\s@<>]+/.test(from)) problems.push("MAIL_FROM is not an email address.");
  if (problems.length) return { problems };
  const host = get("SMTP_HOST");
  // Google shows an App Password in four groups. The spaces are not part of it.
  const pass = /(^|\.)(gmail|googlemail)\.com$/i.test(host) ? get("SMTP_PASS").replace(/\s+/g, "") : get("SMTP_PASS");
  return { config: { host, port, secure, user: get("SMTP_USER"), pass, from: from.includes("<") ? from : `ProjectFlow <${from}>` } };
}

function transport(c: MailConfig) {
  return nodemailer.createTransport({
    host: c.host, port: c.port, secure: c.secure, auth: { user: c.user, pass: c.pass },
    // Never send the password over an open connection. Only a mail server on this same computer may do without encryption.
    requireTLS: !c.secure && !isLocal(c.host),
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    disableFileAccess: true, disableUrlAccess: true,
  });
}

/** Says what went wrong in a form that is safe to log: no passwords, reset links or addresses. */
export function describeFailure(error: any, c?: Pick<MailConfig, "user" | "pass">): string {
  let detail = String(error?.response || error?.message || error);
  for (const secret of c ? [c.pass, Buffer.from(c.pass).toString("base64"), Buffer.from(`\0${c.user}\0${c.pass}`).toString("base64"), c.user] : []) if (secret) detail = detail.replaceAll(secret, "[hidden]");
  detail = detail.replace(/[^\s<>@:]+@[^\s<>@,;]+/g, "[address]").replace(/[a-f0-9]{64}/gi, "[token]").replace(/\s+/g, " ").slice(0, 300);
  const hint = {
    EAUTH: "The mail server refused the sign-in. For Gmail, SMTP_USER must be the full address and SMTP_PASS a Google App Password, not the normal password.",
    EENVELOPE: "The mail server refused the sender or the recipient.",
    EMESSAGE: "The mail server refused the message.",
    EDNS: "The mail server was not found. Check SMTP_HOST and the internet connection.",
    ETLS: "No encrypted connection could be made. Check SMTP_PORT and SMTP_SECURE.",
    ETIMEDOUT: "The mail server did not answer in time. A firewall may block the port.",
    ECONNECTION: "No connection to the mail server. Check SMTP_HOST and SMTP_PORT, and whether a firewall blocks the port.",
    ESOCKET: "The connection to the mail server failed. Check SMTP_HOST, SMTP_PORT and SMTP_SECURE.",
  }[String(error?.code)] ?? "The email could not be sent.";
  return `${hint} [${error?.code ?? "no code"}] ${detail}`;
}

/** Connects and signs in, without sending anything. */
export async function verifyMail(c: MailConfig): Promise<{ ok: true } | { ok: false; reason: string }> {
  const t = transport(c);
  try { await t.verify(); return { ok: true }; } catch (e) { return { ok: false, reason: describeFailure(e, c) }; } finally { t.close(); }
}

/** "ok" means that the mail server accepted the message for this recipient, and nothing less. */
export async function sendMessage(message: { to: string; subject: string; html: string; text?: string }, env: Env = process.env): Promise<SendResult> {
  const read = readMailConfig(env);
  if ("problems" in read) return { ok: false, reason: `Email is not set up. ${read.problems.join(" ")}` };
  const t = transport(read.config);
  try {
    // As an object, so that a comma in the address cannot add more recipients.
    const info = await t.sendMail({ ...message, from: read.config.from, to: { name: "", address: message.to } });
    if (!info.accepted.length || info.rejected.length) return { ok: false, reason: describeFailure({ code: "EENVELOPE", response: info.response }, read.config) };
    return { ok: true, response: String(info.response).match(/^\d{3}( \d\.\d\.\d)?/)?.[0] ?? "accepted" };
  } catch (e) { return { ok: false, reason: describeFailure(e, read.config) }; } finally { t.close(); }
}

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The colours are the app's own, written out because email programs do not read stylesheets. */
export function passwordResetEmail({ name, url, minutes }: { name: string; url: string; minutes: number }) {
  const subject = "Reset your ProjectFlow password";
  const expires = `This link works once and expires in ${minutes} minutes.`;
  const warning = "If you did not ask for this, ignore this email. Your password stays the same. Never share this link with anyone.";
  const text = `Hello ${name},\n\nWe received a request to reset your ProjectFlow password. Open this link to choose a new one:\n\n${url}\n\n${expires}\n\n${warning}\n\nProjectFlow`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${subject}</title></head>
<body style="margin:0;padding:24px;background:#F6F6F6;font-family:'DM Sans',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#151616;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FFFFFF;border-radius:16px;">
<tr><td style="padding:24px 32px;border-bottom:1px solid #EDEDED;font-size:18px;font-weight:600;color:#C4472A;">ProjectFlow</td></tr>
<tr><td style="padding:32px;font-size:15px;line-height:1.6;">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;font-weight:600;">Reset your password</h1>
<p style="margin:0 0 16px;">Hello ${esc(name)},</p>
<p style="margin:0 0 24px;">We received a request to reset your ProjectFlow password. Use the button below to choose a new one.</p>
<p style="margin:0 0 24px;"><a href="${esc(url)}" style="display:inline-block;padding:12px 24px;border-radius:10px;background:#C4472A;color:#FFFFFF;font-weight:600;text-decoration:none;">Reset password</a></p>
<p style="margin:0 0 24px;font-weight:600;">${expires}</p>
<p style="margin:0 0 4px;font-size:13px;color:#696A6A;">If the button does not work, copy this address into your browser:</p>
<p style="margin:0 0 24px;font-size:13px;word-break:break-all;"><a href="${esc(url)}" style="color:#C4472A;">${esc(url)}</a></p>
<p style="margin:0;padding-top:20px;border-top:1px solid #EDEDED;font-size:13px;color:#696A6A;">${warning}</p>
</td></tr></table>
</td></tr></table>
</body>
</html>`;
  return { subject, html, text };
}
