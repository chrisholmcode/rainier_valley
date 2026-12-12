/**
 * Fetch slip photos to /tmp so we can eyeball them. Handles both Slack-hosted
 * (`files.slack.com`) via SLACK_BOT_TOKEN and R2-hosted (`loadslip.upload`)
 * via the photo-store. No writes.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/fetch-slip-photos.ts <url> [<url>...]
 */
import { writeFileSync } from "node:fs";
import axios from "axios";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { env } from "../src/config.js";

const r2 = env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_ENDPOINT && env.R2_BUCKET
  ? new S3Client({
      region: "auto",
      endpoint: env.R2_ENDPOINT,
      credentials: { accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY }
    })
  : null;

async function fetchOne(url: string, idx: number): Promise<void> {
  if (url.startsWith("https://loadslip.upload/")) {
    if (!r2) { console.warn(`[${idx}] R2 not configured`); return; }
    const hash = url.slice("https://loadslip.upload/".length);
    try {
      const resp = await r2.send(new GetObjectCommand({ Bucket: env.R2_BUCKET!, Key: hash }));
      if (!resp.Body) { console.warn(`[${idx}] empty R2 body: ${url}`); return; }
      const chunks: Uint8Array[] = [];
      for await (const chunk of resp.Body as AsyncIterable<Uint8Array>) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      const mime = resp.ContentType ?? "application/octet-stream";
      const ext = mime.includes("png") ? "png" : mime.includes("pdf") ? "pdf" : "jpg";
      const path = `/tmp/slip-${idx}.${ext}`;
      writeFileSync(path, bytes);
      console.log(`[${idx}] loadslip.upload → ${path}  (${mime}, ${bytes.length} B)`);
    } catch (err) {
      console.warn(`[${idx}] R2 get failed for ${hash}: ${(err as Error).message}`);
    }
    return;
  }
  if (url.startsWith("https://files.slack.com/")) {
    const resp = await axios.get<ArrayBuffer>(url, {
      responseType: "arraybuffer",
      headers: { Authorization: `Bearer ${env.SLACK_BOT_TOKEN}` },
      validateStatus: () => true
    });
    if (resp.status !== 200) { console.warn(`[${idx}] slack ${resp.status}: ${url}`); return; }
    const ct = (resp.headers["content-type"] as string | undefined) ?? "application/octet-stream";
    const ext = ct.includes("png") ? "png" : ct.includes("pdf") ? "pdf" : "jpg";
    const path = `/tmp/slip-${idx}.${ext}`;
    writeFileSync(path, Buffer.from(resp.data));
    console.log(`[${idx}] slack → ${path}  (${ct}, ${(resp.data as ArrayBuffer).byteLength} B)`);
    return;
  }
  console.warn(`[${idx}] unknown host: ${url}`);
}

async function main(): Promise<void> {
  const urls = process.argv.slice(2);
  if (urls.length === 0) { console.error("Usage: fetch-slip-photos.ts <url> [<url>...]"); process.exit(1); }
  for (let i = 0; i < urls.length; i++) await fetchOne(urls[i], i + 1);
}

main().catch(e => { console.error("fetch failed:", (e as Error).message); process.exit(1); });
