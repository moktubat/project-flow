// npm run email:test: signs in to the mail server and sends one test message. Never prints the settings themselves.
import "dotenv/config";
import { readMailConfig, sendMessage, verifyMail } from "./mail.js";

const fail = (message: string) => { console.error(`FAILED  ${message}`); process.exitCode = 1; };
const mask = (address: string) => address.replace(/^(.).*(@.*)$/, "$1***$2");

async function main() {
  const read = readMailConfig();
  if ("problems" in read) { fail("The email settings in .env are not complete:"); for (const p of read.problems) console.error(`        - ${p}`); return; }
  const { config } = read;
  console.log(`OK      Settings found: ${config.host}, port ${config.port}, ${config.secure ? "SSL" : "STARTTLS"}`);
  const signedIn = await verifyMail(config);
  if ("reason" in signedIn) return fail(signedIn.reason);
  console.log("OK      Connected and signed in");
  const to = process.env.EMAIL_TEST_TO?.trim() || config.user;
  const text = "This is a test message from ProjectFlow. Email delivery is set up.";
  const sent = await sendMessage({ to, subject: "ProjectFlow test email", text, html: `<p>${text}</p>` });
  if ("reason" in sent) return fail(sent.reason);
  console.log(`OK      The mail server accepted a test message for ${mask(to)} (${sent.response})`);
  console.log("        Check that inbox, and the spam folder. A message that bounces later is reported to the sending mailbox.");
}
main().catch(() => fail("Something unexpected went wrong."));
