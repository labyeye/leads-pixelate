const mongoose = require("mongoose");

// One row per IndiaMART mail already looked at, so it is never read twice and admins can see what happened to it.
const schema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: "Tenant", required: true },
    messageId: { type: String, required: true },
    subject: { type: String, default: "" },
    receivedAt: { type: Date, default: Date.now },
    // lead = new lead, repeat = added to an existing lead, unread = no phone/email found, ignored = not an enquiry
    status: { type: String, enum: ["lead", "repeat", "unread", "ignored"], required: true },
    lead: { type: mongoose.Schema.Types.ObjectId, ref: "Lead", default: null },
  },
  { timestamps: true },
);
schema.index({ tenantId: 1, messageId: 1 }, { unique: true });
schema.index({ tenantId: 1, receivedAt: -1 });

module.exports = mongoose.model("ImportedMail", schema);
