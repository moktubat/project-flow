/**
* @license
* SPDX-License-Identifier: Apache-2.0
*/
import { v2 as cloudinary } from "cloudinary";
import crypto from "crypto";
import { Resend } from "resend";
import dotenv from "dotenv";

dotenv.config();

// ─── Startup environment validation
const missingEnvWarnings: string[] = [];
if (!process.env.CLOUDINARY_URL && !(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET)) {
  missingEnvWarnings.push("CLOUDINARY_URL or (CLOUDINARY_CLOUD_NAME + CLOUDINARY_API_KEY + CLOUDINARY_API_SECRET)");
}
if (!process.env.RESEND_API_KEY) {
  missingEnvWarnings.push("RESEND_API_KEY");
}

// ─── Cloudinary ───────────────────────────────────────────────────────────────
export let isCloudinaryConfigured = false;
if (process.env.CLOUDINARY_URL) {
  cloudinary.config();
  isCloudinaryConfigured = true;
} else if (
  process.env.CLOUDINARY_CLOUD_NAME &&
  process.env.CLOUDINARY_API_KEY &&
  process.env.CLOUDINARY_API_SECRET
) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  isCloudinaryConfigured = true;
}

// ─── Resend ───────────────────────────────────────────────────────────────────
let resendInstance: Resend | null = null;
if (process.env.RESEND_API_KEY) {
  resendInstance = new Resend(process.env.RESEND_API_KEY);
}

// ─── Allowed MIME types for upload validation ─────────────────────────────────
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp",
  "application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/csv", "text/plain",
]);

const IMAGE_MIME_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp",
]);

export function parseMimeFromDataUri(dataUri: string): string | null {
  const match = dataUri.match(/^data:([a-zA-Z0-9][a-zA-Z0-9!#$&\-^_]+\/[a-zA-Z0-9][a-zA-Z0-9!#$&\-^_.+]+);base64,/);
  return match ? match[1].toLowerCase() : null;
}

export function validateUpload(
  base64Data: string,
  filename: string,
  kind?: string
): { ok: true } | { ok: false; error: string } {
  const ALLOWED_IMAGE_EXT = /\.(jpe?g|png|gif|webp)$/i;
  const ALLOWED_DOC_EXT = /\.(pdf|docx?|xlsx?|pptx?|csv|txt)$/i;
  const isImageExt = ALLOWED_IMAGE_EXT.test(filename);
  const isDocExt = ALLOWED_DOC_EXT.test(filename);

  if (!isImageExt && !isDocExt) return { ok: false, error: "Unsupported file type." };
  if (kind === "cover" && !isImageExt) return { ok: false, error: "Cover images must be JPG, PNG, GIF, or WEBP." };

  // Cloudinary's library also accepts file paths and web addresses here. Anything but file data must be refused,
  // or a caller could make the server upload its own files.
  const mime = typeof base64Data === "string" ? parseMimeFromDataUri(base64Data) : null;
  if (!mime) return { ok: false, error: "File data is missing or not readable." };
  {
    if (!ALLOWED_MIME_TYPES.has(mime)) return { ok: false, error: `File MIME type "${mime}" is not permitted.` };
    if (kind === "cover" && !IMAGE_MIME_TYPES.has(mime)) return { ok: false, error: "Cover images must be an image MIME type." };
    if (isImageExt && !IMAGE_MIME_TYPES.has(mime)) return { ok: false, error: "File extension and content type do not match." };
    if (isDocExt && IMAGE_MIME_TYPES.has(mime)) return { ok: false, error: "File extension and content type do not match." };
  }
  const encoded = base64Data.slice(base64Data.indexOf(",") + 1);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return { ok: false, error: "File data is missing or not readable." };
  if (!contentMatches(filename.split(".").pop()!.toLowerCase(), Buffer.from(encoded.slice(0, 4096), "base64"))) return { ok: false, error: "The file's content does not match its type." };
  return { ok: true };
}

/** Compares the first bytes with what the extension promises. */
function contentMatches(ext: string, head: Buffer): boolean {
  const starts = (...bytes: number[]) => bytes.every((b, i) => head[i] === b);
  switch (ext) {
    case "png": return starts(0x89, 0x50, 0x4e, 0x47);
    case "jpg": case "jpeg": return starts(0xff, 0xd8, 0xff);
    case "gif": return starts(0x47, 0x49, 0x46, 0x38);
    case "webp": return head.subarray(8, 12).toString("latin1") === "WEBP";
    case "pdf": return starts(0x25, 0x50, 0x44, 0x46);
    case "docx": case "xlsx": case "pptx": return starts(0x50, 0x4b);
    case "doc": case "xls": case "ppt": return starts(0xd0, 0xcf, 0x11, 0xe0);
    default: return !head.includes(0); // csv and txt
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
export function extractPublicIdFromUrl(
  url: string
): { public_id: string; resource_type: string } | null {
  try {
    if (!url || !url.includes("res.cloudinary.com")) return null;
    const parts = url.split("/");
    const uploadIdx = parts.indexOf("upload");
    if (uploadIdx === -1) return null;

    const resource_type = parts[uploadIdx - 1] || "image";
    const rest = parts.slice(uploadIdx + 1);
    const filtered = rest[0] && /^v\d+$/.test(rest[0]) ? rest.slice(1) : rest;
    const clean = filtered[0] && filtered[0].includes(",") ? filtered.slice(1) : filtered;
    const pathWithExt = clean.join("/");
    const dotIdx = pathWithExt.lastIndexOf(".");
    const public_id = dotIdx !== -1 ? pathWithExt.substring(0, dotIdx) : pathWithExt;

    return { public_id, resource_type };
  } catch (err) {
    return null;
  }
}

// ─── Upload ───────────────────────────────────────────────────────────────────
export async function uploadToCloudinary(
  base64Data: string,
  filename: string,
  folderName: string = "projectflow"
): Promise<{ url: string; public_id?: string }> {
  try {
    const isRawFile = !/\.(jpe?g|png|gif|webp|bmp|tiff|heic)$/i.test(filename);
    const sanitized = filename
      .replace(/[,/\\]/g, "_")
      .replace(/[^a-zA-Z0-9._-]/g, "_");
    const lastDot = sanitized.lastIndexOf(".");
    // The random part keeps one upload from replacing another with the same file name.
    const publicId = `${lastDot > 0 ? sanitized.slice(0, lastDot) : sanitized}_${crypto.randomBytes(8).toString("hex")}`;
    const ext = isRawFile && lastDot > 0 ? sanitized.slice(lastDot + 1).toLowerCase() : undefined;

    const result = await cloudinary.uploader.upload(base64Data, {
      folder: folderName,
      public_id: publicId,
      overwrite: false,
      resource_type: isRawFile ? "raw" : "image",
      ...(ext ? { format: ext } : {}),
    });

    return { url: result.secure_url, public_id: result.public_id };
  } catch (error: any) {
    console.error("[CLOUDINARY] Upload failed:", error.message ?? error);
    throw new Error(`Cloudinary upload failed: ${error.message ?? error}`);
  }
}

// Upload signature generation for client-side direct uploads
export function generateUploadSignature(folder: string): { timestamp: number; signature: string; apiKey: string; cloudName: string; allowedFormats: string } | null {
  if (!isCloudinaryConfigured) return null;
  const cfg = cloudinary.config();
  if (!cfg.api_secret || !cfg.api_key || !cfg.cloud_name) return null;
  const timestamp = Math.round(Date.now() / 1000);
  // Part of the signature, so the browser cannot upload other kinds of files.
  const allowedFormats = "jpg,jpeg,png,gif,webp,pdf,doc,docx,xls,xlsx,ppt,pptx,csv,txt";
  const signature = cloudinary.utils.api_sign_request({ timestamp, folder, allowed_formats: allowedFormats }, cfg.api_secret);
  return { timestamp, signature, apiKey: cfg.api_key as string, cloudName: cfg.cloud_name as string, allowedFormats };
}

// ─── Delete ───────────────────────────────────────────────────────────────────
export async function deleteFromCloudinary(url: string): Promise<boolean> {
  const meta = extractPublicIdFromUrl(url);
  if (!meta?.public_id.startsWith("projectflow_workspace/")) return false;

  if (!isCloudinaryConfigured) return true;

  try {
    const result = await cloudinary.uploader.destroy(meta.public_id, {
      resource_type: meta.resource_type as any,
    });
    return result.result === "ok";
  } catch (err: any) {
    console.error(`[CLOUDINARY] Delete failed for "${meta.public_id}":`, err.message ?? err);
    return false;
  }
}

// ─── Email ────────────────────────────────────────────────────────────────────
const EMAIL_SEND_TIMEOUT_MS = 8000;

export async function sendEmail({
  to,
  subject,
  html,
}: {
  to: string;
  subject: string;
  html: string;
}): Promise<{ success: boolean; data?: any; error?: string; simulated?: boolean }> {
  if (!resendInstance) {
    return { success: true, simulated: true };
  }
  try {
    const fromAddress =
      process.env.RESEND_FROM_EMAIL ?? "ProjectFlow <onboarding@resend.dev>";

    const timeout = new Promise<{ timedOut: true }>((resolve) =>
      setTimeout(() => resolve({ timedOut: true }), EMAIL_SEND_TIMEOUT_MS)
    );

    const result = await Promise.race([
      resendInstance.emails.send({ from: fromAddress, to, subject, html }),
      timeout,
    ]);

    if ("timedOut" in result) {
      console.error(`[RESEND] Timed out after ${EMAIL_SEND_TIMEOUT_MS}ms sending "${subject}"`);
      return { success: false, error: "Email send timed out." };
    }

    const { data, error } = result;
    if (error) {
      console.error(`[RESEND] Rejected "${subject}":`, error.message ?? error);
      return { success: false, error: error.message ?? String(error) };
    }

    return { success: true, data };
  } catch (error: any) {
    console.error(`[RESEND] Failed to send "${subject}":`, error.message ?? error);
    return { success: false, error: error.message ?? String(error) };
  }
}

// ─── Formatted notification email ─────────────────────────────────────────────
export async function deliverFormattedNotification({
  recipientName,
  recipientEmail,
  subject,
  heading,
  message,
  actionLabel,
  actionUrl,
  metaDetails,
}: {
  recipientName: string;
  recipientEmail: string;
  subject: string;
  heading: string;
  message: string;
  actionLabel?: string;
  actionUrl?: string;
  metaDetails?: { label: string; value: string }[];
}): Promise<boolean> {
  if (!recipientEmail) return false;

  const esc = (s: string) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const metaRowsHtml =
    metaDetails && metaDetails.length > 0
      ? `<div style="background:#f1f5f9;padding:14px;border-radius:8px;margin-bottom:24px;font-size:13px;font-family:monospace;">
${metaDetails
        .map(
          (item) =>
            `<div style="margin-bottom:6px;">
<strong style="color:#475569;">${esc(item.label)}:</strong>
<span style="color:#0f172a;"> ${esc(item.value)}</span>
</div>`
        )
        .join("")}
</div>`
      : "";

  const actionButtonHtml =
    actionUrl && actionLabel
      ? `<div style="text-align:center;margin:28px 0;">
<a href="${esc(actionUrl)}"
style="background:#0d9488;color:#fff;padding:12px 24px;font-size:14px;
font-weight:bold;border-radius:6px;text-decoration:none;display:inline-block;">
${esc(actionLabel)}
</a>
</div>`
      : "";

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>${esc(subject)}</title></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;
background:#f8fafc;padding:24px;margin:0;">
<div style="max-width:580px;margin:0 auto;background:#fff;border-radius:12px;
border:1px solid #e2e8f0;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.05);">
<div style="background:#3d1a6e;padding:32px 24px;text-align:center;color:#fff;">
<div style="font-size:24px;font-weight:bold;letter-spacing:-.025em;margin:0;">ProjectFlow</div>
<div style="font-size:11px;text-transform:uppercase;letter-spacing:.1em;
color:#0d9488;font-weight:700;margin-top:4px;">Collaborate Professionally</div>
</div>
<div style="padding:32px 24px;">
<p style="font-size:15px;color:#334155;margin-top:0;">
Hello <strong>${esc(recipientName)}</strong>,
</p>
<h2 style="font-size:18px;color:#0f172a;font-weight:700;margin:16px 0 12px;">${esc(heading)}</h2>
<p style="font-size:14px;color:#475569;line-height:1.6;margin-bottom:24px;">${esc(message)}</p>
${metaRowsHtml}
${actionButtonHtml}
<hr style="border:none;border-top:1px solid #f1f5f9;margin:28px 0;" />
<p style="font-size:11px;color:#94a3b8;text-align:center;margin:0;line-height:1.4;">
You received this automated alert because you are registered on ProjectFlow.<br/>
&copy; ${new Date().getFullYear()} ProjectFlow &mdash; Hosted on secure workspace server.
</p>
</div>
</div>
</body>
</html>`;

  const result = await sendEmail({ to: recipientEmail, subject, html });
  return result.success;
}