const express = require("express");
const router = express.Router();
const {
  getLeads,
  getLead,
  createLead,
  importLeads,
  updateLead,
  deleteLead,
  bulkDeleteLeads,
  bulkAssignLeads,
  bulkUpdateStatus,
  bulkEmailLeads,
  addNote,
  convertToClient,
  connectIndiamart,
  disconnectIndiamart,
  syncFromIndiamart,
  getIndiamartSyncStatus,
  indiamartWebhook,
  connectTradeindia,
  disconnectTradeindia,
  syncFromTradeindia,
  getTradeindiaSyncStatus,
  connectJustdial,
  disconnectJustdial,
  getJustdialStatus,
  justdialWebhook,
  getStatusHistoryReport,
  updateIndiamartSettings,
  updateTradeindiaSettings,
  updateJustdialSettings,
  getLeadColumnPreferences,
  updateLeadColumnPreferences,
  getSavedViews,
  createSavedView,
  updateSavedView,
  deleteSavedView,
  editLatestStatus,
} = require("../controllers/leadController");
const { protect, authorize } = require("../middleware/auth");
const { checkPermission } = require("../middleware/checkPermission");

router.post("/indiamart/webhook", indiamartWebhook);
router.route("/justdial/webhook/:token").get(justdialWebhook).post(justdialWebhook);

router.use(protect);
const imMail = require("../controllers/indiamartMailController");
router
  .route("/indiamart/mail")
  .all(authorize("super_admin", "admin"))
  .get(imMail.getMail)
  .put(imMail.setMail);
router.post("/indiamart/mail/run", authorize("super_admin", "admin"), imMail.runMail);
router.get(
  "/indiamart/status",
  authorize("super_admin", "admin"),
  getIndiamartSyncStatus,
);
router.post(
  "/indiamart/connect",
  authorize("super_admin", "admin"),
  connectIndiamart,
);
router.post(
  "/indiamart/disconnect",
  authorize("super_admin", "admin"),
  disconnectIndiamart,
);
router.post(
  "/indiamart/sync",
  authorize("super_admin", "admin"),
  syncFromIndiamart,
);
router.post(
  "/indiamart/settings",
  authorize("super_admin", "admin"),
  updateIndiamartSettings,
);

router.get(
  "/tradeindia/status",
  authorize("super_admin", "admin"),
  getTradeindiaSyncStatus,
);
router.post(
  "/tradeindia/connect",
  authorize("super_admin", "admin"),
  connectTradeindia,
);
router.post(
  "/tradeindia/disconnect",
  authorize("super_admin", "admin"),
  disconnectTradeindia,
);
router.post(
  "/tradeindia/sync",
  authorize("super_admin", "admin"),
  syncFromTradeindia,
);
router.post(
  "/tradeindia/settings",
  authorize("super_admin", "admin"),
  updateTradeindiaSettings,
);

router.get(
  "/justdial/status",
  authorize("super_admin", "admin"),
  getJustdialStatus,
);
router.post(
  "/justdial/connect",
  authorize("super_admin", "admin"),
  connectJustdial,
);
router.post(
  "/justdial/disconnect",
  authorize("super_admin", "admin"),
  disconnectJustdial,
);
router.post(
  "/justdial/settings",
  authorize("super_admin", "admin"),
  updateJustdialSettings,
);

router.get("/reports/status-history", getStatusHistoryReport);
router
  .route("/column-preferences")
  .get(getLeadColumnPreferences)
  .put(updateLeadColumnPreferences);
router.route("/saved-views").get(getSavedViews).post(createSavedView);
router
  .route("/saved-views/:viewId")
  .put(updateSavedView)
  .delete(deleteSavedView);
router.post("/import", checkPermission("Leads", "create"), importLeads);
router.post(
  "/bulk-assign",
  checkPermission("Leads", "update"),
  bulkAssignLeads,
);
router.post(
  "/bulk-status",
  checkPermission("Leads", "update"),
  bulkUpdateStatus,
);
router.post(
  "/bulk-delete",
  checkPermission("Leads", "delete"),
  bulkDeleteLeads,
);
router.post("/bulk-email", checkPermission("Leads", "update"), bulkEmailLeads);
router.route("/").get(getLeads).post(createLead);

router
  .route("/:id")
  .get(getLead)
  .put(updateLead)
  .delete(checkPermission("Leads", "delete"), deleteLead);

const extras = require("../controllers/leadExtrasController");
router.post("/:id/notes", addNote);
router.post("/:id/merge", checkPermission("Leads", "delete"), extras.mergeLead);
router.post("/:id/files", extras.addFile);
router.delete("/:id/files/:fileId", extras.removeFile);
router.put("/:id/whatsapp-opt-out", extras.setOptOut);
router.post("/:id/calls", extras.logCall);
router.put("/:id/status-history/latest", editLatestStatus);
router.post(
  "/:id/convert",
  checkPermission("Clients", "create"),
  convertToClient,
);

module.exports = router;
