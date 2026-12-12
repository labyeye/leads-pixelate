const express = require("express");
const router = express.Router();
const { getDashboardStats, getLiveStats, getMyPace } = require("../controllers/dashboardController");
const { getTargets, getInsights } = require("../controllers/insightsController");
const { getGeoStats } = require("../controllers/geoController");
const { protect, authorize } = require("../middleware/auth");

router.get("/stats", protect, getDashboardStats);
router.get("/my-pace", protect, getMyPace);
router.get("/geo", protect, getGeoStats);
router.get("/targets", protect, authorize("super_admin", "admin", "sales_manager"), getTargets);
router.get("/insights", protect, authorize("super_admin", "admin", "sales_manager"), getInsights);
router.get("/live", protect, authorize("super_admin", "admin", "sales_manager"), getLiveStats);

module.exports = router;
