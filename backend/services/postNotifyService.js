// Notifications for every step of a social post, for the people who work on posts: whoever made it,
// whoever it is scheduled by, and the admins and marketing managers.
const User = require("../models/User");
const { notify } = require("./notifyService");
const log = require("../utils/logger").scope("Post Notify");

const PLATFORM = { facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn", youtube: "YouTube" };
const idOf = (v) => (v ? String(v._id || v) : "");
const short = (text, n = 90) => {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const when = (d) =>
  new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const where = (post) => (post.platforms || []).map((p) => PLATFORM[p] || p).join(", ");

const EVENTS = {
  draft: (p) => ["New draft post", short(p.caption)],
  submitted: (p) => ["Post waiting for approval", short(p.caption)],
  approved: (p) => ["Post approved", short(p.caption)],
  scheduled: (p) => [`Post approved and scheduled for ${when(p.scheduledAt)}`, short(p.caption)],
  rescheduled: (p) => [`Post moved to ${when(p.scheduledAt)}`, short(p.caption)],
  rejected: (p) => ["Post rejected", `${short(p.rejectionReason, 80)} · ${short(p.caption, 50)}`],
  posting: (p) => [`Posting now${where(p) ? ` on ${where(p)}` : ""}`, short(p.caption)],
  posted: (p) => [`Post is live${where(p) ? ` on ${where(p)}` : ""}`, short(p.caption)],
  partial: (p) => ["A post went out only partly", short(p.failureReason || p.caption, 140)],
  failed: (p) => ["A post could not be published", short(p.failureReason || p.caption, 140)],
};

async function send({ tenantId, people = [], actorId, type, title, body, id, screen = "SocialPlanner" }) {
  try {
    const team = await User.find({
      tenantId: tenantId || null,
      role: { $in: ["super_admin", "admin", "marketing_manager"] },
      status: { $ne: "inactive" },
    }).select("_id");
    notify([...people, ...team.map((u) => u._id)].map(idOf), {
      tenantId: tenantId || null,
      type,
      title: title.slice(0, 140),
      body,
      data: { screen, ...(id && { id: String(id) }) },
      quietFor: actorId, // in their list, but no phone alert for their own click
    });
  } catch (e) {
    log.error("Not sent", { message: e.message });
  }
}

/** event: a key of EVENTS. actorId: who did it, left out when the scheduler did. Never throws. */
function postEvent(post, event, actorId) {
  const [title, body] = EVENTS[event](post);
  return send({
    tenantId: post.tenantId,
    people: [post.createdBy, post.scheduledBy],
    actorId,
    type: `post_${event}`,
    title,
    body,
    id: post._id,
  });
}

/** One message for a whole Autopilot run instead of one per post. */
const autopilotMade = (tenant, campaign, count, scheduled) =>
  send({
    tenantId: tenant._id,
    people: [tenant.ownerUser],
    type: "post_autopilot",
    title: `Autopilot made ${count} post${count > 1 ? "s" : ""}`,
    body: `${short(campaign.name, 50) || "Campaign"}: ${scheduled ? "scheduled and ready to go out" : "waiting for your approval"}`,
  });

const PLAN = { submitted: "Content idea waiting for approval", approved: "Content idea approved", rejected: "Content idea rejected" };
const planEvent = (plan, event, actorId) =>
  send({
    tenantId: plan.tenantId,
    people: [plan.createdBy, plan.assignedTo],
    actorId,
    type: `plan_${event}`,
    screen: "SocialPlan",
    title: PLAN[event],
    body: [short(plan.title), event === "rejected" && short(plan.rejectionReason, 80)].filter(Boolean).join(" · "),
  });

module.exports = { postEvent, planEvent, autopilotMade };
