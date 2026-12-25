// Run: node scripts/check-youtube.js  (no database or YouTube account needed)
const assert = require("node:assert");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { buildMetadata, localFile, sendFile } = require("../services/youtubeService");

// ---- metadata limits
const m = buildMetadata({ caption: "First <b>line\nsecond", hashtags: ["#one", "two"] });
assert.equal(m.snippet.title, "First bline");
assert.equal(m.snippet.description, "First bline\nsecond\n\n#one #two");
assert.deepEqual(m.snippet.tags, ["one", "two"]);
assert.deepEqual(m.status, { privacyStatus: "public", selfDeclaredMadeForKids: false });
assert.equal(buildMetadata({ caption: "x".repeat(300) }).snippet.title.length, 100);
assert.ok(Buffer.byteLength(buildMetadata({ caption: "न".repeat(4000) }).snippet.description) <= 5000);
const own = buildMetadata({ caption: "c", youtubeTitle: "T", youtubePrivacy: "unlisted", youtubeMadeForKids: true });
assert.equal(own.snippet.title, "T");
assert.deepEqual(own.status, { privacyStatus: "unlisted", selfDeclaredMadeForKids: true });

// ---- only files inside uploads/
assert.equal(localFile("https://evil.example/video.mp4"), "");
assert.equal(localFile("https://x/uploads/..%2F..%2Fserver.js"), "");
assert.equal(localFile("https://x/uploads/..%2Fserver.js"), "");

// ---- resumable upload against a local stand-in for YouTube
async function upload({ size, dropAt, commitThenDrop }) {
  let got = Buffer.alloc(0);
  let puts = 0;
  let published = 0;
  let id = "";
  const server = http.createServer((req, res) => {
    const parts = [];
    req.on("data", (d) => parts.push(d));
    req.on("end", () => {
      const body = Buffer.concat(parts);
      if (req.method === "POST") {
        res.writeHead(200, { location: `${base}/session` });
        return res.end();
      }
      if (body.length) {
        puts += 1;
        if (puts === dropAt) {
          got = Buffer.concat([got, body.subarray(0, 256 * 1024)]); // only part of it arrived
          return req.socket.destroy();
        }
        assert.equal(Number(/bytes (\d+)-/.exec(req.headers["content-range"])[1]), got.length);
        got = Buffer.concat([got, body]);
      }
      if (got.length === size) {
        if (!id) published += 1;
        const first = !id;
        id = "vid123";
        if (commitThenDrop && first) return req.socket.destroy(); // published, but the reply was lost
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ id }));
      }
      res.writeHead(308, got.length ? { range: `bytes=0-${got.length - 1}` } : {});
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const realFetch = global.fetch;
  global.fetch = (url, opts) => realFetch(String(url).replace("https://www.googleapis.com", base), opts);
  const file = path.join(os.tmpdir(), `yt-check-${process.pid}.mp4`);
  const data = crypto.randomBytes(size);
  fs.writeFileSync(file, data);
  let beats = 0;
  try {
    const result = await sendFile(file, m, async () => "token", async () => { beats += 1; }, 5);
    assert.equal(result, "vid123");
    assert.ok(got.equals(data), "every byte arrives once, in order");
    assert.equal(published, 1);
    return beats;
  } finally {
    global.fetch = realFetch;
    fs.unlinkSync(file);
    server.closeAllConnections();
    server.close();
  }
}

(async () => {
  const MB = 1024 * 1024;
  await upload({ size: 3 * MB });
  assert.ok((await upload({ size: 40 * MB })) >= 2, "progress is reported between chunks");
  await upload({ size: 40 * MB, dropAt: 2 });
  await upload({ size: 20 * MB, commitThenDrop: true });
  console.log("youtube ok");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
