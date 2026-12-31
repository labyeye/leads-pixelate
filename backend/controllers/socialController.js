const asyncHandler = require("express-async-handler");
const SocialPost = require("../models/SocialPost");
const SocialAccount = require("../models/SocialAccount");
const { getFollowerSeries } = require("../services/followerService");
const { getMonthlyGrowth } = require("../services/socialGrowthService");
const Tenant = require("../models/Tenant");
const { postEvent } = require("../services/postNotifyService");
const youtube = require("../services/youtubeService");
const { signState, readState } = require("../utils/oauthState");
const log = require("../utils/logger").scope("Social");

function getSocialConfig() {
  return {
    fbAppId: process.env.FACEBOOK_APP_ID,
    fbAppSecret: process.env.FACEBOOK_APP_SECRET,
    callbackUrl:
      process.env.FACEBOOK_OAUTH_CALLBACK_URL ||
      "https://leads.pixelatenest.com/api/social/auth/facebook/callback",
    frontendUrl: process.env.CLIENT_URL || "http://localhost:3000",
  };
}

// Reuses the same LinkedIn app (LINKEDIN_ADS_CLIENT_ID/SECRET) as the Ads
// lead-sync integration — the app just needs the Community Management API
// product (organization posting scopes) approved alongside the Ads product.
function getLinkedInSocialConfig() {
  return {
    clientId: process.env.LINKEDIN_ADS_CLIENT_ID,
    clientSecret: process.env.LINKEDIN_ADS_CLIENT_SECRET,
    callbackUrl:
      process.env.LINKEDIN_SOCIAL_OAUTH_CALLBACK_URL ||
      "https://leads.pixelatenest.com/api/social/auth/linkedin/callback",
    frontendUrl: process.env.CLIENT_URL || "http://localhost:3000",
  };
}

const LINKEDIN_REST = "https://api.linkedin.com/rest";
// See LINKEDIN_API_VERSION comment in services/linkedinAdsService.js —
// versions sunset after ~1 year, bump this periodically too.
const LINKEDIN_API_VERSION = "202608";
const LINKEDIN_SOCIAL_SCOPES = [
  "w_organization_social",
  "r_organization_social",
  "rw_organization_admin",
].join(" ");

function linkedinHeaders(accessToken) {
  return {
    Authorization: `Bearer ${accessToken}`,
    "LinkedIn-Version": LINKEDIN_API_VERSION,
    "X-Restli-Protocol-Version": "2.0.0",
    "Content-Type": "application/json",
  };
}

async function fbCall(path, accessToken, body) {
  const res = await fetch(`https://graph.facebook.com/v18.0/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, access_token: accessToken }),
    signal: AbortSignal.timeout(60000),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data?.error?.message || `Request to ${path} failed`);
  }
  return data;
}

async function waitForMediaReady(creationId, accessToken, maxTries = 60) {
  for (let i = 0; i < maxTries; i++) {
    const res = await fetch(
      `https://graph.facebook.com/v18.0/${creationId}?fields=status_code&access_token=${accessToken}`,
      { signal: AbortSignal.timeout(30000) },
    );
    const data = await res.json();
    if (!res.ok || data.error) {
      throw new Error(
        data?.error?.message || "Failed to check media processing status",
      );
    }
    if (data.status_code === "FINISHED") return;
    if (data.status_code === "ERROR" || data.status_code === "EXPIRED") {
      throw new Error("Media processing failed on Facebook's side");
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error("Timed out waiting for media to finish processing");
}

async function postToFacebook(pageId, accessToken, caption, post) {
  if (post.postType === "carousel" && post.mediaUrls?.length) {
    const photoIds = [];
    for (const url of post.mediaUrls) {
      const photo = await fbCall(`${pageId}/photos`, accessToken, {
        url,
        published: false,
      });
      photoIds.push({ media_fbid: photo.id });
    }
    const feedPost = await fbCall(`${pageId}/feed`, accessToken, {
      message: caption,
      attached_media: photoIds,
    });
    return feedPost.id || "";
  }

  if (post.postType === "reel" && post.videoUrl) {
    const video = await fbCall(`${pageId}/videos`, accessToken, {
      file_url: post.videoUrl,
      description: caption,
    });
    return video.id || "";
  }

  const imageUrl = post.imageUrl || post.mediaUrls?.[0];
  if (imageUrl) {
    const photo = await fbCall(`${pageId}/photos`, accessToken, {
      caption,
      url: imageUrl,
    });
    return photo.id || photo.post_id || "";
  }

  const feedPost = await fbCall(`${pageId}/feed`, accessToken, {
    message: caption,
  });
  return feedPost.id || "";
}

async function postToInstagram(igAccountId, accessToken, caption, post) {
  if (post.postType === "carousel") {
    if (!post.mediaUrls || post.mediaUrls.length < 2) {
      throw new Error("Carousel requires at least 2 image URLs");
    }
    const childIds = [];
    for (const url of post.mediaUrls) {
      const child = await fbCall(`${igAccountId}/media`, accessToken, {
        image_url: url,
        is_carousel_item: true,
      });
      childIds.push(child.id);
    }
    const container = await fbCall(`${igAccountId}/media`, accessToken, {
      media_type: "CAROUSEL",
      children: childIds,
      caption,
    });
    await waitForMediaReady(container.id, accessToken);
    const published = await fbCall(
      `${igAccountId}/media_publish`,
      accessToken,
      { creation_id: container.id },
    );
    return published.id || "";
  }

  if (post.postType === "reel") {
    if (!post.videoUrl) throw new Error("Reel requires a video URL");
    const container = await fbCall(`${igAccountId}/media`, accessToken, {
      media_type: "REELS",
      video_url: post.videoUrl,
      cover_url: post.coverImageUrl || undefined,
      caption,
    });
    await waitForMediaReady(container.id, accessToken);
    const published = await fbCall(
      `${igAccountId}/media_publish`,
      accessToken,
      { creation_id: container.id },
    );
    return published.id || "";
  }

  const imageUrl = post.imageUrl || post.mediaUrls?.[0];
  if (!imageUrl) {
    throw new Error("Instagram requires an image URL");
  }
  const container = await fbCall(`${igAccountId}/media`, accessToken, {
    image_url: imageUrl,
    caption,
  });
  await waitForMediaReady(container.id, accessToken);
  const published = await fbCall(`${igAccountId}/media_publish`, accessToken, {
    creation_id: container.id,
  });
  return published.id || "";
}

// A 9:16 Story that goes out with the post (Autopilot makes one per post when the owner asked).
async function postStory(account, imageUrl) {
  if (account.platform === "instagram") {
    const ig = account.instagramBusinessAccountId || account.accountId;
    const container = await fbCall(`${ig}/media`, account.accessToken, {
      media_type: "STORIES",
      image_url: imageUrl,
    });
    await waitForMediaReady(container.id, account.accessToken);
    return fbCall(`${ig}/media_publish`, account.accessToken, {
      creation_id: container.id,
    });
  }
  // Facebook Page stories: upload the photo unpublished, then publish it as a story.
  const photo = await fbCall(
    `${account.accountId}/photos`,
    account.accessToken,
    { url: imageUrl, published: false },
  );
  return fbCall(`${account.accountId}/photo_stories`, account.accessToken, {
    photo_id: photo.id,
  });
}

async function uploadLinkedInImage(orgUrn, imageUrl, accessToken) {
  const initRes = await fetch(
    `${LINKEDIN_REST}/images?action=initializeUpload`,
    {
      method: "POST",
      headers: linkedinHeaders(accessToken),
      body: JSON.stringify({ initializeUploadRequest: { owner: orgUrn } }),
    },
  );
  const initData = await initRes.json();
  if (!initRes.ok) {
    throw new Error(
      initData?.message || "LinkedIn image upload could not be initialized",
    );
  }

  const imgRes = await fetch(imageUrl);
  if (!imgRes.ok)
    throw new Error("Could not download image for LinkedIn upload");
  const imgBuffer = Buffer.from(await imgRes.arrayBuffer());

  const putRes = await fetch(initData.value.uploadUrl, {
    method: "PUT",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: imgBuffer,
  });
  if (!putRes.ok) throw new Error("LinkedIn image upload failed");

  return initData.value.image; // urn:li:image:...
}

async function postToLinkedIn(orgId, accessToken, caption, post) {
  if (post.postType === "carousel" || post.postType === "reel") {
    throw new Error(
      "LinkedIn video/carousel posts aren't supported yet — use an image or text-only post",
    );
  }

  const orgUrn = `urn:li:organization:${orgId}`;
  const imageUrl = post.imageUrl || post.mediaUrls?.[0];

  const body = {
    author: orgUrn,
    commentary: caption,
    visibility: "PUBLIC",
    distribution: {
      feedDistribution: "MAIN_FEED",
      targetEntities: [],
      thirdPartyDistributionChannels: [],
    },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  };

  if (imageUrl) {
    const imageUrn = await uploadLinkedInImage(orgUrn, imageUrl, accessToken);
    body.content = { media: { id: imageUrn } };
  }

  const res = await fetch(`${LINKEDIN_REST}/posts`, {
    method: "POST",
    headers: linkedinHeaders(accessToken),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.message || "LinkedIn post failed");
  }
  return (
    res.headers.get("x-restli-id") || res.headers.get("x-linkedin-id") || ""
  );
}

async function executePublish(post) {
  // Platforms that already succeeded on a previous attempt (e.g. retrying a
  // PARTIALLY_POSTED post) must not be posted to again.
  const alreadyPostedPlatforms = new Set();
  if (post.facebookPostId) alreadyPostedPlatforms.add("facebook");
  if (post.instagramPostId) alreadyPostedPlatforms.add("instagram");
  if (post.linkedinPostId) alreadyPostedPlatforms.add("linkedin");
  if (post.youtubePostId) alreadyPostedPlatforms.add("youtube");

  post.status = "POSTING";
  await post.save();
  postEvent(post, "posting");

  const errors = [];
  const results = [];

  const fullCaption =
    post.hashtags && post.hashtags.length
      ? `${post.caption}\n\n${post.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ")}`
      : post.caption;

  let accounts = [];
  if (post.accountIds?.length) {
    accounts = await SocialAccount.find({
      _id: { $in: post.accountIds },
      isActive: true,
    });
  } else {
    // Backward compatibility for posts created before account selection existed.
    accounts = await SocialAccount.find({
      platform: { $in: post.platforms },
      tenantId: post.tenantId || null,
      isActive: true,
    });
  }

  accounts = accounts.filter(
    (account) => !alreadyPostedPlatforms.has(account.platform),
  );

  for (const account of accounts) {
    try {
      let postId;
      if (account.platform === "facebook") {
        postId = await postToFacebook(
          account.accountId,
          account.accessToken,
          fullCaption,
          post,
        );
      } else if (account.platform === "instagram") {
        postId = await postToInstagram(
          account.instagramBusinessAccountId || account.accountId,
          account.accessToken,
          fullCaption,
          post,
        );
      } else if (account.platform === "youtube") {
        // Big videos take a while: touching updatedAt keeps the stuck-post sweep away.
        postId = await youtube.publish(account, post, () =>
          SocialPost.updateOne({ _id: post._id }, { $set: { status: "POSTING" } }),
        );
      } else {
        postId = await postToLinkedIn(
          account.accountId,
          account.accessToken,
          fullCaption,
          post,
        );
      }
      results.push({
        accountId: account._id,
        platform: account.platform,
        postId,
      });
      post[`${account.platform}PostId`] = postId || post[`${account.platform}PostId`];
      await post.save().catch(() => {});
      // Best effort: a failed story never fails the post itself.
      if (post.storyImageUrl && ["facebook", "instagram"].includes(account.platform)) {
        await postStory(account, post.storyImageUrl).catch((err) =>
          log.warn("Story publish failed", {
            postId: String(post._id),
            platform: account.platform,
            message: err.message,
          }),
        );
      }
    } catch (err) {
      errors.push(`${account.accountName}: ${err.message}`);
    }
  }

  post.facebookPostId =
    results.find((r) => r.platform === "facebook")?.postId ||
    post.facebookPostId ||
    "";
  post.instagramPostId =
    results.find((r) => r.platform === "instagram")?.postId ||
    post.instagramPostId ||
    "";
  post.linkedinPostId =
    results.find((r) => r.platform === "linkedin")?.postId ||
    post.linkedinPostId ||
    "";
  post.youtubePostId =
    results.find((r) => r.platform === "youtube")?.postId ||
    post.youtubePostId ||
    "";
  const anySuccess = results.length > 0 || alreadyPostedPlatforms.size > 0;
  post.postedAt = anySuccess ? new Date() : null;
  post.failureReason = errors.join("; ");
  post.status = !anySuccess
    ? "FAILED"
    : errors.length > 0
      ? "PARTIALLY_POSTED"
      : "POSTED";

  await post.save();
  postEvent(post, { POSTED: "posted", PARTIALLY_POSTED: "partial", FAILED: "failed" }[post.status]);
  return post;
}

exports.getPosts = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.user.tenantId) filter.tenantId = req.user.tenantId;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.platform) filter.platforms = req.query.platform;
  if (["manual", "autopilot", "imported"].includes(req.query.source))
    filter.source = req.query.source;
  if (/^[0-9a-f]{24}$/i.test(req.query.campaignId || ""))
    filter.campaignId = req.query.campaignId; // one Autopilot campaign

  const posts = await SocialPost.find(filter)
    .sort({ scheduledAt: 1, createdAt: -1 })
    .populate("createdBy", "name")
    .populate("scheduledBy", "name")
    .populate("approvedBy", "name")
    .populate("rejectedBy", "name");

  res.json({ success: true, count: posts.length, data: posts });
});

exports.getPost = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const post = await SocialPost.findOne({ _id: req.params.id, ...tenantFilter })
    .populate("createdBy", "name")
    .populate("scheduledBy", "name")
    .populate("approvedBy", "name");

  if (!post) {
    res.status(404);
    throw new Error("Post not found");
  }
  res.json({ success: true, data: post });
});

function validatePostMedia({ postType, imageUrl, mediaUrls, videoUrl, platforms }) {
  if (platforms?.includes("youtube") && postType !== "reel") {
    throw new Error("YouTube only accepts videos. Choose the video type or remove the YouTube channel");
  }
  if (postType === "carousel" && (!mediaUrls || mediaUrls.length < 2)) {
    throw new Error("Carousel posts need at least 2 media URLs");
  }
  if (postType === "reel" && !videoUrl) {
    throw new Error("Reel posts need a video URL");
  }
  if (postType === "image" && !imageUrl && !mediaUrls?.length) {
    throw new Error("Image posts need an image URL");
  }
}

exports.createPost = asyncHandler(async (req, res) => {
  const {
    caption,
    imageUrl,
    hashtags,
    platforms,
    accountIds,
    postType,
    mediaUrls,
    videoUrl,
    coverImageUrl,
    scheduledAt,
    scheduledBy,
    youtubeTitle,
    youtubePrivacy,
    youtubeMadeForKids,
  } = req.body;

  if (!caption || !platforms?.length || !scheduledAt) {
    res.status(400);
    throw new Error("caption, platforms, and scheduledAt are required");
  }
  if (!accountIds?.length) {
    res.status(400);
    throw new Error("Select at least one account to post to");
  }

  validatePostMedia({
    postType: postType || "image",
    imageUrl,
    mediaUrls,
    videoUrl,
    platforms,
  });

  const post = await SocialPost.create({
    caption,
    imageUrl: imageUrl || "",
    hashtags: hashtags || [],
    platforms,
    accountIds,
    postType: postType || "image",
    mediaUrls: mediaUrls || [],
    videoUrl: videoUrl || "",
    coverImageUrl: coverImageUrl || "",
    youtubeTitle: youtubeTitle || "",
    youtubePrivacy: youtubePrivacy || "public",
    youtubeMadeForKids: !!youtubeMadeForKids,
    scheduledAt: new Date(scheduledAt),
    scheduledBy: scheduledBy || req.user._id,
    status: "DRAFT",
    createdBy: req.user._id,
    tenantId: req.user.tenantId || null,
  });

  postEvent(post, "draft", req.user._id);
  await post.populate("createdBy scheduledBy", "name");
  res.status(201).json({ success: true, data: post });
});

const POST_MANAGERS = ["super_admin", "admin", "marketing_manager"];

exports.updatePost = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const post = await SocialPost.findOne({
    _id: req.params.id,
    ...tenantFilter,
  });
  if (!post) {
    res.status(404);
    throw new Error("Post not found");
  }

  // Managers can also change a post that is waiting or already scheduled; it keeps its status.
  const editable = ["DRAFT", "REJECTED", "FAILED", "PARTIALLY_POSTED"];
  if (POST_MANAGERS.includes(req.user.role))
    editable.push("PENDING_APPROVAL", "SCHEDULED");
  if (!editable.includes(post.status)) {
    res.status(400);
    throw new Error(
      ["PENDING_APPROVAL", "SCHEDULED"].includes(post.status)
        ? "Only an admin or marketing manager can edit this post now"
        : "A post that is being published or already posted can't be edited",
    );
  }

  const allowed = [
    "caption",
    "imageUrl",
    "hashtags",
    "platforms",
    "accountIds",
    "postType",
    "mediaUrls",
    "videoUrl",
    "coverImageUrl",
    "scheduledAt",
    "scheduledBy",
    "youtubeTitle",
    "youtubePrivacy",
    "youtubeMadeForKids",
  ];
  for (const key of allowed) {
    if (req.body[key] !== undefined) post[key] = req.body[key];
  }

  validatePostMedia({
    postType: post.postType,
    imageUrl: post.imageUrl,
    mediaUrls: post.mediaUrls,
    videoUrl: post.videoUrl,
    platforms: post.platforms,
  });

  if (post.status === "SCHEDULED" && !(post.scheduledAt > new Date())) {
    res.status(400);
    throw new Error("Pick a date and time in the future");
  }

  const moved = post.status === "SCHEDULED" && post.isModified("scheduledAt");
  // Save only if the scheduler has not picked the post up since it was read.
  post.$where = { status: post.status };
  if (["REJECTED", "FAILED", "PARTIALLY_POSTED"].includes(post.status))
    post.status = "DRAFT";

  try {
    await post.save();
  } catch (err) {
    if (err.name !== "DocumentNotFoundError") throw err;
    res.status(409);
    throw new Error("This post just changed or started publishing. Refresh and try again");
  }
  post.$where = undefined;
  if (moved) postEvent(post, "rescheduled", req.user._id);

  // Keep the content plan this post came from on the same date.
  const at = post.scheduledAt;
  await require("../models/SocialPlan").updateOne(
    { postId: post._id },
    {
      plannedDate: at,
      plannedTime: `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`,
    },
  );
  await post.populate("createdBy scheduledBy", "name");
  res.json({ success: true, data: post });
});

exports.deletePost = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const post = await SocialPost.findOne({
    _id: req.params.id,
    ...tenantFilter,
  });
  if (!post) {
    res.status(404);
    throw new Error("Post not found");
  }

  if (["POSTING", "POSTED"].includes(post.status)) {
    res.status(400);
    throw new Error(
      "Cannot delete a post that is being published or already posted",
    );
  }

  await post.deleteOne();
  res.json({ success: true, message: "Post deleted" });
});

exports.submitPost = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const post = await SocialPost.findOne({
    _id: req.params.id,
    ...tenantFilter,
  });
  if (!post) {
    res.status(404);
    throw new Error("Post not found");
  }

  if (!["DRAFT", "REJECTED"].includes(post.status)) {
    res.status(400);
    throw new Error(
      "Only DRAFT or REJECTED posts can be submitted for approval",
    );
  }

  post.status = "PENDING_APPROVAL";
  await post.save();
  postEvent(post, "submitted", req.user._id);
  await post.populate("createdBy", "name");
  res.json({ success: true, data: post });
});

exports.approvePost = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const post = await SocialPost.findOne({
    _id: req.params.id,
    ...tenantFilter,
  });
  if (!post) {
    res.status(404);
    throw new Error("Post not found");
  }

  if (post.status !== "PENDING_APPROVAL") {
    res.status(400);
    throw new Error("Only posts pending approval can be approved");
  }

  // Remember the owner has approved a post of this Autopilot campaign: after the free trial, its runs
  // are then hands-off (services/autopilotService.js decides). Approved captions also become style examples.
  if (post.source === "autopilot" && post.campaignId) {
    await require("../models/AutopilotCampaign").updateOne(
      { _id: post.campaignId, firstApprovedAt: null },
      { $set: { firstApprovedAt: new Date() } },
    );
  }

  post.status = "APPROVED";
  post.approvedBy = req.user._id;
  post.approvedAt = new Date();
  post.approvalNote = req.body.note || "";

  if (new Date(post.scheduledAt) > new Date()) {
    post.status = "SCHEDULED";
    await post.save();
    postEvent(post, "scheduled", req.user._id);
    await post.populate("createdBy approvedBy", "name");
    return res.json({ success: true, data: post });
  }

  await post.save();
  postEvent(post, "approved", req.user._id);

  executePublish(post).catch((err) =>
    log.error("Post publish failed", {
      postId: post._id,
      message: err.message,
    }),
  );

  res.json({ success: true, data: post });
});

exports.rejectPost = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const post = await SocialPost.findOne({
    _id: req.params.id,
    ...tenantFilter,
  });
  if (!post) {
    res.status(404);
    throw new Error("Post not found");
  }

  if (post.status !== "PENDING_APPROVAL") {
    res.status(400);
    throw new Error("Only posts pending approval can be rejected");
  }

  post.status = "REJECTED";
  post.rejectedBy = req.user._id;
  post.rejectedAt = new Date();
  post.rejectionReason = req.body.reason || "No reason provided";
  await post.save();
  postEvent(post, "rejected", req.user._id);
  await post.populate("createdBy rejectedBy", "name");
  res.json({ success: true, data: post });
});

exports.publishPost = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const post = await SocialPost.findOne({
    _id: req.params.id,
    ...tenantFilter,
  });
  if (!post) {
    res.status(404);
    throw new Error("Post not found");
  }

  if (
    !["APPROVED", "SCHEDULED", "FAILED", "PARTIALLY_POSTED"].includes(
      post.status,
    )
  ) {
    res.status(400);
    throw new Error(
      "Post must be APPROVED, SCHEDULED, FAILED, or PARTIALLY_POSTED to publish",
    );
  }

  res.json({ success: true, message: "Publishing started", data: post });
  await executePublish(post).catch((err) => failStuckPost(post, err.message));
});

// A post must never stay in POSTING: settle it from whatever got published.
async function failStuckPost(post, reason) {
  const anyId =
    post.facebookPostId || post.instagramPostId || post.linkedinPostId || post.youtubePostId;
  const settled = await SocialPost.findOneAndUpdate(
    { _id: post._id },
    {
      $set: {
        status: anyId ? "POSTED" : "FAILED",
        postedAt: anyId ? post.postedAt || new Date() : null,
        failureReason: anyId ? "" : `Publishing was interrupted: ${reason}`,
      },
    },
    { new: true },
  );
  if (settled) postEvent(settled, anyId ? "posted" : "failed");
  log.error("Post left in POSTING was settled", {
    postId: String(post._id),
    reason,
  });
}

exports.runScheduledPosts = async () => {
  try {
    const now = new Date();
    const duePosts = await SocialPost.find({
      status: "SCHEDULED",
      scheduledAt: { $lte: now },
    });

    for (const due of duePosts) {
      // Claim it fresh: it may have been edited, moved or deleted while earlier posts were publishing.
      const post = await SocialPost.findOneAndUpdate(
        { _id: due._id, status: "SCHEDULED", scheduledAt: { $lte: new Date() } },
        { status: "POSTING" },
        { new: true },
      );
      if (!post) continue;
      await executePublish(post).catch((err) => {
        log.error("Scheduled post publish failed", {
          postId: post._id,
          message: err.message,
        });
        return failStuckPost(post, err.message);
      });
    }

    // Posts stuck in POSTING (server restarted, request hung) for over 10 minutes.
    const stuck = await SocialPost.find({
      status: "POSTING",
      updatedAt: { $lte: new Date(Date.now() - 10 * 60 * 1000) },
    });
    for (const post of stuck) {
      await failStuckPost(post, "the server stopped before it finished");
    }

    if (duePosts.length) {
      log.info("Scheduled posts published", { count: duePosts.length });
    }
  } catch (err) {
    log.error("Scheduled posts cron failed", { message: err.message });
  }
};

exports.getAccounts = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const accounts = await SocialAccount.find({
    ...tenantFilter,
    isActive: req.query.disconnected === "1" ? false : { $ne: false },
  })
    .sort({ createdAt: -1 })
    .populate("connectedBy", "name")
    .select("-accessToken -userAccessToken");

  res.json({ success: true, count: accounts.length, data: accounts });
});

exports.connectAccount = asyncHandler(async (req, res) => {
  const {
    platform,
    accountId,
    accountName,
    accessToken,
    profilePicture,
    instagramBusinessAccountId,
  } = req.body;

  if (!platform || !accountId || !accountName || !accessToken) {
    res.status(400);
    throw new Error(
      "platform, accountId, accountName, and accessToken are required",
    );
  }

  const account = await SocialAccount.findOneAndUpdate(
    { platform, accountId, tenantId: req.user.tenantId || null },
    {
      accountName,
      accessToken,
      profilePicture: profilePicture || "",
      instagramBusinessAccountId: instagramBusinessAccountId || "",
      isActive: true,
      connectedBy: req.user._id,
      tenantId: req.user.tenantId || null,
    },
    { upsert: true, new: true, runValidators: true },
  );

  res.status(201).json({
    success: true,
    data: { ...account.toObject(), accessToken: undefined },
  });
});

exports.disconnectAccount = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const account = await SocialAccount.findOne({
    _id: req.params.id,
    ...tenantFilter,
  });
  if (!account) {
    res.status(404);
    throw new Error("Account not found");
  }

  // Sync would re-create a deleted Facebook/Instagram row, so it stays as inactive until someone reconnects it.
  // YouTube and LinkedIn only come back through their own login.
  if (["facebook", "instagram"].includes(account.platform))
    await SocialAccount.updateOne({ _id: account._id }, { $set: { isActive: false } });
  else await account.deleteOne();
  res.json({ success: true, message: "Account disconnected" });
});

exports.reconnectAccount = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const account = await SocialAccount.findOneAndUpdate(
    { _id: req.params.id, ...tenantFilter },
    { $set: { isActive: true } },
  );
  if (!account) {
    res.status(404);
    throw new Error("Account not found");
  }
  res.json({ success: true, message: "Account reconnected" });
});

exports.getLinkedInAuthUrl = asyncHandler(async (req, res) => {
  const config = getLinkedInSocialConfig();

  if (!config.clientId) {
    res.status(400);
    throw new Error("LinkedIn app is not configured");
  }

  const params = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.callbackUrl,
    scope: LINKEDIN_SOCIAL_SCOPES,
    state: req.user._id.toString(),
  });

  res.json({
    success: true,
    data: {
      authUrl: `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`,
    },
  });
});

async function saveLinkedInOrgsAsSocialAccounts(accessToken, userId, tenantId) {
  const aclRes = await fetch(
    `${LINKEDIN_REST}/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED`,
    { headers: linkedinHeaders(accessToken) },
  );
  const aclData = await aclRes.json();
  if (!aclRes.ok) {
    throw new Error(
      aclData?.message || "Failed to list LinkedIn organizations",
    );
  }

  const orgUrns = (aclData.elements || []).map((e) => e.organization);
  let savedCount = 0;

  for (const orgUrn of orgUrns) {
    const orgId = orgUrn.split(":").pop();
    let name = `Organization ${orgId}`;
    let picture = "";
    try {
      const orgRes = await fetch(
        `${LINKEDIN_REST}/organizations/${orgId}?projection=(id,localizedName,logoV2(original~:playableStreams))`,
        { headers: linkedinHeaders(accessToken) },
      );
      const orgData = await orgRes.json();
      if (orgRes.ok) {
        name = orgData.localizedName || name;
        picture =
          orgData.logoV2?.["original~"]?.elements?.[0]?.identifiers?.[0]
            ?.identifier || "";
      }
    } catch (_) {}

    await SocialAccount.findOneAndUpdate(
      { platform: "linkedin", accountId: orgId, tenantId: tenantId || null },
      {
        accountName: name,
        accessToken,
        profilePicture: picture,
        isActive: true,
        connectedBy: userId,
        tenantId: tenantId || null,
      },
      { upsert: true, new: true },
    );
    savedCount++;
  }

  return savedCount;
}

exports.linkedinCallback = asyncHandler(async (req, res) => {
  const config = getLinkedInSocialConfig();
  const { code, state: userId, error } = req.query;
  const frontendUrl = `${config.frontendUrl}/social-planner`;

  if (error) {
    return res.redirect(
      `${frontendUrl}?tab=accounts&error=${encodeURIComponent(error)}`,
    );
  }

  const tokenRes = await fetch(
    "https://www.linkedin.com/oauth/v2/accessToken",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: config.callbackUrl,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }).toString(),
    },
  );
  const tokenData = await tokenRes.json();

  if (!tokenRes.ok || tokenData.error) {
    return res.redirect(
      `${frontendUrl}?tab=accounts&error=${encodeURIComponent(
        tokenData?.error_description ||
          tokenData?.error ||
          "Token exchange failed",
      )}`,
    );
  }

  const accessToken = tokenData.access_token;
  const user = await require("../models/User")
    .findById(userId)
    .select("tenantId");
  const tenantId = user?.tenantId || null;

  let savedCount = 0;
  try {
    savedCount = await saveLinkedInOrgsAsSocialAccounts(
      accessToken,
      userId,
      tenantId,
    );
  } catch (err) {
    return res.redirect(
      `${frontendUrl}?tab=accounts&error=${encodeURIComponent(err.message)}`,
    );
  }

  res.redirect(`${frontendUrl}?tab=accounts&connected=${savedCount}`);
});

exports.getYouTubeAuthUrl = asyncHandler(async (req, res) => {
  if (!youtube.configured()) {
    res.status(400);
    throw new Error("YouTube is not set up on the server yet");
  }
  res.json({
    success: true,
    data: { authUrl: youtube.authUrl(signState(`youtube:${req.user._id}`)) },
  });
});

exports.youtubeCallback = asyncHandler(async (req, res) => {
  const base = (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0];
  const back = (query) => res.redirect(`${base}/social-planner?tab=accounts&${query}`);
  try {
    if (req.query.error)
      throw new Error(req.query.error === "access_denied" ? "YouTube access was not allowed" : String(req.query.error));
    const [kind, userId] = readState(req.query.state).split(":");
    if (kind !== "youtube") throw new Error("Invalid state");
    const user = await require("../models/User").findById(userId).select("tenantId");
    if (!user) throw new Error("User not found");
    const saved = await youtube.connect(String(req.query.code || ""), user);
    back(`connected=${saved}`);
  } catch (err) {
    log.warn("YouTube connect failed", { message: err.message });
    back(`error=${encodeURIComponent(err.message)}`);
  }
});

exports.getFacebookAuthUrl = asyncHandler(async (req, res) => {
  const config = getSocialConfig();

  if (!config.fbAppId) {
    res.status(400);
    throw new Error("FACEBOOK_APP_ID is not configured");
  }

  const scopes = [
    "email",
    "public_profile",
    "pages_show_list",
    "pages_read_engagement",
    "pages_manage_posts",
    "pages_manage_metadata",
    "business_management",
    "instagram_basic",
    "instagram_content_publish",
  ].join(",");

  const authUrl =
    `https://www.facebook.com/v18.0/dialog/oauth` +
    `?client_id=${config.fbAppId}` +
    `&redirect_uri=${encodeURIComponent(config.callbackUrl)}` +
    `&scope=${encodeURIComponent(scopes)}` +
    `&response_type=code` +
    `&state=${req.user._id}`;

  res.json({ success: true, data: { authUrl } });
});

exports.savePagesAsSocialAccounts = savePagesAsSocialAccounts;
async function savePagesAsSocialAccounts(
  finalUserToken,
  userId,
  tenantId = null,
) {
  try {
    const permRes = await fetch(
      `https://graph.facebook.com/v18.0/me/permissions?access_token=${finalUserToken}`,
    );
    await permRes.json();
  } catch (err) {
    log.error("Social import permissions check failed", {
      message: err.message,
    });
  }

  const pagesRes = await fetch(
    `https://graph.facebook.com/v18.0/me/accounts?access_token=${finalUserToken}&fields=id,name,picture,access_token`,
  );
  const pagesData = await pagesRes.json();
  if (pagesData.error) throw new Error(pagesData.error.message);
  const pages = pagesData.data || [];

  // Build a quick lookup: pageId → page access token
  const pageTokenMap = {};
  for (const page of pages) pageTokenMap[page.id] = page.access_token;

  let savedCount = 0;

  // ---------- Step 1: Save Facebook pages + page-linked IG accounts ----------
  for (const page of pages) {
    let igId = "";
    try {
      // Try both instagram_business_account and instagram_accounts (plural)
      const igRes = await fetch(
        `https://graph.facebook.com/v18.0/${page.id}?fields=instagram_business_account,instagram_accounts&access_token=${page.access_token}`,
      );
      const igData = await igRes.json();
      if (igData.error) {
        log.error("IG lookup failed for page", {
          pageId: page.id,
          pageName: page.name,
          message: igData.error.message,
        });
      } else {
        igId =
          igData?.instagram_business_account?.id ||
          igData?.instagram_accounts?.data?.[0]?.id ||
          "";
      }
    } catch (err) {
      log.error("IG fetch failed for page", {
        pageId: page.id,
        message: err.message,
      });
    }

    // isActive only on insert: a sync must not bring back an account the user disconnected.
    const saved = await SocialAccount.findOneAndUpdate(
      { platform: "facebook", accountId: page.id, tenantId: tenantId || null },
      {
        accountName: page.name,
        accessToken: page.access_token,
        profilePicture: page.picture?.data?.url || "",
        instagramBusinessAccountId: igId,
        userAccessToken: finalUserToken,
        $setOnInsert: { isActive: true },
        connectedBy: userId,
        tenantId: tenantId || null,
      },
      { upsert: true, new: true },
    );
    if (saved.isActive) savedCount++;

    if (igId) {
      const ig = await saveInstagramAccount(
        igId,
        page.access_token,
        page.name,
        userId,
        tenantId,
      );
      if (ig.isActive) savedCount++;
    }
  }

  // ---------- Step 2: Fetch IG accounts from Business Manager assets ----------
  try {
    const bizRes = await fetch(
      `https://graph.facebook.com/v18.0/me/businesses?access_token=${finalUserToken}&fields=id,name`,
    );
    const bizData = await bizRes.json();
    const businesses = bizData.data || [];

    for (const biz of businesses) {
      // Try both instagram_accounts and owned_instagram_accounts
      for (const edge of ["instagram_accounts", "owned_instagram_accounts"]) {
        try {
          const igRes = await fetch(
            `https://graph.facebook.com/v18.0/${biz.id}/${edge}?fields=id,name,username,profile_picture_url,page&access_token=${finalUserToken}`,
          );
          const igData = await igRes.json();
          if (igData.error) {
            continue;
          }
          const igAccounts = igData.data || [];

          for (const ig of igAccounts) {
            // Refresh the token even if already saved — reconnecting must
            // update Instagram accounts too, not just Facebook pages.
            const isNew = !(await SocialAccount.findOne({
              platform: "instagram",
              accountId: ig.id,
              tenantId: tenantId || null,
            }));

            // Use the linked page token if available, else fall back to user token
            const linkedPageToken =
              (ig.page?.id && pageTokenMap[ig.page.id]) || finalUserToken;

            await saveInstagramAccount(
              ig.id,
              linkedPageToken,
              ig.name,
              userId,
              tenantId,
              ig.username,
              ig.profile_picture_url,
            );
            if (isNew) savedCount++;
          }
        } catch (err) {
          log.error("Business IG fetch failed", {
            bizId: biz.id,
            edge,
            message: err.message,
          });
        }
      }
    }
  } catch (err) {
    log.error("Business Manager IG fetch failed", { message: err.message });
  }

  return savedCount;
}

async function saveInstagramAccount(
  igId,
  pageToken,
  fallbackName,
  userId,
  tenantId,
  username,
  profilePicture,
) {
  let igName =
    (username ? `@${username}` : null) || fallbackName + " (Instagram)";
  let igPicture = profilePicture || "";

  if (!username || !profilePicture) {
    try {
      const igInfoRes = await fetch(
        `https://graph.facebook.com/v18.0/${igId}?fields=name,username,profile_picture_url&access_token=${pageToken}`,
      );
      const igInfo = await igInfoRes.json();
      if (!igInfo.error) {
        igName = igInfo.username
          ? `@${igInfo.username}`
          : igInfo.name || igName;
        igPicture = igInfo.profile_picture_url || igPicture;
      }
    } catch (_) {}
  }

  return SocialAccount.findOneAndUpdate(
    { platform: "instagram", accountId: igId, tenantId: tenantId || null },
    {
      accountName: igName,
      accessToken: pageToken,
      profilePicture: igPicture,
      $setOnInsert: { isActive: true },
      connectedBy: userId,
      tenantId: tenantId || null,
    },
    { upsert: true, new: true },
  );
}

exports.facebookCallback = asyncHandler(async (req, res) => {
  const config = getSocialConfig();
  const { code, state: userId, error } = req.query;

  const frontendUrl = `${config.frontendUrl}/social-media-planner`;

  if (error) {
    return res.redirect(
      `${frontendUrl}?tab=accounts&error=${encodeURIComponent(error)}`,
    );
  }

  const tokenRes = await fetch(
    `https://graph.facebook.com/v18.0/oauth/access_token` +
      `?client_id=${config.fbAppId}` +
      `&client_secret=${config.fbAppSecret}` +
      `&redirect_uri=${encodeURIComponent(config.callbackUrl)}` +
      `&code=${code}`,
  );
  const tokenData = await tokenRes.json();

  if (!tokenRes.ok || tokenData.error) {
    return res.redirect(
      `${frontendUrl}?tab=accounts&error=${encodeURIComponent(tokenData?.error?.message || "Token exchange failed")}`,
    );
  }

  const userAccessToken = tokenData.access_token;

  const longLivedRes = await fetch(
    `https://graph.facebook.com/v18.0/oauth/access_token` +
      `?grant_type=fb_exchange_token` +
      `&client_id=${config.fbAppId}` +
      `&client_secret=${config.fbAppSecret}` +
      `&fb_exchange_token=${userAccessToken}`,
  );
  const longLivedData = await longLivedRes.json();
  const finalUserToken = longLivedData.access_token || userAccessToken;

  const user = await require("../models/User")
    .findById(userId)
    .select("tenantId");
  const tenantId = user?.tenantId || null;

  let savedCount = 0;
  try {
    savedCount = await savePagesAsSocialAccounts(
      finalUserToken,
      userId,
      tenantId,
    );
  } catch (err) {
    return res.redirect(
      `${frontendUrl}?tab=accounts&error=${encodeURIComponent(err.message)}`,
    );
  }

  res.redirect(`${frontendUrl}?tab=accounts&connected=${savedCount}`);
});

// Reuses the Facebook user token already captured by the Integrations →
// Facebook (leads) connection, so the user doesn't have to OAuth twice.
exports.importFromIntegration = asyncHandler(async (req, res) => {
  const query = req.user.tenantId
    ? { _id: req.user.tenantId }
    : { ownerUser: req.user._id };
  const tenant = await Tenant.findOne(query);
  const userToken = tenant?.integrations?.facebook?.userAccessToken;

  if (!userToken) {
    res.status(400);
    throw new Error(
      "No Facebook account connected yet. Connect Facebook from Integrations first.",
    );
  }

  let savedCount;
  try {
    savedCount = await savePagesAsSocialAccounts(
      userToken,
      req.user._id,
      req.user.tenantId || null,
    );
  } catch (err) {
    res.status(400);
    throw new Error(err.message || "Failed to import pages from Facebook");
  }

  res.json({ success: true, data: { connected: savedCount } });
});

exports.fetchFacebookPages = asyncHandler(async (req, res) => {
  const { userToken } = req.body;
  if (!userToken) {
    res.status(400);
    throw new Error("userToken is required");
  }

  const pagesRes = await fetch(
    `https://graph.facebook.com/v18.0/me/accounts?access_token=${userToken}&fields=id,name,picture,access_token`,
  );
  const pagesData = await pagesRes.json();

  if (!pagesRes.ok || pagesData.error) {
    res.status(400);
    throw new Error(pagesData?.error?.message || "Failed to fetch pages");
  }

  const pages = (pagesData.data || []).map((p) => ({
    id: p.id,
    name: p.name,
    picture: p.picture?.data?.url || "",
    accessToken: p.access_token,
  }));

  res.json({ success: true, data: pages });
});

exports.getAnalytics = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};

  const [statusBreakdown, platformBreakdown, weeklyTrend, recentPosts] =
    await Promise.all([
      SocialPost.aggregate([
        { $match: tenantFilter },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      SocialPost.aggregate([
        { $match: tenantFilter },
        { $unwind: "$platforms" },
        { $group: { _id: "$platforms", count: { $sum: 1 } } },
      ]),
      SocialPost.aggregate([
        {
          $match: {
            ...tenantFilter,
            status: { $in: ["POSTED", "PARTIALLY_POSTED"] },
            postedAt: {
              $gte: new Date(Date.now() - 84 * 24 * 60 * 60 * 1000),
            },
          },
        },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%U", date: "$postedAt" } },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      SocialPost.find({
        ...tenantFilter,
        status: { $in: ["POSTED", "PARTIALLY_POSTED"] },
      })
        .sort({ postedAt: -1 })
        .limit(20)
        .populate("createdBy", "name")
        .select(
          "caption platforms facebookPostId instagramPostId youtubePostId postedAt postType imageUrl status permalink source engagement",
        ),
    ]);

  res.json({
    success: true,
    data: {
      statusBreakdown: statusBreakdown.reduce((acc, item) => {
        acc[item._id] = item.count;
        return acc;
      }, {}),
      platformBreakdown: platformBreakdown.reduce((acc, item) => {
        acc[item._id] = item.count;
        return acc;
      }, {}),
      weeklyTrend,
      recentPosts,
    },
  });
});

// ── Engagement (views / likes / comments) ───────────────────────────────────
const ENGAGEMENT_TTL_MS = 30 * 60 * 1000;
const ENGAGEMENT_REFRESH_CAP = 30;

async function graphGet(path, accessToken) {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(
    `https://graph.facebook.com/v18.0/${path}${sep}access_token=${encodeURIComponent(accessToken)}`,
  );
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data?.error?.message || `Request to ${path} failed`);
  }
  return data;
}

async function firstInsight(id, metrics, accessToken) {
  for (const metric of metrics) {
    try {
      const d = await graphGet(`${id}/insights?metric=${metric}`, accessToken);
      const v = d?.data?.[0]?.values?.[0]?.value;
      if (typeof v === "number") return v;
    } catch {
      /* metric not available for this media — try the next one */
    }
  }
  return 0;
}

async function fetchFacebookEngagement(postId, token) {
  const d = await graphGet(
    `${postId}?fields=likes.summary(true).limit(0),comments.summary(true).limit(0)`,
    token,
  );
  return {
    likes: d?.likes?.summary?.total_count || 0,
    comments: d?.comments?.summary?.total_count || 0,
    views: await firstInsight(postId, ["post_impressions"], token),
  };
}

async function fetchInstagramEngagement(mediaId, token) {
  const d = await graphGet(`${mediaId}?fields=like_count,comments_count`, token);
  return {
    likes: d?.like_count || 0,
    comments: d?.comments_count || 0,
    views: await firstInsight(mediaId, ["impressions", "plays", "reach"], token),
    ...(await instagramExtras(mediaId, token)),
  };
}

async function instagramExtras(mediaId, token) {
  const [reach, saved, shares] = await Promise.all([
    firstInsight(mediaId, ["reach"], token),
    firstInsight(mediaId, ["saved"], token),
    firstInsight(mediaId, ["shares"], token),
  ]);
  return { reach, saved, shares };
}

exports.getEngagement = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const posts = await SocialPost.find({
    ...tenantFilter,
    status: { $in: ["POSTED", "PARTIALLY_POSTED"] },
  })
    .sort({ postedAt: -1 })
    .limit(100);

  const accounts = await SocialAccount.find({
    ...tenantFilter,
    isActive: true,
    platform: { $in: ["facebook", "instagram", "youtube"] },
  });
  const accountFor = (post, platform) => {
    const ids = (post.accountIds || []).map(String);
    return (
      accounts.find(
        (a) => a.platform === platform && ids.includes(String(a._id)),
      ) || accounts.find((a) => a.platform === platform)
    );
  };

  const stale = posts
    .filter(
      (p) =>
        !p.engagement?.fetchedAt ||
        Date.now() - new Date(p.engagement.fetchedAt).getTime() >
          ENGAGEMENT_TTL_MS,
    )
    .slice(0, ENGAGEMENT_REFRESH_CAP);

  await Promise.allSettled(
    stale.map(async (post) => {
      const total = { views: 0, likes: 0, comments: 0, reach: 0, saved: 0, shares: 0 };
      const add = (r) => {
        for (const k of Object.keys(total)) total[k] += r[k] || 0;
      };
      const jobs = [];
      if (post.facebookPostId) {
        const acc = accountFor(post, "facebook");
        if (acc) jobs.push(fetchFacebookEngagement(post.facebookPostId, acc.accessToken).then(add));
      }
      if (post.instagramPostId) {
        const acc = accountFor(post, "instagram");
        if (acc) jobs.push(fetchInstagramEngagement(post.instagramPostId, acc.accessToken).then(add));
      }
      if (post.youtubePostId) {
        const acc = accountFor(post, "youtube");
        if (acc) jobs.push(youtube.engagement(post.youtubePostId, acc).then(add));
      }
      const results = await Promise.allSettled(jobs);
      // Keep the last good numbers if every call failed (expired token, deleted post…).
      if (jobs.length && results.every((r) => r.status === "rejected")) return;
      post.engagement = { ...total, fetchedAt: new Date() };
      await post.save();
    }),
  );

  const empty = () => ({ count: 0, views: 0, likes: 0, comments: 0 });
  const totals = { published: posts.length, views: 0, likes: 0, comments: 0, reach: 0, saved: 0, shares: 0 };
  const byType = { image: empty(), carousel: empty(), reel: empty() };
  for (const p of posts) {
    const e = p.engagement || {};
    totals.views += e.views || 0;
    totals.likes += e.likes || 0;
    totals.comments += e.comments || 0;
    totals.reach += e.reach || 0;
    totals.saved += e.saved || 0;
    totals.shares += e.shares || 0;
    const bucket = byType[p.postType || "image"] || (byType[p.postType] = empty());
    bucket.count += 1;
    bucket.views += e.views || 0;
    bucket.likes += e.likes || 0;
    bucket.comments += e.comments || 0;
  }
  const topPosts = [...posts]
    .sort(
      (a, b) =>
        (b.engagement?.likes || 0) + (b.engagement?.comments || 0) + (b.engagement?.views || 0) -
        ((a.engagement?.likes || 0) + (a.engagement?.comments || 0) + (a.engagement?.views || 0)),
    )
    .slice(0, 5)
    .map((p) => ({
      _id: p._id,
      caption: p.caption,
      postType: p.postType,
      imageUrl: p.imageUrl,
      permalink: p.permalink,
      source: p.source,
      postedAt: p.postedAt,
      engagement: p.engagement,
    }));

  const score = (e = {}) =>
    (e.likes || 0) + (e.comments || 0) + (e.saved || 0) + (e.shares || 0);

  // Last 30 days against the 30 before, for the "vs last month" chips.
  const DAY = 24 * 60 * 60 * 1000;
  const sumWindow = (from, to) => {
    const t = { posts: 0, engagement: 0, reach: 0, views: 0 };
    for (const p of posts) {
      const at = p.postedAt ? new Date(p.postedAt).getTime() : 0;
      if (at >= from && at < to) {
        t.posts += 1;
        t.engagement += score(p.engagement);
        t.reach += p.engagement?.reach || 0;
        t.views += p.engagement?.views || 0;
      }
    }
    return t;
  };
  const now = Date.now();
  const trends = {
    current: sumWindow(now - 30 * DAY, now + DAY),
    previous: sumWindow(now - 60 * DAY, now - 30 * DAY),
  };

  // Which day/time slot (IST, 3-hour blocks) earns the most per post.
  const cells = Array.from({ length: 7 }, () =>
    Array.from({ length: 8 }, () => ({ total: 0, count: 0 })),
  );
  for (const p of posts) {
    if (!p.postedAt) continue;
    const ist = new Date(new Date(p.postedAt).getTime() + 5.5 * 60 * 60 * 1000);
    const c = cells[ist.getUTCDay()][Math.floor(ist.getUTCHours() / 3)];
    c.total += score(p.engagement);
    c.count += 1;
  }
  const heatmap = cells.map((row) =>
    row.map((c) => ({ count: c.count, avg: c.count ? Math.round(c.total / c.count) : 0 })),
  );

  // Per platform: followers now and a month ago, plus what its posts earned.
  const FollowerSnapshot = require("../models/FollowerSnapshot");
  const platforms = {};
  for (const platform of ["instagram", "facebook", "linkedin", "youtube"]) {
    platforms[platform] = { platform, followers: 0, followersBefore: null, posts: 0, engagement: 0, reach: 0 };
  }
  for (const p of posts) {
    for (const platform of p.platforms || []) {
      const row = platforms[platform];
      if (!row) continue;
      row.posts += 1;
      row.engagement += score(p.engagement);
      row.reach += p.engagement?.reach || 0;
    }
  }
  const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
  const snaps = await FollowerSnapshot.find({
    ...tenantFilter,
    date: { $gte: dayKey(now - 40 * DAY) },
  })
    .sort({ date: 1 })
    .lean();
  const latest = {};
  const monthAgo = {};
  for (const sn of snaps) {
    latest[sn.accountId] = sn;
    if (sn.date <= dayKey(now - 28 * DAY) || !monthAgo[sn.accountId]) monthAgo[sn.accountId] = sn;
  }
  for (const id of Object.keys(latest)) {
    const row = platforms[latest[id].platform];
    if (!row) continue;
    row.followers += latest[id].followers || 0;
    row.followersBefore = (row.followersBefore || 0) + (monthAgo[id]?.followers || 0);
  }

  const rows = posts.map((p) => ({
    _id: p._id,
    caption: p.caption,
    postType: p.postType,
    platforms: p.platforms,
    postedAt: p.postedAt,
    permalink: p.permalink,
    source: p.source,
    engagement: p.engagement,
  }));

  res.json({
    success: true,
    data: { totals, byType, topPosts, trends, heatmap, platforms: Object.values(platforms), rows },
  });
});

// ── Import what is already on Instagram ─────────────────────────────────────
const IG_MEDIA_FIELDS =
  "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count";
const IG_IMPORT_MAX = 100;

// Instagram's CDN links expire within days, so the picture is copied to our own uploads/ folder.
async function keepInstagramPicture(url, mediaId) {
  if (!url) return "";
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(30000),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; NestLeads/1.0)" },
    });
    const type = res.headers.get("content-type") || "";
    if (!res.ok || !type.startsWith("image/")) {
      log.warn("Instagram picture not saved", { mediaId, status: res.status, type });
      return "";
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 15 * 1024 * 1024) return "";
    const fs = require("fs");
    const path = require("path");
    const dir = path.join(__dirname, "../uploads");
    await fs.promises.mkdir(dir, { recursive: true });
    const name = `ig-${String(mediaId).replace(/[^0-9a-z]/gi, "")}.jpg`;
    await fs.promises.writeFile(path.join(dir, name), buf);
    const base =
      process.env.API_BASE_URL ||
      process.env.BACKEND_URL ||
      `http://localhost:${process.env.PORT || 5000}`;
    return `${base}/uploads/${name}`;
  } catch (err) {
    log.warn("Instagram picture not saved", { mediaId, message: err.message });
    return "";
  }
}

function instagramPostType(m) {
  if (m.media_type === "CAROUSEL_ALBUM") return "carousel";
  if (m.media_type === "VIDEO" || m.media_product_type === "REELS") return "reel";
  return "image";
}

// Pulls the account's existing posts into the planner as POSTED, with their numbers.
// Posts we published ourselves are matched by their Instagram id and only get fresh numbers.
exports.importInstagramPosts = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  // Only the accounts the user ticked; with none given, every connected Instagram account.
  const picked = (Array.isArray(req.body?.accountIds) ? req.body.accountIds : []).filter(
    (id) => /^[0-9a-f]{24}$/i.test(String(id)),
  );
  const accounts = await SocialAccount.find({
    ...tenantFilter,
    platform: "instagram",
    isActive: true,
    ...(picked.length && { _id: { $in: picked } }),
  });
  if (!accounts.length) {
    res.status(400);
    throw new Error(
      picked.length ? "None of the selected accounts could be found" : "Connect an Instagram account first",
    );
  }

  let created = 0;
  let updated = 0;
  const problems = [];

  for (const account of accounts) {
    const igId = account.instagramBusinessAccountId || account.accountId;
    try {
      const media = [];
      let after = "";
      while (media.length < IG_IMPORT_MAX) {
        const page = await graphGet(
          `${igId}/media?fields=${IG_MEDIA_FIELDS}&limit=50${after ? `&after=${encodeURIComponent(after)}` : ""}`,
          account.accessToken,
        );
        media.push(...(page.data || []));
        after = page?.paging?.next ? page?.paging?.cursors?.after : "";
        if (!after) break;
      }

      const queue = media.slice(0, IG_IMPORT_MAX);
      const workers = Array.from({ length: 6 }, async () => {
        while (queue.length) {
          const m = queue.shift();
          try {
            const extras = await instagramExtras(m.id, account.accessToken);
            const views = await firstInsight(
              m.id,
              ["impressions", "plays", "reach"],
              account.accessToken,
            );
            const engagement = {
              views,
              likes: m.like_count || 0,
              comments: m.comments_count || 0,
              ...extras,
              fetchedAt: new Date(),
            };
            const existing = await SocialPost.findOne({
              ...tenantFilter,
              instagramPostId: m.id,
            });
            const picture = m.media_type === "VIDEO" ? m.thumbnail_url || "" : m.media_url || "";
            if (existing) {
              existing.engagement = engagement;
              if (!existing.permalink) existing.permalink = m.permalink || "";
              // Imported posts get their picture re-saved; posts we published keep their own.
              if (existing.source === "imported") {
                const kept = await keepInstagramPicture(picture, m.id);
                if (kept) existing.imageUrl = kept;
              }
              await existing.save();
              updated += 1;
              continue;
            }
            const image = await keepInstagramPicture(picture, m.id);
            const type = instagramPostType(m);
            await SocialPost.create({
              ...tenantFilter,
              caption: m.caption?.trim() || "(no caption)",
              imageUrl: image,
              videoUrl: type === "reel" ? m.media_url || "" : "",
              hashtags: [],
              platforms: ["instagram"],
              accountIds: [String(account._id)],
              postType: type,
              scheduledAt: new Date(m.timestamp),
              postedAt: new Date(m.timestamp),
              status: "POSTED",
              instagramPostId: m.id,
              permalink: m.permalink || "",
              source: "imported",
              engagement,
              createdBy: req.user._id,
            });
            created += 1;
          } catch (err) {
            problems.push(`${m.id}: ${err.message}`);
          }
        }
      });
      await Promise.all(workers);
    } catch (err) {
      problems.push(`${account.accountName}: ${err.message}`);
    }
  }

  if (!created && !updated && problems.length) {
    res.status(400);
    throw new Error(problems[0]);
  }
  res.json({
    success: true,
    data: { created, updated, problems: problems.slice(0, 5) },
  });
});

exports.getFollowers = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const days = { 30: 30, 90: 90, 180: 180 }[req.query.days] || 30;
  const data = await getFollowerSeries(tenantFilter, days);
  res.json({ success: true, data });
});

// Month by month: all accounts together, and each connected account on its own.
exports.getGrowth = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const months = req.query.months === "12" ? 12 : 6;
  res.json({ success: true, data: await getMonthlyGrowth(tenantFilter, months) });
});

exports.getStats = asyncHandler(async (req, res) => {
  const tenantFilter = req.user.tenantId ? { tenantId: req.user.tenantId } : {};
  const [total, pending, scheduled, posted, failed, accounts] =
    await Promise.all([
      SocialPost.countDocuments(tenantFilter),
      SocialPost.countDocuments({
        ...tenantFilter,
        status: "PENDING_APPROVAL",
      }),
      SocialPost.countDocuments({ ...tenantFilter, status: "SCHEDULED" }),
      SocialPost.countDocuments({ ...tenantFilter, status: "POSTED" }),
      SocialPost.countDocuments({ ...tenantFilter, status: "FAILED" }),
      SocialAccount.countDocuments({ ...tenantFilter, isActive: true }),
    ]);

  res.json({
    success: true,
    data: {
      total,
      pending,
      scheduled,
      posted,
      failed,
      connectedAccounts: accounts,
    },
  });
});
