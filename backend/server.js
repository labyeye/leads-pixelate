// Funnel schedules and "today" boundaries use local time; the product runs on IST.
process.env.TZ = process.env.TZ || "Asia/Kolkata";
const express = require("express");
const dotenv = require("dotenv");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const mongoSanitize = require("express-mongo-sanitize");
const hpp = require("hpp");
const cookieParser = require("cookie-parser");
const connectDB = require("./config/db");
const { errorHandler, notFound } = require("./middleware/errorHandler");
const { verifyCsrf } = require("./middleware/csrf");
const log = require("./utils/logger").scope("Server");

dotenv.config();

connectDB().then(async () => {
  require("./utils/paymentSaga").startRefundSweep(); // keeps retrying refunds for paid-but-unprovisioned subscriptions
  const cron = require("node-cron");
  const { runScheduledSync } = require("./services/indiamartService");
  const { runScheduledPosts } = require("./controllers/socialController");
  const { runAutopilotCron } = require("./services/autopilotService");
  const User = require("./models/User");

  cron.schedule("* * * * *", runScheduledPosts);
  cron.schedule("* * * * *", require("./services/funnelService").runSchedules);
  cron.schedule("* * * * *", require("./services/funnelService").processDue);
  cron.schedule("*/5 * * * *", require("./services/reminderService").runReminders);
  cron.schedule("*/5 * * * *", require("./services/taskAlertService").runTaskAlerts);
  cron.schedule("0 * * * *", runAutopilotCron);
  cron.schedule("*/5 * * * *", require("./services/meetingService").runMeetingJobs);
  require("./models/Lead").fillPhoneKeys().catch((e) => log.error("Could not fill phone keys", { message: e.message }));
  cron.schedule("*/5 * * * *", () => require("./services/leadAlertService").runLeadAlerts());
  cron.schedule("*/5 * * * *", () =>
    require("./services/indiamartMailService").runAll().catch((e) => log.error("IndiaMART mail cron failed", { message: e.message })),
  );
  // 03:30 UTC = 09:00 IST
  cron.schedule("30 3 * * *", () =>
    require("./services/celebrationService").runCelebrations().catch((e) => log.error("Celebrations failed", { message: e.message })),
  );
  // A restart kills any run in flight; free their locks so "Try again" works right away.
  // ponytail: assumes one backend process; with several instances this would free a live run's lock.
  require("./models/AutopilotCampaign")
    .updateMany(
      { runningSince: { $ne: null } },
      { $set: { runningSince: null, "progress.stage": "failed" } },
    )
    .catch(() => {});

  cron.schedule("*/5 * * * *", async () => {
    try {
      const Tenant = require("./models/Tenant");

      if (process.env.INDIAMART_API_KEY) {
        const adminUser = await User.findOne({
          role: { $in: ["super_admin", "admin"] },
        });
        if (adminUser) {
          await runScheduledSync(null, process.env.INDIAMART_API_KEY);
        }
        return;
      }

      const tenants = await Tenant.find({
        "integrations.indiamart.enabled": true,
        "integrations.indiamart.apiKey": { $nin: ["", null] },
      });

      for (const tenant of tenants) {
        // One company's closed key must not stop the sync for the companies after it.
        try {
          await runScheduledSync(
            tenant._id,
            tenant.integrations.indiamart.apiKey,
            tenant.integrations.indiamart.assigneeIds || [],
          );
        } catch (err) {
          log.error("IndiaMART sync failed", { tenantId: String(tenant._id), message: err.message });
          continue;
        }
        await Tenant.findByIdAndUpdate(tenant._id, {
          "integrations.indiamart.lastSync": new Date(),
        });
      }
    } catch (err) {
      log.error("IndiaMART cron failed", { message: err.message });
    }
  });

  cron.schedule("*/5 * * * *", async () => {
    if (!process.env.GOOGLE_GMAIL_CLIENT_ID) return;
    const { syncGmailForUser } = require("./services/gmailService");

    const connectedUsers = await User.find({
      "emailIntegration.gmail.connected": true,
    }).select(
      "+emailIntegration.gmail.accessToken +emailIntegration.gmail.refreshToken +emailIntegration.gmail.tokenExpiresAt",
    );

    for (const user of connectedUsers) {
      try {
        await syncGmailForUser(user);
      } catch (err) {
        log.error("Gmail cron sync failed", {
          userId: user._id,
          message: err.message,
        });
      }
    }
  });
});

const app = express();

app.set("trust proxy", 1);
app.use(require("compression")());
// API host should never appear in Google (GSC: "Crawled - currently not indexed")
app.use((req, res, next) => { res.set("X-Robots-Tag", "noindex, nofollow"); next(); });

app.use(
  helmet({
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: false,
  }),
);

// Cookies/credentials are only honoured for our own front-end origin(s). Public endpoints (lead-capture forms,
// webhooks) stay callable from any website, but without credentials, so a third-party page can never ride a
// logged-in user's session cookie.
const trustedOrigins = (process.env.CLIENT_URL || "http://localhost:8081")
  .split(",")
  .map((o) => o.trim().replace(/\/$/, ""))
  .filter(Boolean);
app.use(
  cors((req, callback) => {
    const origin = req.header("Origin");
    callback(null, {
      origin: true,
      credentials: !!origin && trustedOrigins.includes(origin),
      methods: ["GET", "POST", "PUT", "DELETE", "PATCH"],
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-API-Key",
        "X-CSRF-Token",
        "X-Requested-With",
      ],
    });
  }),
);

const isProd = process.env.NODE_ENV === "production";
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // The app polls (Live Performance every 10s, notifications, telemetry) and a team can share one IP.
  max: Number(process.env.RATE_LIMIT_MAX) || 1500,
  skip: () => !isProd, // no limit while developing locally
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many requests, please try again later.",
  },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many login attempts, please try again later.",
  },
});

app.use("/api/", generalLimiter);

// Facebook webhook needs the raw body for signature verification, so it must
// bypass express.json() below, which would otherwise consume the stream first.
app.use("/api/facebook/webhook", express.raw({ type: "*/*" }));

app.use((req, res, next) => {
  if (req.path === "/api/facebook/webhook") return next();
  express.json({ limit: "5mb", verify: (r, _res, buf) => { r.rawBody = buf; } })(req, res, next);
});
app.use(express.urlencoded({ extended: true, limit: "5mb" }));
app.use(cookieParser());
// Public media the frontend (different origin) and Meta must load; helmet's default CORP is same-origin.
app.use(
  "/uploads",
  require("express").static(require("path").join(__dirname, "uploads"), {
    setHeaders: (res, filePath) => {
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("X-Content-Type-Options", "nosniff");
      // Active content that may already sit in uploads/ is downloaded, never rendered on the API origin.
      if (/\.(html?|svg|xml|xhtml|js|mjs)$/i.test(filePath))
        res.setHeader("Content-Disposition", "attachment");
    },
  }),
);

app.use(mongoSanitize({ allowDots: true }));
app.use(hpp());
app.use(verifyCsrf);

if (process.env.NODE_ENV === "development") {
  app.use(morgan("dev"));
}

// Usage/health metrics for the CRM dashboard (page views, active users, crashes, API success).
const tele = require("./utils/telemetry")(
  "NESTLEADS_SECRET",
  require("./utils/teamActivity").teamActivity,
);
app.use(tele.middleware);
app.use("/api/telemetry", tele.ingest);
app.use("/api/crm/metrics", tele.metrics);
app.use("/api/crm/adoption", tele.guard, require("./utils/adoption").router);
app.use("/api/crm/insights", tele.guard, require("./utils/usageInsights")(require("./utils/crmReportConfig")));
app.use("/api/crm/accounts", require("./utils/crmAccounts")("NESTLEADS_SECRET", require("./utils/crmAdapter")));

{
  const l = require("./utils/logger").scope("Startup");
  l.info("WhatsApp OTP config", {
    token: !!(process.env.WHATSAPP_PLATFORM_ACCESS_TOKEN || process.env.META_WA_TOKEN),
    phoneNumberId: !!(process.env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID || process.env.META_WA_PHONE_ID),
    template: process.env.WHATSAPP_OTP_TEMPLATE_NAME || "nest_otp",
    lang: process.env.WHATSAPP_OTP_TEMPLATE_LANG || "en",
  });
  l.info("Email OTP config", {
    smtpUser: !!process.env.SMTP_USER,
    smtpPass: !!process.env.SMTP_PASS,
    host: process.env.SMTP_HOST || "smtp.gmail.com",
  });
}

// Lets iOS trust this domain for passkeys (webcredentials) — see PASSKEY_RP_ID.
app.get("/.well-known/apple-app-site-association", (req, res) =>
  res.json({ webcredentials: { apps: ["5UNNVWBHTU.com.nestleads"] } }),
);

// WebAuthn Related Origin Requests: lets the web app (leads.*) use the backend's RP ID.
app.get("/.well-known/webauthn", (req, res) =>
  res.json({ origins: require("./controllers/passkeyController").ORIGINS }),
);

app.use("/api/auth", authLimiter, require("./routes/authRoutes"));
app.use("/api/legal", require("./routes/legalRoutes"));
app.use("/api/users", require("./routes/userRoutes"));
app.use("/api/celebrations", require("./routes/celebrationRoutes"));
app.use("/api/roles", require("./routes/roleRoutes"));
app.use("/api/leads", require("./routes/leadRoutes"));
app.use("/api/notifications", require("./routes/notificationRoutes"));
app.use("/api/trash", require("./routes/trashRoutes"));
app.use("/api/clients", require("./routes/clientRoutes"));
app.use("/api/tasks", require("./routes/taskRoutes"));
app.use("/api/quotations", require("./routes/quotationRoutes"));
app.use("/api/dashboard", require("./routes/dashboardRoutes"));
app.use("/api/settings", require("./routes/settingRoutes"));
app.use("/api/products", require("./routes/productRoutes"));
const inventory = require("./routes/inventoryRoutes");
app.use("/api/price-books", inventory.priceBooks);
app.use("/api/sales-orders", inventory.salesOrders);
app.use("/api/purchase-orders", inventory.purchaseOrders);
app.use("/api/invoices", inventory.invoices);
app.use("/api/services", require("./routes/serviceRoutes"));
app.use("/api/billing", require("./routes/billingRoutes"));
app.use("/api/facebook", require("./routes/facebookRoutes"));
app.use("/api/google-ads", require("./routes/googleAdsRoutes"));
app.use("/api/linkedin-ads", require("./routes/linkedinAdsRoutes"));
app.use("/api/email", require("./routes/emailRoutes"));
app.use("/api/google-calendar", require("./routes/meetingRoutes").google);
app.use("/api/meetings", require("./routes/meetingRoutes").meetings);
app.use("/api/whatsapp", require("./routes/whatsappRoutes"));
app.use("/api/funnels", require("./routes/funnelRoutes"));
app.use("/api/documents", require("./routes/documentRoutes"));
app.use("/api/activity", require("./routes/activityRoutes"));
app.use("/api/social", require("./routes/socialRoutes"));
app.use("/api/social-plans", require("./routes/socialPlanRoutes"));
app.use("/api/autopilot", require("./routes/autopilotRoutes"));
app.use("/api/ai-usage", require("./routes/aiUsageRoutes"));
app.use("/api/campaigns", require("./routes/campaignRoutes"));
app.use(
  "/api/campaign-assignments",
  require("./routes/campaignAssignmentRoutes"),
);
app.use("/api/api-keys", require("./routes/apiKeyRoutes"));
app.use("/api/public", require("./routes/publicRoutes"));
app.use("/api/hrms", require("./routes/hrmsRoutes"));
app.use("/api/support", require("./routes/supportRoutes"));
app.use("/api/upload", require("./routes/uploadRoutes"));
app.use("/api/ai-calling", require("./routes/aiCallingRoutes"));
// Razorpay "payment captured" notices for plan purchases (see utils/paymentReconcile.js)
app.post("/api/webhooks/razorpay-billing", require("./utils/paymentReconcile").webhook);
app.use("/api/webhooks", require("./routes/webhookRoutes"));
app.use("/api/calls", require("./routes/callRoutes"));
// /internal/stats must be registered before the broader /internal mount below —
// Express matches app.use() by path prefix, so /internal/stats would otherwise
// be swallowed by the /internal router first and rejected by its x-api-key
// guard (which checks a different header than the X-Stats-Key this route uses).
app.use("/internal/stats", require("./routes/statsRoutes"));
app.use("/internal", require("./routes/crmRoutes"));
app.use("/api/crm", require("./routes/crmApiRoutes"));
app.use("/api/nesto", require("./routes/nestoRoutes")); // read-only data for the Nesto assistant; off until NESTO_URL is set

app.get("/api/health", (req, res) => {
  res.json({ success: true, status: "ok" });
});

app.get("/", (req, res) => {
  res.json({ success: true, message: "NestLeads API" });
});

app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

// Daily follower snapshots for the Social Planner graph (also taken lazily on request).
{
  const { snapshotAll } = require("./services/followerService");
  const run = () => snapshotAll().catch(() => {});
  setTimeout(run, 30 * 1000);
  setInterval(run, 6 * 60 * 60 * 1000);
}

app.listen(PORT, () => {
  if (process.env.NODE_ENV === "development") {
    console.log(`NestLeads API running on port ${PORT}`);
  }
});

module.exports = app;
