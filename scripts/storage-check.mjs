// Proves the Neon Object Storage bucket end to end: upload, list, read back.
// Run with the env file so the adapter picks up the injected AWS_* values:
//   node --env-file=.env scripts/storage-check.mjs
import { Files } from "files-sdk";
import { neon } from "files-sdk/neon";

const BUCKET = "uploads";
const KEY = "test/hello-goride.txt";
const BODY = `GoRide object storage check\nwritten at ${new Date().toISOString()}\n`;

if (!process.env.AWS_ENDPOINT_URL_S3) {
  console.error("AWS_ENDPOINT_URL_S3 is missing; run `neon deploy` first.");
  process.exit(1);
}

const files = new Files({ adapter: neon({ bucket: BUCKET }) });

const upload = await files.upload(KEY, Buffer.from(BODY, "utf8"), {
  contentType: "text/plain; charset=utf-8"
});
console.log("upload   ->", KEY, upload && upload.size != null ? `(${upload.size} bytes)` : "");

const listing = await files.list();
const keys = (listing.items ?? []).map(entry => entry.key);
console.log("list     ->", keys.length, "object(s):", keys.join(", "));
if (!keys.includes(KEY)) {
  console.error(`list did not include ${KEY}`);
  process.exit(1);
}

const exists = await files.exists(KEY);
console.log("exists   ->", exists);

const downloaded = await files.download(KEY);
const text = await downloaded.text();
console.log("contents ->");
console.log(text.trimEnd());

if (text !== BODY) {
  console.error("downloaded bytes differ from what was uploaded");
  process.exit(1);
}
console.log("match    -> read-back is byte-identical to the upload");
