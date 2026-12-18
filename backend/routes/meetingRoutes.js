const express = require("express");
const c = require("../controllers/meetingController");
const { protect, authorize, ownerOnly } = require("../middleware/auth");

const google = express.Router();
google.get("/callback", c.callback); // Google redirects the browser here; the signed state identifies the user
google.get("/connect", protect, c.connectUrl);
google.delete("/", protect, c.disconnect);

const meetings = express.Router();
meetings.use(protect);
meetings.get("/setup", c.getSetup);
meetings.put("/settings", authorize("super_admin", "admin"), c.saveSettings);
meetings.post("/templates", ownerOnly, c.createTemplates);
meetings.get("/slots", c.getSlots);
meetings.route("/").get(c.list).post(c.book);
meetings.patch("/:id", c.update);

module.exports = { google, meetings };
