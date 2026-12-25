const mongoose = require("mongoose");

const settingSchema = new mongoose.Schema(
  {
    companyName: {
      type: String,
      required: true,
      default: "Agency Flow CRM",
    },
    companyAddress: {
      type: String,
      default: "",
    },
    companyPhone: {
      type: String,
      default: "",
    },
    companyEmail: {
      type: String,
      default: "",
    },
    companyGST: {
      type: String,
      default: "",
    },
    companyPAN: {
      type: String,
      default: "",
    },
    companyState: {
      type: String,
      default: "",
    },
    companyStateCode: {
      type: String,
      default: "",
    },
    companyWebsite: {
      type: String,
      default: "",
    },
    bankAccountName: {
      type: String,
      default: "",
    },
    bankAccountNumber: {
      type: String,
      default: "",
    },
    bankName: {
      type: String,
      default: "",
    },
    bankIFSC: {
      type: String,
      default: "",
    },
    bankBranch: {
      type: String,
      default: "",
    },
    bankAccountType: {
      type: String,
      default: "Current",
    },
    quotationTerms: {
      type: [String],
      default: [
        "Payment: 100% advance along with purchase order.",
        "Delivery: Within 2-3 weeks from the date of receipt of PO.",
        "Validity: This quotation is valid for 15 days.",
        "Taxes: GST as applicable.",
      ],
    },
    quotationTitle: {
      type: String,
      default: "PROFORMA INVOICE",
    },
    quotationFooter: {
      type: String,
      default: "Thank you for your business!",
    },
    logoUrl: {
      type: String,
      default: "",
    },

    // Invoice Designer layout (theme + blocks + placed images) used by the PDFs of invoices, sales
    // orders and purchase orders. Validated by utils/invoiceTemplate.js; null = the classic layout.
    invoiceTemplate: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    // Same, for quotation PDFs (Settings > Quotation Designer).
    quotationTemplate: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    // Owner-set document number formats: { invoice: { format: "INV-{seq:4}", next: 12 }, ... }.
    // Written only by PUT /api/settings/numbering (utils/docNumber.js), never by the generic update.
    numbering: { type: mongoose.Schema.Types.Mixed, default: {} },

    // Which WhatsApp sender to use for automatic notifications (e.g. quotation
    // "Sent"): the shared Nest Leads platform number, or this tenant's own
    // connected WhatsApp Business number.
    quotationWhatsappSource: {
      type: String,
      enum: ["platform", "tenant"],
      default: "tenant",
    },
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      default: null,
    },

    permissions: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    // Who must approve quotations before they are sent (any users the admin picks).
    quotationApproval: {
      enabled: { type: Boolean, default: false },
      minTotal: { type: Number, default: 0, min: 0 },
      approvers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
      // When an approver approves, send the quotation PDF to the client on WhatsApp with this template.
      autoSend: {
        enabled: { type: Boolean, default: false },
        templateId: { type: mongoose.Schema.Types.ObjectId, ref: "WhatsappTemplate", default: null },
        phoneNumberId: { type: String, default: "" },
        variableMapping: [
          {
            position: Number,
            fieldKey: String,
            customValue: { type: String, default: "" },
            _id: false,
          },
        ],
      },
    },

    // Owner's money targets (Targets page / Dashboard card).
    salesTargets: {
      monthlyRevenue: { type: Number, default: 0, min: 0 },
      marginPct: { type: Number, default: 0, min: 0, max: 100 },
      fixedExpenses: [{ label: { type: String, default: "" }, amount: { type: Number, default: 0, min: 0 }, _id: false }],
      sourceCosts: [{ source: { type: String, default: "" }, amount: { type: Number, default: 0, min: 0 }, _id: false }],
    },

    // Live Performance page: each agent should make `calls` calls per `perMinutes` minutes.
    // Below `amberPct` of that pace is red, up to 100% is amber, at/above is green.
    callTargets: {
      calls: { type: Number, default: 20, min: 1, max: 10000 },
      perMinutes: { type: Number, default: 60, min: 5, max: 10080 },
      amberPct: { type: Number, default: 60, min: 1, max: 99 },
      // What counts as work done toward the target: lead status updates (team calls from their own
      // phones and then log the outcome) or only calls placed through the CRM.
      countBy: { type: String, enum: ["updates", "calls"], default: "updates" },
      // Admins usually don't call leads. Off = they are left out of the team table and targets.
      includeAdmins: { type: Boolean, default: false },
      // Further per-agent targets: `count` per `perMinutes` (count 0 = no target).
      conversations: {
        count: { type: Number, default: 0, min: 0, max: 10000 },
        perMinutes: { type: Number, default: 1440, min: 5, max: 10080 },
      },
      quotations: {
        count: { type: Number, default: 0, min: 0, max: 10000 },
        perMinutes: { type: Number, default: 1440, min: 5, max: 10080 },
      },
      visits: {
        count: { type: Number, default: 0, min: 0, max: 10000 },
        perMinutes: { type: Number, default: 1440, min: 5, max: 10080 },
      },
    },

    // Tenant-customized lead status labels/colors. Keyed by the fixed status
    // value stored on Lead.status — see backend/utils/leadStatuses.js.
    leadStatusLabels: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    // Tenant-defined extra pipeline stages, slotted into one of the
    // extendable categories (New Lead / Discussion / Quotation) — see
    // backend/utils/leadStatuses.js for how these merge with the fixed set.
    // Tenant-defined pipeline groups (extra tabs) that hold custom stages.
    customLeadCategories: { type: [String], default: [] },
    // Default stages this tenant removed. Empty for every new client = the full default pipeline.
    hiddenLeadStatuses: { type: [String], default: [] },
    // Ask for a HOT / WARM / COLD tag when a lead moves into Discussion. Off = never ask.
    contactTagsEnabled: { type: Boolean, default: true },
    // Google Meet booking. days: 0 = Sunday. Reminder times are minutes before the meeting.
    meetings: {
      days: { type: [Number], default: [1, 2, 3, 4, 5, 6] },
      start: { type: String, default: "10:00" },
      end: { type: String, default: "18:00" },
      duration: { type: Number, default: 30 },
      gap: { type: Number, default: 0 },
      reminders: { type: [Number], default: [1440, 30] },
      timeZone: { type: String, default: "Asia/Kolkata" },
    },
    // Alerts for new leads nobody called and missed follow-ups (services/leadAlertService.js). Times are IST.
    leadAlerts: {
      enabled: { type: Boolean, default: true },
      firstContactMinutes: { type: Number, default: 30 },
      escalateMinutes: { type: Number, default: 60 },
      autoReassign: { type: Boolean, default: false },
      missedFollowUp: { type: Boolean, default: true },
      start: { type: String, default: "09:00" },
      end: { type: String, default: "19:00" },
    },
    leadAlertsDay: { type: String, default: "" }, // day the admins last got the missed follow-up total
    // Quick-pick lists for status updates. Empty lostReasonOptions = built-in defaults.
    lostReasonOptions: { type: [String], default: [] },
    remarkPresets: { type: [String], default: [] },
    // Hex colour per tag (e.g. { HOT: "#ef4444" }). Missing = the built-in colour.
    contactTagColors: {
      HOT: { type: String, default: "" },
      WARM: { type: String, default: "" },
      COLD: { type: String, default: "" },
    },
    customLeadStatuses: {
      type: [
        {
          value: { type: String, required: true },
          category: { type: String, required: true },
          label: { type: String, required: true },
          colorKey: { type: String, default: "slate" },
          order: { type: Number, default: 0 },
          // active | hot (counts as a hot lead) | lost (counts as closed)
          role: { type: String, default: "active" },
          requireRemarks: { type: Boolean, default: true },
          requireFollowUp: { type: Boolean, default: true },
          autoFollowUpDays: { type: Number, default: 0 },
          _id: false,
        },
      ],
      default: [],
    },
  },
  {
    timestamps: true,
  },
);

module.exports = mongoose.model("Setting", settingSchema);
