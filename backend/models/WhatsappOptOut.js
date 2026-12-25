const mongoose = require("mongoose");

// Numbers that must not get automatic or bulk WhatsApp messages from this company.
const schema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: "Tenant", required: true },
    phoneKey: { type: String, required: true }, // last 10 digits
    // customer = they replied STOP (only their START undoes it); staff = switched on by the team
    by: { type: String, enum: ["customer", "staff"], default: "customer" },
  },
  { timestamps: true },
);
schema.index({ tenantId: 1, phoneKey: 1 }, { unique: true });

module.exports = mongoose.model("WhatsappOptOut", schema);
