const SocialAccount = require("../models/SocialAccount");
const SocialPost = require("../models/SocialPost");
const FollowerSnapshot = require("../models/FollowerSnapshot");

const IST_MS = 5.5 * 60 * 60 * 1000;
const istMonth = (t) => new Date(new Date(t).getTime() + IST_MS).toISOString().slice(0, 7);

/** The last `count` months as YYYY-MM, oldest first, ending with the current one (IST). */
function lastMonths(count, now = Date.now()) {
  const [y, m] = istMonth(now).split("-").map(Number);
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(y, m - count + i, 1)).toISOString().slice(0, 7),
  );
}

const engagementOf = (e = {}) =>
  (e.likes || 0) + (e.comments || 0) + (e.saved || 0) + (e.shares || 0);

/** Whether this post actually went out on this account. */
function wentTo(post, account) {
  const ids = (post.accountIds || []).map(String);
  // Posts from before account selection existed went to every account of their platforms.
  const targeted = ids.length
    ? ids.includes(String(account._id))
    : (post.platforms || []).includes(account.platform);
  if (!targeted) return false;
  return post.status !== "PARTIALLY_POSTED" || !!post[`${account.platform}PostId`];
}

function postTotals(posts, months) {
  const rows = Object.fromEntries(months.map((m) => [m, { posts: 0, engagement: 0, reach: 0 }]));
  for (const p of posts) {
    const row = p.postedAt && rows[istMonth(p.postedAt)];
    if (!row) continue;
    row.posts += 1;
    row.engagement += engagementOf(p.engagement);
    row.reach += p.engagement?.reach || 0;
  }
  return rows;
}

/**
 * Month-end followers and net gain per month. The first tracked month counts from its first
 * snapshot, so connecting an account never reads as growth. `null` = nothing recorded.
 */
function followerMonths(snaps, months) {
  let last = null;
  let i = 0;
  while (i < snaps.length && snaps[i].date.slice(0, 7) < months[0]) last = snaps[i++].followers;
  return months.map((month) => {
    const start = i;
    while (i < snaps.length && snaps[i].date.slice(0, 7) === month) i++;
    if (i === start) return { followers: last, gained: null };
    const base = last === null ? snaps[start].followers : last;
    last = snaps[i - 1].followers;
    return { followers: last, gained: last - base };
  });
}

/** snaps must be sorted by date. */
function buildGrowth({ accounts, snaps, posts, months }) {
  const byAccount = {};
  for (const s of snaps) (byAccount[String(s.accountId)] ||= []).push(s);

  const rows = accounts.map((a) => {
    const followers = followerMonths(byAccount[String(a._id)] || [], months);
    const totals = postTotals(posts.filter((p) => wentTo(p, a)), months);
    return {
      _id: String(a._id),
      platform: a.platform,
      accountName: a.accountName,
      profilePicture: a.profilePicture || "",
      months: months.map((month, i) => ({ month, ...followers[i], ...totals[month] })),
    };
  });

  // A post sent to two accounts counts once here, so this isn't the sum of the rows above.
  const all = postTotals(posts, months);
  const sum = (i, key) => {
    const known = rows.map((r) => r.months[i][key]).filter((v) => v !== null);
    return known.length ? known.reduce((a, b) => a + b, 0) : null;
  };
  return {
    months,
    total: months.map((month, i) => ({
      month,
      followers: sum(i, "followers"),
      gained: sum(i, "gained"),
      ...all[month],
    })),
    accounts: rows,
  };
}

async function getMonthlyGrowth(tenantFilter, count) {
  const months = lastMonths(count);
  const accounts = await SocialAccount.find({ ...tenantFilter, isActive: true })
    .select("platform accountName profilePicture")
    .sort({ platform: 1, accountName: 1 })
    .lean();
  const from = new Date(new Date(`${months[0]}-01T00:00:00Z`).getTime() - IST_MS);
  const [snaps, posts] = await Promise.all([
    FollowerSnapshot.find({ accountId: { $in: accounts.map((a) => a._id) } })
      .select("accountId date followers")
      .sort({ date: 1 })
      .lean(),
    SocialPost.find({
      ...tenantFilter,
      status: { $in: ["POSTED", "PARTIALLY_POSTED"] },
      postedAt: { $gte: from },
    })
      .select("accountIds platforms status postedAt engagement facebookPostId instagramPostId linkedinPostId youtubePostId")
      .lean(),
  ]);
  return buildGrowth({ accounts, snaps, posts, months });
}

module.exports = { getMonthlyGrowth, buildGrowth, lastMonths };
