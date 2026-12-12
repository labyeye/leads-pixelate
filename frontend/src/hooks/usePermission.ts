import { useAuth } from "@/contexts/AuthContext";

type CrudOp = "create" | "read" | "update" | "delete";

export const DEFAULT_PERMISSIONS: Record<
  string,
  Record<string, Record<CrudOp, boolean>>
> = {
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

// Tiers added later: crud flags per resource (- = denied), so the table above stays as is.
const EXTRA: Record<string, [string, string, string]> = {
  Leads: ["cru-", "-r--", "-ru-"],
  Products: ["-r--", "-r--", "-r--"],
  Clients: ["cru-", "-r--", "-r--"],
  Tasks: ["cru-", "cru-", "cru-"],
  Quotations: ["cru-", "----", "-r--"],
  Services: ["-r--", "----", "-r--"],
  Reports: ["-r--", "-r--", "----"],
  "Visit Calendar": ["cru-", "----", "cru-"],
  "Follow-ups": ["cru-", "----", "cru-"],
  "Team / Users": ["-r--", "----", "----"],
  Integrations: ["----", "----", "----"],
  Billing: ["----", "----", "----"],
  Settings: ["----", "----", "----"],
  Campaigns: ["-r--", "crud", "----"],
};
const flags = (f: string): Record<CrudOp, boolean> => ({
  create: f[0] === "c",
  read: f[1] === "r",
  update: f[2] === "u",
  delete: f[3] === "d",
});
for (const [res, cols] of Object.entries(EXTRA)) {
  ["sales_manager", "marketing_manager", "telecaller"].forEach((t, i) => {
    DEFAULT_PERMISSIONS[res][t] = flags(cols[i]);
  });
}

export function usePermission() {
  const { user, permissions } = useAuth();

  function can(resource: string, op: CrudOp): boolean {
    if (!user) return false;
    if (user.role === "super_admin") return true;

    const matrix = permissions || DEFAULT_PERMISSIONS;
    const resourcePerms = matrix[resource];
    if (!resourcePerms) {
      return op === "read" || user.role === "admin";
    }
    const perms =
      (user.roleId && resourcePerms[user.roleId]) ||
      resourcePerms[user.role] ||
      DEFAULT_PERMISSIONS[resource]?.[user.role];
    return perms?.[op] ?? false;
  }

  return { can };
}
