const express = require("express");
const router = express.Router();
const c = require("../controllers/taskController");
const { protect } = require("../middleware/auth");
const { checkPermission } = require("../middleware/checkPermission");

router.use(protect);

// Static paths first so ":id" never swallows them.
router.get("/stats", checkPermission("Tasks", "read"), c.getStats);
router.get("/library", checkPermission("Tasks", "read"), c.getLibrary);

// Channel setup: the sender mailbox and WhatsApp belong to the account, so Settings permission applies.
router.get("/email-settings", checkPermission("Tasks", "read"), c.getEmailSettings);
router.put("/email-settings", checkPermission("Settings", "update"), c.saveEmailSettings);
router.post("/email-settings/test", checkPermission("Settings", "update"), c.testEmail);
router.delete("/email-settings", checkPermission("Settings", "update"), c.disconnectEmail);
router.get("/whatsapp-info", checkPermission("Tasks", "read"), c.getWhatsappInfo);
router.post("/whatsapp-test", checkPermission("Settings", "update"), c.testWhatsapp);

router.route("/").get(checkPermission("Tasks", "read"), c.getTasks).post(checkPermission("Tasks", "create"), c.createTask);

router
  .route("/:id")
  .get(checkPermission("Tasks", "read"), c.getTask)
  .put(checkPermission("Tasks", "update"), c.updateTask)
  .delete(checkPermission("Tasks", "delete"), c.deleteTask);

router.patch("/:id/status", checkPermission("Tasks", "update"), c.setStatus);
router.post("/:id/comments", checkPermission("Tasks", "update"), c.addComment);
router.get("/:id/alert-log", checkPermission("Tasks", "read"), c.getAlertLog);
router.post("/:id/alerts/:ruleId/send", checkPermission("Tasks", "update"), c.sendAlertNow);

module.exports = router;
