const { tenantScope } = require("./tenantScope");

// These roles work only the leads assigned to them; everyone else sees the whole company's leads.
const OWN_ONLY = ["sales_executive", "telecaller"];
const seesOwnOnly = (user) => OWN_ONLY.includes(user?.role);

// Query filter for any lead read or change made by the signed-in person.
const leadScope = (req) => ({
  ...tenantScope(req),
  ...(seesOwnOnly(req.user) ? { assignedTo: req.user._id } : {}),
});

// Last 10 digits, so "+91 98765-43210" and "9876543210" are the same person. "" = no usable number.
const phoneKey = (phone) => {
  const d = String(phone || "").replace(/\D/g, "").slice(-10);
  return d.length >= 7 && !/^(\d)\1+$/.test(d) ? d : "";
};

module.exports = { leadScope, seesOwnOnly, phoneKey };
