const mongoose = require("mongoose");
const { phoneKey } = require("../utils/leadAccess");

const leadSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Please add the lead name"],
      trim: true,
    },
    company: {
      type: String,
      default: "",
      trim: true,
    },
    source: {
      type: String,
      enum: [
        "IndiaMART",
        "TradeIndia",
        "Justdial",
        "Website",
        "Manual",
        "Facebook",
        "Instagram",
        "Meta",
        "Google Ads",
        "LinkedIn",
        "WhatsApp",
      ],
      required: [true, "Please specify the lead source"],
    },
    adPlatforms: {
      type: [String],
      default: [],
    },
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      default: null,
    },
    facebookLeadgenId: { type: String, default: null },
    facebookFormId: { type: String, default: null },
    // No default: the sparse unique index only skips a missing field, not null.
    instagramDmMessageId: { type: String },
    facebookAdId: { type: String, default: null },
    facebookAdName: { type: String, default: null },
    facebookPageName: { type: String, default: null },
    facebookAdsetName: { type: String, default: null },
    facebookCampaignName: { type: String, default: null },
    facebookFormName: { type: String, default: null },
    googleAdsLeadId: { type: String, default: null },
    googleAdsCampaignId: { type: String, default: null },
    googleAdsCampaignName: { type: String, default: null },
    googleAdsFormId: { type: String, default: null },
    googleAdsCustomerId: { type: String, default: null },
    linkedinLeadId: { type: String, default: null },
    linkedinFormId: { type: String, default: null },
    linkedinFormName: { type: String, default: null },
    linkedinAdAccountId: { type: String, default: null },
    customFields: {
      type: Map,
      of: String,
      default: {},
    },
    phone: {
      type: String,
      default: "",
      trim: true,
    },
    email: {
      type: String,
      required: false,
      lowercase: true,
      default: "",
    },
    location: {
      type: String,
      default: "",
      trim: true,
    },
    state: {
      type: String,
      default: "",
      trim: true,
    },
    remarks: {
      type: String,
      default: "",
      trim: true,
    },
    budget: {
      type: String,
      default: "",
      trim: true,
    },
    requirement: {
      type: String,
      default: "",
    },
    website: {
      type: String,
      default: "",
      trim: true,
    },
    interestedProducts: {
      type: [String],
      default: [],
    },
    // No enum here — tenants can extend the pipeline with custom stages
    // (backend/models/Setting.js customLeadStatuses), so the valid set is
    // dynamic per tenant. Actual validation of allowed values/transitions
    // happens in leadController via backend/utils/leadStatuses.js.
    status: {
      type: String,
      default: "PENDING CONTACT",
    },
    // Machine-sales qualification and loss tracking (feeds Insights / Targets).
    expectedValue: { type: Number, default: 0, min: 0 },
    purchaseTimeline: {
      type: String,
      enum: ["", "immediate", "1-3 months", "3-6 months", "6+ months", "just exploring"],
      default: "",
    },
    decisionMaker: { type: String, default: "", maxlength: 80 },
    paymentMode: {
      type: String,
      enum: ["", "cash", "loan", "subsidy", "tender"],
      default: "",
    },
    lostReason: { type: String, default: "", maxlength: 80 },
    competitor: { type: String, default: "", maxlength: 80 },
    contactTag: {
      type: String,
      enum: ["HOT", "WARM", "COLD"],
      default: null,
    },
    visitScheduledDate: {
      type: Date,
      default: null,
    },
    visitActualDate: {
      type: Date,
      default: null,
    },
    stagePath: {
      type: [String],
      default: ["PENDING CONTACT"],
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Please assign the lead to a user"],
    },
    followUpDate: {
      type: Date,
    },
    notes: [
      {
        text: { type: String },
        clientId: String, // set by the mobile app, so a note sent again after going offline is saved once
        addedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        addedAt: { type: Date, default: Date.now },
      },
    ],
    indiamartQueryId: {
      type: String,
    },
    indiamartQueryType: {
      type: String,
    },
    indiamartQueryTime: {
      type: Date,
    },
    tradeindiaQueryId: {
      type: String,
    },
    justdialLeadId: {
      type: String,
    },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    mergedInto: { type: mongoose.Schema.Types.ObjectId, ref: "Lead" },
    phoneKey: { type: String, default: "" }, // last 10 digits of phone, kept by the hooks below
    lastReplyAt: { type: Date }, // last WhatsApp message from this person
    files: [
      {
        name: { type: String, required: true },
        url: { type: String, required: true },
        addedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        addedAt: { type: Date, default: Date.now },
      },
    ],
    // What services/leadAlertService.js has already told people about this lead.
    alerts: {
      firstContactAt: { type: Date, default: null },
      escalatedAt: { type: Date, default: null },
      missedFor: { type: Date, default: null },
    },
    statusHistory: [
      {
        clientId: String, // same as in notes
        status: String,
        timestamp: { type: Date, default: Date.now },
        changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        byAI: Boolean, // changed by the AI calling agent, which has no user account
        remarks: String,
        budget: String,
        followUpDate: Date,
        visitScheduledDate: Date,
        visitActualDate: Date,
        contactTag: String,
        editedAt: Date, // set when this entry was corrected afterwards
        editedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      },
    ],
  },
  {
    timestamps: true,
  },
);

leadSchema.index({
  name: "text",
  company: "text",
  email: "text",
  phone: "text",
});
leadSchema.index({ tenantId: 1, phoneKey: 1 });
leadSchema.pre(["findOneAndUpdate", "updateOne"], function () {
  const u = this.getUpdate() || {};
  const phone = u.$set?.phone ?? u.phone;
  if (phone !== undefined) this.set("phoneKey", phoneKey(phone));
});
leadSchema.index({ tenantId: 1, createdAt: -1 });
leadSchema.index({ tenantId: 1, status: 1, createdAt: -1 });
leadSchema.index({ tenantId: 1, source: 1 });
leadSchema.index({ tenantId: 1, assignedTo: 1 });
// One lead per outside id, per tenant. Partial, not sparse: with tenantId in the index, sparse still covers leads
// that have no outside id, so a tenant's second hand-typed lead was refused as a duplicate.
// Databases made before this change: node scripts/fix-lead-indexes.js
const EXTERNAL_IDS = [
  "indiamartQueryId",
  "tradeindiaQueryId",
  "justdialLeadId",
  "facebookLeadgenId",
  "googleAdsLeadId",
  "linkedinLeadId",
];
for (const f of EXTERNAL_IDS)
  leadSchema.index({ tenantId: 1, [f]: 1 }, { unique: true, partialFilterExpression: { [f]: { $gt: "" } } });
leadSchema.index({ instagramDmMessageId: 1 }, { sparse: true, unique: true });

// Trashed leads are hidden from find/count/aggregate reads (lists, dashboards, reports). findOne /
// findById are left alone on purpose so integration dedupe still sees trashed leads and doesn't
// re-import them. Trash endpoints opt out with .setOptions({ withDeleted: true }).
leadSchema.pre(["find", "countDocuments"], function () {
  if (!this.getOptions().withDeleted) this.where({ deletedAt: null });
});
leadSchema.pre("aggregate", function () {
  if (!this.options.withDeleted)
    this.pipeline().unshift({ $match: { deletedAt: null } });
});

// Every creation path (manual, imports, Facebook, IndiaMART, web form...) goes through save,
// so the welcome message lives here once instead of in each of them.
leadSchema.pre("save", function () {
  this.$locals.wasNew = this.isNew;
  if (this.isNew || this.isModified("phone")) this.phoneKey = phoneKey(this.phone);
});
leadSchema.post("save", function (lead) {
  if (!lead.$locals.wasNew || !lead.tenantId) return;
  require("../services/funnelService").enroll(lead.tenantId, "lead_created", lead);
  require("../controllers/whatsappController").notify(
    lead.tenantId,
    "lead_welcome",
    lead.phone,
    [lead.name],
  );
});

// A new lead pings the person it lands with, from any source (webhooks, forms, imports, manual); admins hear about
// the ones that arrive on their own. Controllers set doc.$locals.actorId so the person who made the change isn't
// told about their own action. (wasNew comes from the pre-save hook above.)
leadSchema.post("save", function (doc) {
  if (!doc.$locals.wasNew || !doc.assignedTo) return;
  const actor = String(doc.$locals.actorId || "");
  const { notify, notifyAdmins } = require("../services/notifyService");
  const what = `${doc.name}${doc.company ? ` · ${doc.company}` : ""}`;
  const data = { screen: "LeadDetail", id: String(doc._id) };
  if (!actor)
    notifyAdmins(
      doc.tenantId || null,
      { type: "new_lead", title: "New lead", body: `${what}${doc.source ? ` via ${doc.source}` : ""}`, data },
      doc.assignedTo, // the person it lands with is told separately below
    );
  if (String(doc.assignedTo) === actor) return;
  notify([doc.assignedTo], {
    tenantId: doc.tenantId || null,
    type: actor ? "lead_assigned" : "new_lead",
    title: actor ? "Lead assigned to you" : "New lead",
    body: actor ? what : `${what}${doc.source ? ` via ${doc.source}` : ""}`,
    data,
  });
});

const Lead = mongoose.model("Lead", leadSchema);

// Leads saved before phoneKey existed get it once, at start-up (nothing else on them changes).
Lead.fillPhoneKeys = () =>
  Lead.collection.updateMany({ phoneKey: { $exists: false } }, [
    {
      $set: {
        phoneKey: {
          $let: {
            vars: {
              d: {
                $reduce: {
                  input: { $regexFindAll: { input: { $toString: { $ifNull: ["$phone", ""] } }, regex: "[0-9]" } },
                  initialValue: "",
                  in: { $concat: ["$$value", "$$this.match"] },
                },
              },
            },
            in: {
              $let: {
                vars: {
                  k: { $cond: [{ $gt: [{ $strLenCP: "$$d" }, 10] }, { $substrCP: ["$$d", { $subtract: [{ $strLenCP: "$$d" }, 10] }, 10] }, "$$d"] },
                },
                in: {
                  $cond: [
                    { $or: [{ $lt: [{ $strLenCP: "$$k" }, 7] }, { $regexMatch: { input: "$$k", regex: "^(0+|1+|2+|3+|4+|5+|6+|7+|8+|9+)$" } }] },
                    "",
                    "$$k",
                  ],
                },
              },
            },
          },
        },
      },
    },
  ]);

module.exports = Lead;
