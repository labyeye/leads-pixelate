const asyncHandler = require("express-async-handler");
const Setting = require("../models/Setting");

const DEFAULT_PERMISSIONS = {
  Leads: {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: true, read: true, update: true, delete: true },
    sales_executive: { create: true, read: true, update: false, delete: false },
    service_manager: {
      create: false,
      read: true,
      update: false,
      delete: false,
    },
    accountant: { create: false, read: true, update: false, delete: false },
  },
  Products: {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: true, read: true, update: true, delete: true },
    sales_executive: { create: true, read: true, update: true, delete: false },
    service_manager: {
      create: false,
      read: true,
      update: false,
      delete: false,
    },
    accountant: { create: false, read: true, update: false, delete: false },
  },
  Clients: {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: true, read: true, update: true, delete: true },
    sales_executive: { create: true, read: true, update: true, delete: false },
    service_manager: { create: false, read: true, update: true, delete: false },
    accountant: { create: false, read: true, update: false, delete: false },
  },
  Tasks: {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: true, read: true, update: true, delete: true },
    sales_executive: { create: true, read: true, update: true, delete: false },
    service_manager: { create: true, read: true, update: true, delete: false },
    accountant: { create: true, read: true, update: true, delete: false },
  },
  Quotations: {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: true, read: true, update: true, delete: true },
    sales_executive: { create: true, read: true, update: true, delete: false },
    service_manager: {
      create: false,
      read: true,
      update: false,
      delete: false,
    },
    accountant: { create: true, read: true, update: true, delete: false },
  },
  Services: {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: true, read: true, update: true, delete: true },
    sales_executive: {
      create: false,
      read: true,
      update: false,
      delete: false,
    },
    service_manager: { create: true, read: true, update: true, delete: false },
    accountant: { create: false, read: true, update: false, delete: false },
  },
  Reports: {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: true, read: true, update: true, delete: true },
    sales_executive: {
      create: false,
      read: true,
      update: false,
      delete: false,
    },
    service_manager: {
      create: false,
      read: true,
      update: false,
      delete: false,
    },
    accountant: { create: false, read: true, update: false, delete: false },
  },
  "Visit Calendar": {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: true, read: true, update: true, delete: true },
    sales_executive: { create: true, read: true, update: true, delete: false },
    service_manager: {
      create: false,
      read: true,
      update: false,
      delete: false,
    },
    accountant: { create: false, read: false, update: false, delete: false },
  },
  "Follow-ups": {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: true, read: true, update: true, delete: true },
    sales_executive: { create: true, read: true, update: true, delete: false },
    service_manager: {
      create: false,
      read: true,
      update: false,
      delete: false,
    },
    accountant: { create: false, read: false, update: false, delete: false },
  },
  "Team / Users": {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: true, read: true, update: true, delete: false },
    sales_executive: {
      create: false,
      read: false,
      update: false,
      delete: false,
    },
    service_manager: {
      create: false,
      read: false,
      update: false,
      delete: false,
    },
    accountant: { create: false, read: false, update: false, delete: false },
  },
  Integrations: {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: true, read: true, update: true, delete: true },
    sales_executive: {
      create: false,
      read: false,
      update: false,
      delete: false,
    },
    service_manager: {
      create: false,
      read: false,
      update: false,
      delete: false,
    },
    accountant: { create: false, read: false, update: false, delete: false },
  },
  Billing: {
    super_admin: { create: true, read: true, update: true, delete: false },
    admin: { create: false, read: true, update: false, delete: false },
    sales_executive: {
      create: false,
      read: false,
      update: false,
      delete: false,
    },
    service_manager: {
      create: false,
      read: false,
      update: false,
      delete: false,
    },
    accountant: { create: false, read: true, update: false, delete: false },
  },
  Settings: {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: false, read: true, update: true, delete: false },
    sales_executive: {
      create: false,
      read: true,
      update: false,
      delete: false,
    },
    service_manager: {
      create: false,
      read: false,
      update: false,
      delete: false,
    },
    accountant: { create: false, read: false, update: false, delete: false },
  },
  Campaigns: {
    super_admin: { create: true, read: true, update: true, delete: true },
    admin: { create: true, read: true, update: true, delete: true },
    sales_executive: {
      create: false,
      read: true,
      update: false,
      delete: false,
    },
    service_manager: {
      create: false,
      read: true,
      update: false,
      delete: false,
    },
    accountant: { create: false, read: true, update: false, delete: false },
  },
};

// Extra tiers, written as "crud" flags (- = denied). Merged into the matrix below so
// the large table above stays untouched; tenants who saved a matrix before these
// tiers existed fall back to these columns (see hasPermission).
const EXTRA_TIERS = {
  //                  sales_manager  marketing_manager  telecaller
  Leads:            ["cru-", "-r--", "-ru-"],
  Products:         ["-r--", "-r--", "-r--"],
  Clients:          ["cru-", "-r--", "-r--"],
  Tasks:            ["cru-", "cru-", "cru-"],
  Quotations:       ["cru-", "----", "-r--"],
  Services:         ["-r--", "----", "-r--"],
  Reports:          ["-r--", "-r--", "----"],
  "Visit Calendar": ["cru-", "----", "cru-"],
  "Follow-ups":     ["cru-", "----", "cru-"],
  "Team / Users":   ["-r--", "----", "----"],
  Integrations:     ["----", "----", "----"],
  Billing:          ["----", "----", "----"],
  Settings:         ["----", "----", "----"],
  Campaigns:        ["-r--", "crud", "----"],
};
const flags = (f) => ({ create: f[0] === "c", read: f[1] === "r", update: f[2] === "u", delete: f[3] === "d" });
for (const [res, cols] of Object.entries(EXTRA_TIERS)) {
  ["sales_manager", "marketing_manager", "telecaller"].forEach((t, i) => {
    DEFAULT_PERMISSIONS[res][t] = flags(cols[i]);
  });
}

const permissionsCache = new Map();
const CACHE_TTL_MS = 60 * 1000;

async function getTenantPermissions(tenantId) {
  const key = tenantId ? tenantId.toString() : "global";
  const cached = permissionsCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.data;

  const setting = await Setting.findOne({ tenantId: tenantId || null }).lean();
  const data = setting?.permissions || null;
  permissionsCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
  return data;
}

function invalidatePermissionsCache(tenantId) {
  const key = tenantId ? tenantId.toString() : "global";
  permissionsCache.delete(key);
}

async function hasPermission(user, resource, op) {
  const role = user?.role;
  if (!role) return false;
  if (role === "super_admin") return true;

  const matrix =
    (await getTenantPermissions(user.tenantId)) || DEFAULT_PERMISSIONS;
  const resourcePerms = matrix[resource];
  if (!resourcePerms) return op === "read" || role === "admin";
  // A custom role's own column (keyed by roleId) wins; otherwise it inherits its tier's column.
  const perms =
    (user.roleId && resourcePerms[String(user.roleId)]) ||
    resourcePerms[role] ||
    DEFAULT_PERMISSIONS[resource]?.[role];
  return !!perms?.[op];
}

function checkPermission(resource, op) {
  return asyncHandler(async (req, res, next) => {
    if (!req.user?.role) {
      res.status(401);
      throw new Error("Not authorized");
    }
    if (!(await hasPermission(req.user, resource, op))) {
      res.status(403);
      throw new Error("You do not have permission to perform this action");
    }
    next();
  });
}

module.exports = {
  checkPermission,
  hasPermission,
  invalidatePermissionsCache,
  DEFAULT_PERMISSIONS,
};
