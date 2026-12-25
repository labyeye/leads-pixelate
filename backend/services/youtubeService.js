const fs = require("fs");
const path = require("path");
const SocialAccount = require("../models/SocialAccount");
const { encrypt, decrypt } = require("../utils/encryption");
const log = require("../utils/logger").scope("YouTube");

const API = "https://www.googleapis.com/youtube/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/youtube/v3";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload";
const READ_SCOPE = "https://www.googleapis.com/auth/youtube.readonly";
const UPLOADS_DIR = path.join(__dirname, "../uploads");
const CHUNK = 16 * 1024 * 1024; // YouTube wants multiples of 256KB
const MAX_THUMBNAIL = 2 * 1024 * 1024;
const PRIVACY = ["public", "unlisted", "private"];

const configured = () =>
  !!(process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET && process.env.ENCRYPTION_SECRET);
const redirectUri = () =>
  process.env.YOUTUBE_OAUTH_CALLBACK_URL ||
  "https://leads-backend.pixelatenest.com/api/social/auth/youtube/callback";

const authUrl = (state) =>
  "https://accounts.google.com/o/oauth2/v2/auth?" +
  new URLSearchParams({
    client_id: process.env.YOUTUBE_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: `${UPLOAD_SCOPE} ${READ_SCOPE}`,
    access_type: "offline",
    prompt: "consent select_account",
    state,
  });

async function tokenRequest(params) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.YOUTUBE_CLIENT_ID,
      client_secret: process.env.YOUTUBE_CLIENT_SECRET,
      ...params,
    }),
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json();
  if (!res.ok || data.error)
    throw Object.assign(new Error(data.error_description || data.error || "Google sign-in failed"), { code: data.error });
  return data;
}

async function readJson(res) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `YouTube returned ${res.status}`);
  return data;
}

const apiGet = async (pathAndQuery, token) =>
  readJson(
    await fetch(`${API}/${pathAndQuery}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30000),
    }),
  );

const expiryOf = (t) => new Date(Date.now() + (t.expires_in || 3600) * 1000);

/** Saves the channel picked on Google's screen. Returns how many channels were saved. */
async function connect(code, user) {
  const t = await tokenRequest({ code, redirect_uri: redirectUri(), grant_type: "authorization_code" });
  const granted = String(t.scope).split(" ");
  if (![UPLOAD_SCOPE, READ_SCOPE].every((s) => granted.includes(s)))
    throw new Error("Please tick both YouTube permissions on Google's screen and try again");
  if (!t.refresh_token) throw new Error("Google did not grant offline access. Please try again");
  const { items = [] } = await apiGet("channels?part=snippet&mine=true", t.access_token);
  if (!items.length) throw new Error("This Google account has no YouTube channel. Create one first");

  for (const c of items) {
    await SocialAccount.findOneAndUpdate(
      { platform: "youtube", accountId: c.id, tenantId: user.tenantId || null },
      {
        accountName: c.snippet?.title || "YouTube channel",
        profilePicture: c.snippet?.thumbnails?.default?.url || "",
        accessToken: t.access_token,
        tokenExpiry: expiryOf(t),
        refreshToken: encrypt(t.refresh_token),
        isActive: true,
        connectedBy: user._id,
      },
      { upsert: true, runValidators: true },
    );
  }
  return items.length;
}

/** Google access tokens last an hour, so renew when under 5 minutes are left. */
async function accessToken(accountId) {
  const acc = await SocialAccount.findById(accountId).select("+refreshToken");
  if (!acc) throw new Error("This YouTube channel is no longer connected");
  if (acc.tokenExpiry && acc.tokenExpiry.getTime() - Date.now() > 5 * 60 * 1000) return acc.accessToken;
  let t;
  try {
    t = await tokenRequest({ refresh_token: decrypt(acc.refreshToken), grant_type: "refresh_token" });
  } catch (e) {
    if (e.code === "invalid_grant") throw new Error("YouTube access expired or was removed. Connect the channel again");
    throw e;
  }
  acc.accessToken = t.access_token;
  acc.tokenExpiry = expiryOf(t);
  await acc.save();
  return t.access_token;
}

/** Only files in our own uploads folder are sent: the server never fetches a URL someone typed in. */
function localFile(url) {
  const m = /\/uploads\/([^/?#]+)(?:[?#].*)?$/.exec(url || "");
  if (!m) return "";
  const name = path.basename(decodeURIComponent(m[1]));
  const file = path.join(UPLOADS_DIR, name);
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : "";
}

/** Cuts text to a UTF-8 byte limit without splitting a character. */
function cutBytes(text, max) {
  let out = "";
  let size = 0;
  for (const ch of text) {
    size += Buffer.byteLength(ch);
    if (size > max) break;
    out += ch;
  }
  return out;
}

/** The video's title, description and tags within YouTube's limits (which also refuse < and >). */
function buildMetadata(post) {
  const clean = (s) => String(s || "").replace(/[<>]/g, "").trim();
  const firstLine = clean(post.caption).split("\n")[0];
  const title = Array.from(clean(post.youtubeTitle) || firstLine || "Untitled video").slice(0, 100).join("").trim();
  const hashtags = (post.hashtags || []).map((h) => clean(h).replace(/^#+/, "")).filter(Boolean);
  const tags = [];
  let used = 0;
  for (const tag of hashtags) {
    used += tag.length + 3; // the 500 limit counts commas, and quotes around tags with spaces
    if (used > 500) break;
    tags.push(tag);
  }
  const description = [clean(post.caption), hashtags.map((h) => `#${h}`).join(" ")].filter(Boolean).join("\n\n");
  return {
    snippet: { title, description: cutBytes(description, 5000), tags, categoryId: "22" },
    status: {
      privacyStatus: PRIVACY.includes(post.youtubePrivacy) ? post.youtubePrivacy : "public",
      selfDeclaredMadeForKids: !!post.youtubeMadeForKids,
    },
  };
}

const MIME = { ".mp4": "video/mp4", ".m4v": "video/x-m4v", ".mov": "video/quicktime" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Resumable upload. After a dropped connection we ask YouTube how much it has and go on from
 * there, so a retry can't publish the same video twice. onProgress runs after every chunk.
 */
async function sendFile(file, metadata, getToken, onProgress, retryMs = 2000) {
  const { size } = await fs.promises.stat(file);
  if (!size) throw new Error("The video file is empty");
  const start = await fetch(`${UPLOAD_API}/videos?uploadType=resumable&part=snippet,status`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await getToken()}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Length": String(size),
      "X-Upload-Content-Type": MIME[path.extname(file).toLowerCase()] || "video/*",
    },
    body: JSON.stringify(metadata),
    signal: AbortSignal.timeout(60000),
  });
  if (!start.ok) await readJson(start);
  const session = start.headers.get("location");
  if (!session) throw new Error("YouTube did not start the upload");

  const handle = await fs.promises.open(file, "r");
  try {
    let offset = 0;
    let failures = 0;
    let checkOnly = false; // ask for the received range instead of sending bytes
    for (;;) {
      let res;
      try {
        const length = checkOnly ? 0 : Math.min(CHUNK, size - offset);
        const body = Buffer.alloc(length);
        if (length) await handle.read(body, 0, length, offset);
        res = await fetch(session, {
          method: "PUT",
          redirect: "manual", // 308 here means "send more", not a redirect
          headers: {
            Authorization: `Bearer ${await getToken()}`,
            "Content-Range": length ? `bytes ${offset}-${offset + length - 1}/${size}` : `bytes */${size}`,
          },
          body,
          signal: AbortSignal.timeout(5 * 60 * 1000),
        });
        if (res.status >= 500) throw new Error(`YouTube returned ${res.status}`);
        if (res.ok) {
          const id = (await res.json()).id;
          if (!id) throw new Error("YouTube did not return a video id");
          return id;
        }
      } catch (err) {
        if (++failures > 5) throw new Error(`Video upload was interrupted: ${err.message}`);
        await onProgress?.();
        await wait(retryMs * 2 ** (failures - 1));
        checkOnly = true;
        continue;
      }
      if (res.status !== 308) await readJson(res);
      const range = /bytes=0-(\d+)/.exec(res.headers.get("range") || "");
      const next = range ? Number(range[1]) + 1 : 0;
      if (next > offset) failures = 0;
      else if (!checkOnly && ++failures > 5) throw new Error("Video upload is not making progress");
      offset = next;
      // Everything received but no video yet: keep asking until YouTube finishes it.
      checkOnly = offset >= size;
      if (checkOnly) {
        if (++failures > 5) throw new Error("YouTube did not confirm the upload");
        await wait(retryMs);
      }
      await onProgress?.();
    }
  } finally {
    await handle.close();
  }
}

async function setThumbnail(videoId, url, token) {
  const file = localFile(url);
  if (!file) return;
  const sharp = require("sharp");
  const image = await sharp(file)
    .rotate()
    .resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 88 })
    .toBuffer();
  if (image.length > MAX_THUMBNAIL) throw new Error("Thumbnail is over 2MB");
  await readJson(
    await fetch(`${UPLOAD_API}/thumbnails/set?videoId=${encodeURIComponent(videoId)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg" },
      body: image,
      signal: AbortSignal.timeout(60000),
    }),
  );
}

/** Uploads the post's video to the channel and returns the video id. */
async function publish(account, post, onProgress) {
  if (post.postType !== "reel" || !post.videoUrl) throw new Error("YouTube only accepts video posts");
  const file = localFile(post.videoUrl);
  if (!file) throw new Error("The video file was not found on the server. Upload it again");
  const getToken = () => accessToken(account._id);
  const id = await sendFile(file, buildMetadata(post), getToken, onProgress);
  // Best effort: channels without a verified phone number can't set a thumbnail.
  if (post.coverImageUrl)
    await getToken()
      .then((token) => setThumbnail(id, post.coverImageUrl, token))
      .catch((err) => log.warn("Thumbnail not set", { videoId: id, message: err.message }));
  return id;
}

async function engagement(videoId, account) {
  const d = await apiGet(
    `videos?part=statistics&id=${encodeURIComponent(videoId)}`,
    await accessToken(account._id),
  );
  const s = d.items?.[0]?.statistics;
  if (!s) throw new Error("Video not found");
  return { views: Number(s.viewCount) || 0, likes: Number(s.likeCount) || 0, comments: Number(s.commentCount) || 0 };
}

/** null when the channel hides its subscriber count. */
async function subscribers(account) {
  const d = await apiGet("channels?part=statistics&mine=true", await accessToken(account._id));
  const s = d.items?.find((c) => c.id === account.accountId)?.statistics;
  return !s || s.hiddenSubscriberCount ? null : Number(s.subscriberCount);
}

module.exports = {
  configured, authUrl, connect, publish, engagement, subscribers,
  buildMetadata, localFile, sendFile, // used by scripts/check-youtube.js
};
