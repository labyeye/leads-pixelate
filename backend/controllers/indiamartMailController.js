const asyncHandler = require("express-async-handler");
const Tenant = require("../models/Tenant");
const User = require("../models/User");
const ImportedMail = require("../models/ImportedMail");
const { syncTenant } = require("../services/indiamartMailService");

const findTenant = async (req, res) => {
  const tenant = await Tenant.findOne(req.user.tenantId ? { _id: req.user.tenantId } : { ownerUser: req.user._id });
  if (!tenant) {
    res.status(400);
    throw new Error("No company account found for this login");
  }
  return tenant;
};

async function send(req, res, tenant) {
  const mail = tenant.integrations?.indiamart?.mail || {};
  const [me, owner, recent] = await Promise.all([
    User.findById(req.user._id).select("emailIntegration"),
    mail.user ? User.findById(mail.user).select("name emailIntegration") : null,
    ImportedMail.find({ tenantId: tenant._id, status: { $ne: "ignored" } })
      .sort({ receivedAt: -1 })
      .limit(10)
      .populate("lead", "name phone")
      .lean(),
  ]);
  const mine = me?.emailIntegration?.gmail || {};
  res.json({
    success: true,
    data: {
      configured: !!process.env.GOOGLE_GMAIL_CLIENT_ID,
      gmailConnected: !!mine.connected,
      gmailAddress: mine.emailAddress || "",
      enabled: !!mail.enabled,
      mailbox: owner?.emailIntegration?.gmail?.emailAddress || "",
      lastRun: mail.lastRun || null,
      lastError: mail.lastError || "",
      recent,
    },
  });
}

const getMail = asyncHandler(async (req, res) => send(req, res, await findTenant(req, res)));

// body: { enabled, days } — days = how far back to bring in old mails (0 = only new ones)
const setMail = asyncHandler(async (req, res) => {
  let tenant = await findTenant(req, res);
  const path = "integrations.indiamart.mail";
  let change = { [`${path}.enabled`]: false };
  if (req.body.enabled) {
    const me = await User.findById(req.user._id).select("emailIntegration");
    if (!me?.emailIntegration?.gmail?.connected) {
      res.status(400);
      throw new Error("Connect your Gmail first");
    }
    const days = Math.min(Math.max(Number(req.body.days) || 0, 0), 30);
    change = {
      [path]: {
        enabled: true,
        user: req.user._id,
        since: new Date(Date.now() - days * 864e5),
        lastRun: null,
        lastError: "",
      },
    };
  }
  tenant = await Tenant.findByIdAndUpdate(tenant._id, { $set: change }, { new: true });
  if (req.body.enabled) syncTenant(tenant._id).catch(() => {}); // errors are saved and shown in the settings
  await send(req, res, tenant);
});

const runMail = asyncHandler(async (req, res) => {
  const tenant = await findTenant(req, res);
  if (!tenant.integrations?.indiamart?.mail?.enabled) {
    res.status(400);
    throw new Error("Turn on IndiaMART mail import first");
  }
  const result = await syncTenant(tenant._id, { retry: true });
  if (result.error) {
    res.status(400);
    throw new Error(result.error);
  }
  res.json({ success: true, data: result });
});

module.exports = { getMail, setMail, runMail };
