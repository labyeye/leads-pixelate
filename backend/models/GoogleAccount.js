const mongoose = require("mongoose");

// One Google Calendar connection per user. Tokens are stored encrypted (utils/encryption).
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: "Tenant", default: null },
    email: { type: String, default: "" },
    refreshToken: { type: String, default: "", select: false },
    connected: { type: Boolean, default: true },
  },
  { timestamps: true },
);

module.exports = mongoose.model("GoogleAccount", schema);
