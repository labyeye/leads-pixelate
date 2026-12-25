const mongoose = require("mongoose");
const id = (ref) => ({ type: mongoose.Schema.Types.ObjectId, ref });

const schema = new mongoose.Schema(
  {
    tenantId: { ...id("Tenant"), default: null },
    lead: { ...id("Lead"), required: true },
    host: { ...id("User"), required: true },
    createdBy: id("User"),
    title: { type: String, required: true, maxlength: 140 },
    notes: { type: String, default: "", maxlength: 2000 },
    start: { type: Date, required: true },
    end: { type: Date, required: true },
    googleEventId: { type: String, default: "" },
    meetLink: { type: String, default: "" },
    status: { type: String, enum: ["scheduled", "completed", "no_show", "cancelled"], default: "scheduled" },
    // The lead's answer from the WhatsApp buttons.
    response: { type: String, enum: ["pending", "accepted", "declined"], default: "pending" },
    sendWhatsApp: { type: Boolean, default: true },
    whatsappError: { type: String, default: "" },
    // Reminder offsets (minutes) already handled; -1 = "record the outcome" prompt sent.
    reminded: { type: [Number], default: [] },
    // Sent by the client with each booking so a retried request cannot book twice.
    requestId: { type: String },
  },
  { timestamps: true },
);

schema.index({ tenantId: 1, start: 1 });
schema.index({ status: 1, start: 1 });
schema.index({ lead: 1, start: -1 });
schema.index({ host: 1, start: 1 }, { unique: true, partialFilterExpression: { status: "scheduled" } });
schema.index({ requestId: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model("Meeting", schema);
