import { AppLayout } from "@/components/layout/AppLayout";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Search,
  Plus,
  MoreVertical,
  Calendar as CalendarIcon,
  FileText,
  UserCheck,
  Zap,
  Loader2,
  Filter,
  Check,
  ChevronDown,
  RefreshCw,
  X,
  ChevronUp,
  IndianRupee,
  LayoutGrid,
  List,
  Flame,
  Thermometer,
  Snowflake,
  Bookmark,
  BookmarkPlus,
  Trash2,
  Users,
  Send,
} from "lucide-react";
import { LeadDetailPanel } from "@/components/leads/LeadDetailPanel";
import { BulkLeadBar } from "@/components/leads/BulkLeadBar";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  leadsAPI,
  indiamartAPI,
  tradeindiaSyncAPI,
  justdialSyncAPI,
  facebookAPI,
  linkedinAdsAPI,
  usersAPI,
  productsAPI,
  authAPI,
  type SavedView,
} from "@/services/api";
import { useNotify } from "@/components/ui/Notification";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { SendWhatsAppDialog } from "@/components/leads/SendWhatsAppDialog";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { format } from "date-fns";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import {
  categories,
  getCategoryByStatus,
  getCustomLeadStatusMeta,
  getStatusColorClasses,
  getStatusLabel,
  getContactTagStyle,
  getLostReasons,
  ALL_STATUSES,
} from "@/components/leads/statusConstants";
import { SourceBadge } from "@/components/leads/SourceBadge";
import fbLogo from "@/assets/images/logos/facebook.png";
import metaLogo from "@/assets/images/logos/meta.png";
import imLogo from "@/assets/images/logos/indiamart.png";
import tiLogo from "@/assets/images/logos/tradeindia.webp";
import jdLogo from "@/assets/images/logos/justdial.webp";
import linkedinLogo from "@/assets/images/logos/linkedIn.webp";
import { useVirtualizer } from "@tanstack/react-virtual";
import * as XLSX from "xlsx";
import {
  ExportFieldsDialog,
  type ExportField,
} from "@/components/export/ExportFieldsDialog";


const LEAD_EXPORT_FIELDS: ExportField[] = [
  { key: "name", label: "Name", get: (l) => l.name || "" },
  { key: "company", label: "Company", get: (l) => l.company || "" },
  { key: "phone", label: "Phone", get: (l) => l.phone || "" },
  { key: "email", label: "Email", get: (l) => l.email || "" },
  { key: "source", label: "Source", get: (l) => l.source || "" },
  { key: "status", label: "Status", get: (l) => l.status || "" },
  {
    key: "contactTag",
    label: "Tag",
    default: false,
    get: (l) => l.contactTag || "",
  },
  {
    key: "assignedTo",
    label: "Assigned To",
    get: (l) => l.assignedTo?.name || "Unassigned",
  },
  {
    key: "location",
    label: "Location",
    default: false,
    get: (l) => l.location || "",
  },
  {
    key: "budget",
    label: "Budget",
    default: false,
    get: (l) => l.budget || "",
  },
  {
    key: "requirement",
    label: "Requirement",
    default: false,
    get: (l) => l.requirement || "",
  },
  {
    key: "website",
    label: "Website",
    default: false,
    get: (l) => l.website || "",
  },
  {
    key: "interestedProducts",
    label: "Interested Products",
    default: false,
    get: (l) => (l.interestedProducts || []).join(", "),
  },
  {
    key: "followUpDate",
    label: "Follow-up Date",
    get: (l) =>
      l.followUpDate
        ? new Date(l.followUpDate).toLocaleDateString("en-IN")
        : "",
  },
  {
    key: "visitScheduledDate",
    label: "Visit Scheduled",
    default: false,
    get: (l) =>
      l.visitScheduledDate
        ? new Date(l.visitScheduledDate).toLocaleDateString("en-IN")
        : "",
  },
  {
    key: "createdAt",
    label: "Created At",
    get: (l) =>
      l.createdAt ? new Date(l.createdAt).toLocaleDateString("en-IN") : "",
  },
  {
    key: "remarks",
    label: "Remarks",
    default: false,
    get: (l) => l.remarks || "",
  },
];

export default function LeadsPage() {
  const [sp, setSp] = useSearchParams();
  const search = sp.get("q") || "";
  const setSearch = (v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set("q", v);
    else n.delete("q");
    setSp(n, { replace: true });
  };

  // A notification links here as /leads?lead=<id>: open that lead once.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("lead");
    if (id) setSelectedLeadId(id);
  }, []);
  const [activeCategory, setActiveCategory] = useState("New Lead");
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [fullLead, setFullLead] = useState<any>(null);
  const [, setLoadingFullLead] = useState(false);

  const [leads, setLeads] = useState<any[]>([]);

  // The search results float above everything (portal), so they follow the input's position.
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const [searchBox, setSearchBox] = useState<DOMRect | null>(null);
  const searchMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return leads
      .filter(
        (l) =>
          (l.name || "").toLowerCase().includes(q) ||
          (l.company || "").toLowerCase().includes(q) ||
          (l.phone || "").toLowerCase().includes(q),
      )
      .slice(0, 20);
  }, [leads, search]);
  useEffect(() => {
    if (!search.trim()) return;
    const place = () =>
      setSearchBox(searchBoxRef.current?.getBoundingClientRect() ?? null);
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [search]);
  const [loading, setLoading] = useState(true);
  const [converting, setConverting] = useState(false);
  const notify = useNotify();

  const [syncing, setSyncing] = useState(false);
  const [syncPanelOpen, setSyncPanelOpen] = useState(false);
  const [syncStatus, setSyncStatus] = useState<any>(null);
  const [lastSyncResult, setLastSyncResult] = useState<any>(null);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncDateOption, setSyncDateOption] = useState<
    "today" | "yesterday" | "custom"
  >("today");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [exportSet, setExportSet] = useState<{
    title: string;
    prefix: string;
    data: any[];
  }>({ title: "Export Leads", prefix: "leads", data: [] });
  const openExport = (title: string, data: any[], prefix: string) => {
    setExportSet({ title, prefix, data });
    setShowExportDialog(true);
  };
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<any[]>([]);
  const [importOptions, setImportOptions] = useState<{
    source: string;
    assigneeIds: string[];
    sendWelcome: boolean;
  }>({ source: "Manual", assigneeIds: [], sendWelcome: false });
  const [sortBest, setSortBest] = useState(false);
  const [importing, setImporting] = useState(false);
  const [fbSyncing, setFbSyncing] = useState(false);
  const [fbConnected, setFbConnected] = useState(false);
  const [linkedinConnected, setLinkedinConnected] = useState(false);
  const [linkedinSyncing, setLinkedinSyncing] = useState(false);
  const [fbSyncModalOpen, setFbSyncModalOpen] = useState(false);
  const [fbSyncDateOption, setFbSyncDateOption] = useState<
    "today" | "3days" | "7days" | "30days" | "custom"
  >("today");
  const [fbCustomFrom, setFbCustomFrom] = useState("");
  const [fbCustomTo, setFbCustomTo] = useState("");
  const [tiSyncing, setTiSyncing] = useState(false);
  const [jdSyncing, setJdSyncing] = useState(false);

  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [salesExecs, setSalesExecs] = useState<any[]>([]);
  const [selectedExecIds, setSelectedExecIds] = useState<string[]>([]);
  const [savingAssignees, setSavingAssignees] = useState(false);
  const [loadingExecs, setLoadingExecs] = useState(false);
  const [allUsers, setAllUsers] = useState<any[]>([]);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [sourceFilters, setSourceFilters] = useState<string[]>([]);
  const [budgetFilters, setBudgetFilters] = useState<string[]>([]);
  const [productFilters, setProductFilters] = useState<string[]>([]);

  const [budgetMin, setBudgetMin] = useState<string>("");
  const [budgetMax, setBudgetMax] = useState<string>("");
  const [followUpDateFilter, setFollowUpDateFilter] = useState<
    Date | undefined
  >(undefined);

  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");

  const [savedViews, setSavedViews] = useState<SavedView[]>([]);
  const [activeSavedViewId, setActiveSavedViewId] = useState<string>("");
  const [saveViewDialogOpen, setSaveViewDialogOpen] = useState(false);
  const [newViewName, setNewViewName] = useState("");
  const [savingView, setSavingView] = useState(false);

  const [isStatusModalOpen, setIsStatusModalOpen] = useState(false);
  const [dragOverCat, setDragOverCat] = useState<string | null>(null);
  const [remarksInput, setRemarksInput] = useState("");
  const [budgetInput, setBudgetInput] = useState("");
  // Machine-sales qualification + loss tracking, filled in the status dialog.
  const [expectedValueInput, setExpectedValueInput] = useState("");
  const [timelineInput, setTimelineInput] = useState("");
  const [decisionMakerInput, setDecisionMakerInput] = useState("");
  const [paymentModeInput, setPaymentModeInput] = useState("");
  const [lostReasonInput, setLostReasonInput] = useState("");
  const [competitorInput, setCompetitorInput] = useState("");
  const loadQualification = (l: any) => {
    setExpectedValueInput(l.expectedValue ? String(l.expectedValue) : "");
    setTimelineInput(l.purchaseTimeline || "");
    setDecisionMakerInput(l.decisionMaker || "");
    setPaymentModeInput(l.paymentMode || "");
    setLostReasonInput(l.lostReason || "");
    setCompetitorInput(l.competitor || "");
  };
  const [pendingStatus, setPendingStatus] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(
    new Date(),
  );
  const [selectedTime, setSelectedTime] = useState<string>("12:00");

  const [allProducts, setAllProducts] = useState<any[]>([]);
  const [selectedProducts, setSelectedProducts] = useState<string[]>([]);
  const [newProductName, setNewProductName] = useState("");
  const [isAddingProduct, setIsAddingProduct] = useState(false);

  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [waDialogOpen, setWaDialogOpen] = useState(false);
  const navigate = useNavigate();
  const [bulkEmailModalOpen, setBulkEmailModalOpen] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkEmailSubject, setBulkEmailSubject] = useState("");
  const [bulkEmailMessage, setBulkEmailMessage] = useState("");
  const [bulkEmailSending, setBulkEmailSending] = useState(false);

  const [viewMode, setViewMode] = useState<"table" | "kanban">("table");
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addLeadLoading, setAddLeadLoading] = useState(false);
  const [newLead, setNewLead] = useState({
    name: "",
    company: "",
    phone: "",
    email: "",
    website: "",
    requirement: "",
    budget: "",
    source: "Manual",
    status: "ALL",
    assignedTo: "",
    interestedProducts: [] as string[],
    location: "",
    state: "",
  });
  const [pincodeLoading, setPincodeLoading] = useState(false);

  const handleLocationChange = async (val: string) => {
    setNewLead((prev) => ({ ...prev, location: val }));
    if (/^\d{6}$/.test(val.trim())) {
      setPincodeLoading(true);
      try {
        const res = await fetch(
          `https://api.postalpincode.in/pincode/${val.trim()}`,
        );
        const data = await res.json();
        const po = data?.[0]?.PostOffice?.[0];
        if (po) {
          setNewLead((prev) => ({
            ...prev,
            location: po.District || po.Name,
            state: po.State,
          }));
        }
      } catch {
      } finally {
        setPincodeLoading(false);
      }
    }
  };

  useEffect(() => {
    setLeads([]);
    fetchLeads();
  }, [startDate, endDate]);

  useEffect(() => {
    loadSyncStatus();
    fetchAllUsers();
    fetchProducts();
    fetchCurrentUser();
    fetchSavedViews();
    facebookAPI
      .getConnectedPages()
      .then((res) => {
        if (res.data.length > 0) setFbConnected(true);
      })
      .catch(() => {});
    linkedinAdsAPI
      .getConnectedAccounts()
      .then((res) => {
        if (res.data.length > 0) setLinkedinConnected(true);
      })
      .catch(() => {});
  }, []);

  const handleLinkedinSync = async () => {
    setLinkedinSyncing(true);
    try {
      const res = await linkedinAdsAPI.sync();
      notify.success("LinkedIn Sync Complete", res.message);
      fetchLeads();
    } catch (error: any) {
      notify.error("LinkedIn Sync Failed", error.message);
    } finally {
      setLinkedinSyncing(false);
    }
  };
  useEffect(() => {
    if (selectedLeadId) {
      setFullLead(null);
      fetchFullLead(selectedLeadId);
    } else {
      setFullLead(null);
    }
  }, [selectedLeadId]);

  const fetchFullLead = async (id: string) => {
    try {
      setLoadingFullLead(true);
      const res = await leadsAPI.getById(id);
      setFullLead(res.data);
    } catch (error) {
      console.error("Error fetching full lead:", error);
    } finally {
      setLoadingFullLead(false);
    }
  };

  const fetchCurrentUser = async () => {
    try {
      const res = await authAPI.getMe();
      setCurrentUser(res.data);
    } catch (error) {
      console.error("Error fetching current user:", error);
    }
  };

  const fetchProducts = async () => {
    try {
      const res = await productsAPI.getAll();
      setAllProducts(res.data || []);
    } catch (error) {
      console.error("Error fetching products:", error);
    }
  };

  const fetchAllUsers = async () => {
    try {
      const res = await usersAPI.getAll({ status: "active" });
      const users = res.data || [];
      setAllUsers(users);
      if (currentUser && currentUser.role === "sales_executive") {
        setNewLead((prev) => ({ ...prev, assignedTo: currentUser._id }));
      } else if (users.length > 0) {
        setNewLead((prev) => ({ ...prev, assignedTo: users[0]._id }));
      }
    } catch (error) {
      console.error("Error fetching users:", error);
    }
  };

  const fetchRun = useRef(0);
  const fetchLeads = async () => {
    try {
      setLoading(true);
      const params: any = {};
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;
      const run = ++fetchRun.current; // a newer filter wins over pages still arriving for the old one
      const all = await leadsAPI.getAllPages(params, (list) => {
        if (run !== fetchRun.current) return;
        setLeads((prev) => (prev.length > list.length ? prev : list)); // a refresh never shrinks the list half way
        setLoading(false);
      });
      if (run === fetchRun.current) setLeads(all.data);
    } catch (error: any) {
      notify.error("Error fetching leads", error.message);
    } finally {
      setLoading(false);
    }
  };

  const loadSyncStatus = async () => {
    try {
      const res = await indiamartAPI.getStatus();
      setSyncStatus(res.data);
    } catch {}
  };

  const fetchSavedViews = async () => {
    try {
      const res = await leadsAPI.getSavedViews();
      setSavedViews(res.data || []);
    } catch (error) {
      console.error("Error fetching saved views:", error);
    }
  };

  const currentFilters = () => ({
    statusFilters,
    sourceFilters,
    budgetFilters,
    productFilters,
    budgetMin,
    budgetMax,
    followUpDateFilter: followUpDateFilter
      ? followUpDateFilter.toISOString()
      : null,
    startDate,
    endDate,
  });

  const applySavedView = (view: SavedView) => {
    const f = view.filters || {};
    setStatusFilters(f.statusFilters || []);
    setSourceFilters(f.sourceFilters || []);
    setBudgetFilters(f.budgetFilters || []);
    setProductFilters(f.productFilters || []);
    setBudgetMin(f.budgetMin || "");
    setBudgetMax(f.budgetMax || "");
    setFollowUpDateFilter(
      f.followUpDateFilter ? new Date(f.followUpDateFilter) : undefined,
    );
    setStartDate(f.startDate || "");
    setEndDate(f.endDate || "");
    setActiveSavedViewId(view._id);
  };

  const handleSaveView = async () => {
    if (!newViewName.trim()) return;
    try {
      setSavingView(true);
      const res = await leadsAPI.createSavedView(
        newViewName.trim(),
        currentFilters(),
      );
      setSavedViews((prev) => [...prev, res.data]);
      setActiveSavedViewId(res.data._id);
      setNewViewName("");
      setSaveViewDialogOpen(false);
      notify.success(
        "View saved",
        `"${res.data.name}" is now available to your team`,
      );
    } catch (error: any) {
      notify.error("Error saving view", error.message);
    } finally {
      setSavingView(false);
    }
  };

  const handleDeleteView = async (id: string) => {
    try {
      await leadsAPI.deleteSavedView(id);
      setSavedViews((prev) => prev.filter((v) => v._id !== id));
      if (activeSavedViewId === id) setActiveSavedViewId("");
      notify.success("View deleted", "");
    } catch (error: any) {
      notify.error("Error deleting view", error.message);
    }
  };

  const handleFacebookSync = async (since?: string, until?: string) => {
    try {
      setFbSyncing(true);
      const res = await facebookAPI.sync(undefined, since, until);
      const pageErrors = res.data?.pages?.filter((p: any) => p.error) || [];
      if (pageErrors.length > 0) {
        notify.warning("Facebook Sync Complete", res.message);
      } else {
        notify.success("Facebook Sync Complete", res.message);
      }
      fetchLeads();
    } catch (error: any) {
      notify.error("Facebook Sync Failed", error.message);
    } finally {
      setFbSyncing(false);
    }
  };

  const handleIndiamartSync = async () => {
    const today = new Date();
    const fmt = (d: Date) => d.toISOString().slice(0, 10);

    let start_time: string | undefined;
    let end_time: string | undefined;

    if (syncDateOption === "today") {
      start_time = fmt(today);
      end_time = fmt(today);
    } else if (syncDateOption === "yesterday") {
      const y = new Date(today);
      y.setDate(y.getDate() - 1);
      start_time = fmt(y);
      end_time = fmt(today);
    } else {
      if (!customFrom || !customTo) {
        notify.error(
          "Select Date Range",
          "Please pick both start and end dates.",
        );
        return;
      }
      start_time = customFrom;
      end_time = customTo;
    }

    setSyncModalOpen(false);
    try {
      setSyncing(true);
      const res = await indiamartAPI.sync({ start_time, end_time });
      setLastSyncResult(res.data);
      notify.success("IndiaMART Sync Complete", res.message);
      fetchLeads();
      loadSyncStatus();
    } catch (error: any) {
      notify.error("IndiaMART Sync Failed", error.message);
    } finally {
      setSyncing(false);
    }
  };

  const REQUIRED_HEADERS = ["name"];
  const EXCEL_HEADERS = [
    { key: "name", label: "Name", required: true },
    { key: "phone", label: "Phone", required: false },
    { key: "company", label: "Company", required: false },
    { key: "requirement", label: "Requirement", required: false },
    { key: "website", label: "Website", required: false },
    { key: "email", label: "Email", required: false },
    { key: "location", label: "Location", required: false },
    { key: "state", label: "State", required: false },
    { key: "budget", label: "Budget", required: false },
    { key: "remarks", label: "Remarks", required: false },
  ];

  const handleExcelFile = (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      notify.error("File Too Large", "Max file size is 5MB.");
      return;
    }
    setImportFile(file);
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target!.result as ArrayBuffer);
        const wb = XLSX.read(data, { type: "array" });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows: any[] = XLSX.utils.sheet_to_json(ws, { defval: "" });
        // Normalise keys to lowercase trimmed
        const normalised = rows
          .map((row) => {
            const n: any = {};
            Object.entries(row).forEach(([k, v]) => {
              n[k.toLowerCase().trim()] = v;
            });
            return n;
          })
          // Drop fully blank rows (e.g. trailing/hidden rows from Excel exports)
          .filter((row) =>
            Object.values(row).some((v) => String(v ?? "").trim() !== ""),
          );
        setImportPreview(normalised);
      } catch {
        notify.error("Invalid File", "Could not parse the Excel file.");
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const sanitizeCell = (val: unknown): string => {
    if (val === null || val === undefined) return "";
    return String(val)
      .replace(/<[^>]*>/g, "")
      .replace(/[<>"'`\\]/g, "")
      .trim()
      .slice(0, 500);
  };

  const sanitizePhone = (val: unknown): string =>
    String(val ?? "")
      .replace(/\D/g, "")
      .slice(0, 15);

  const STRING_FIELDS = [
    "name",
    "company",
    "requirement",
    "website",
    "email",
    "location",
    "state",
    "remarks",
  ];

  const handleImport = async () => {
    if (importPreview.length === 0) return;
    const missing = REQUIRED_HEADERS.filter(
      (h) => !Object.keys(importPreview[0] || {}).includes(h),
    );
    if (missing.length > 0) {
      notify.error(
        "Missing Columns",
        `Required columns not found: ${missing.join(", ")}`,
      );
      return;
    }

    const sanitized = importPreview.map((row) => {
      const clean: any = {};
      Object.entries(row).forEach(([k, v]) => {
        if (k === "phone") clean[k] = sanitizePhone(v);
        else if (STRING_FIELDS.includes(k)) clean[k] = sanitizeCell(v);
        else clean[k] = v;
      });
      return clean;
    });

    const invalidPhones = sanitized.filter(
      (r) => r.phone && (r.phone.length < 7 || r.phone.length > 15),
    );
    if (invalidPhones.length > 0) {
      notify.error(
        "Invalid Phone Numbers",
        `${invalidPhones.length} row(s) have invalid phone numbers. Please fix and re-upload.`,
      );
      return;
    }

    try {
      setImporting(true);
      const res = await leadsAPI.importBulk(sanitized, importOptions);
      notify.success("Import Complete", res.message);
      setImportModalOpen(false);
      setImportFile(null);
      setImportPreview([]);
      fetchLeads();
    } catch (error: any) {
      notify.error("Import Failed", error.message);
    } finally {
      setImporting(false);
    }
  };

  const handleTradeindiaSyncAttempt = async () => {
    try {
      setTiSyncing(true);
      const res = await tradeindiaSyncAPI.sync();
      notify.success("TradeIndia Sync Complete", res.message);
      fetchLeads();
    } catch (error: any) {
      notify.error(
        "TradeIndia Sync Failed",
        error.message || "TradeIndia integration not configured.",
      );
    } finally {
      setTiSyncing(false);
    }
  };

  const handleJustdialSyncAttempt = async () => {
    // Justdial has no pull API — leads arrive via a webhook Justdial's
    // business support team pushes to, so there's nothing to "sync" here.
    // This just reports whether that webhook is set up and receiving leads.
    try {
      setJdSyncing(true);
      const res = await justdialSyncAPI.getStatus();
      if (res.data?.connected) {
        notify.success(
          "Justdial Webhook Active",
          res.data.lastLeadAt
            ? `Last lead received ${new Date(res.data.lastLeadAt).toLocaleString("en-IN")}.`
            : "Connected, but no leads received yet.",
        );
      } else {
        notify.error(
          "Justdial Not Connected",
          "Set it up from the Integrations page — Justdial pushes leads to a webhook URL rather than being synced manually.",
        );
      }
      fetchLeads();
    } catch (error: any) {
      notify.error("Couldn't Check Justdial Status", error.message);
    } finally {
      setJdSyncing(false);
    }
  };

  const fetchSalesExecs = async () => {
    try {
      setLoadingExecs(true);
      const res = await usersAPI.getAll({
        role: "sales_executive",
        status: "active",
      });
      setSalesExecs(res.data || []);
      const preselected = res.data
        .filter((u: any) => u.receiveAutoAssignedLeads)
        .map((u: any) => u._id);
      setSelectedExecIds(preselected);
    } catch (error: any) {
      console.error("Error fetching executives:", error);
    } finally {
      setLoadingExecs(false);
    }
  };

  const handleUpdateAutoAssign = async () => {
    try {
      setSavingAssignees(true);
      await usersAPI.updateAutoAssign(selectedExecIds);
      notify.success(
        "Settings Updated",
        selectedExecIds.length > 0
          ? `Leads will be assigned to ${selectedExecIds.length} selected executives.`
          : "Leads will be assigned randomly among all active executives.",
      );
      setIsAssignModalOpen(false);
    } catch (error: any) {
      notify.error("Update Failed", error.message);
    } finally {
      setSavingAssignees(false);
    }
  };

  const toggleExecSelection = (id: string) => {
    setSelectedExecIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleUpdateAssignee = async (leadId: string, userId: string) => {
    try {
      await leadsAPI.update(leadId, { assignedTo: userId });
      setLeads((prev) =>
        prev.map((l) =>
          l._id === leadId || l.id === leadId
            ? { ...l, assignedTo: allUsers.find((u) => u._id === userId) }
            : l,
        ),
      );
      notify.success(
        "Lead Reassigned",
        "The lead has been successfully reassigned.",
      );
    } catch (error: any) {
      notify.error("Reassignment Failed", error.message);
    }
  };

  const toggleLeadSelected = (id: string) => {
    setSelectedLeadIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const clearSelection = () => setSelectedLeadIds([]);

  const handleBulkDelete = async () => {
    if (selectedLeadIds.length === 0) return;
    setBulkDeleting(true);
    try {
      const res = await leadsAPI.bulkDelete(selectedLeadIds);
      const gone = new Set(selectedLeadIds);
      setLeads((prev) => prev.filter((l) => !gone.has(l._id || l.id)));
      notify.success("Moved to Trash", res.message);
      setSelectedLeadIds([]);
      setBulkDeleteOpen(false);
    } catch (error: any) {
      notify.error("Bulk Delete Failed", error.message);
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleBulkEmail = async () => {
    if (!bulkEmailSubject.trim() || !bulkEmailMessage.trim()) return;
    setBulkEmailSending(true);
    try {
      const res = await leadsAPI.bulkEmail(
        selectedLeadIds,
        bulkEmailSubject,
        bulkEmailMessage,
      );
      notify.success(
        "Bulk Email Sent",
        `Sent to ${res.sentCount} lead(s)${
          res.skipped.length ? `, ${res.skipped.length} skipped` : ""
        }.`,
      );
      setSelectedLeadIds([]);
      setBulkEmailSubject("");
      setBulkEmailMessage("");
      setBulkEmailModalOpen(false);
    } catch (error: any) {
      notify.error("Bulk Email Failed", error.message);
    } finally {
      setBulkEmailSending(false);
    }
  };

  const matchesCategory = (l: any, cat: string) => {
    const leadCategory = getCategoryByStatus(l.status || "ALL");
    if (leadCategory === cat) return true;

    if (cat === "Quotation") {
      return l.stagePath?.some((s: string) => s.includes("QUOTATION"));
    } else if (cat === "Visit Scheduled") {
      return (
        (l.status === "VISIT SCHEDULED" || !!l.visitScheduledDate) &&
        l.status !== "VISITED" &&
        !l.visitActualDate
      );
    } else if (cat === "Visited") {
      return l.status === "VISITED" || !!l.visitActualDate;
    }
    return false;
  };

  const filtered = leads
    .filter((l) => {
      const matchesSearch =
        (l.name || "").toLowerCase().includes(search.toLowerCase()) ||
        (l.company || "").toLowerCase().includes(search.toLowerCase()) ||
        (l.phone || "").toLowerCase().includes(search.toLowerCase());

      const isInCategory = matchesCategory(l, activeCategory);

      const matchesStatus =
        statusFilters.length === 0 || statusFilters.includes(l.status || "ALL");

      const matchesSource =
        sourceFilters.length === 0 ||
        sourceFilters.includes(l.source || "General");

      const parseBudget = (b: string) => {
        if (!b || b === "Not Specified") return null;
        return parseInt(b.replace(/[^0-9]/g, "")) || null;
      };

      const leadBudget = parseBudget(l.budget || "");
      const min = budgetMin ? parseInt(budgetMin) : null;
      const max = budgetMax ? parseInt(budgetMax) : null;

      const matchesBudget =
        (budgetFilters.length === 0 ||
          budgetFilters.includes(l.budget || "Not Specified")) &&
        (min === null || (leadBudget !== null && leadBudget >= min)) &&
        (max === null || (leadBudget !== null && leadBudget <= max));

      const matchesProduct =
        productFilters.length === 0 ||
        (l.interestedProducts &&
          l.interestedProducts.some((p: string) => productFilters.includes(p)));

      let matchesFollowUp = true;
      if (followUpDateFilter) {
        if (!l.followUpDate) {
          matchesFollowUp = false;
        } else {
          const fDate = new Date(l.followUpDate);
          const filterDate = new Date(followUpDateFilter);

          matchesFollowUp =
            fDate.getDate() === filterDate.getDate() &&
            fDate.getMonth() === filterDate.getMonth() &&
            fDate.getFullYear() === filterDate.getFullYear();
        }
      }

      return (
        matchesSearch &&
        isInCategory &&
        matchesStatus &&
        matchesSource &&
        matchesBudget &&
        matchesProduct &&
        matchesFollowUp
      );
    })
    .sort((a, b) => {
      if (sortBest && (a.score ?? -1) !== (b.score ?? -1)) return (b.score ?? -1) - (a.score ?? -1);
      const dateA = new Date(a.createdAt).getTime();
      const dateB = new Date(b.createdAt).getTime();
      return dateB - dateA;
    });

  const parentRef = useRef<HTMLDivElement>(null);

  const virtualList = useMemo(() => {
    type VItem =
      | { type: "header"; date: string; count: number }
      | { type: "row"; lead: any };
    const items: VItem[] = [];
    // Best first has no day headings: the days would be mixed up.
    if (sortBest) return filtered.map((lead) => ({ type: "row", lead }) as VItem);
    const dateCounts: Record<string, number> = {};
    for (const l of filtered) {
      const d = l.indiamartQueryTime
        ? format(new Date(l.indiamartQueryTime), "d MMMM yyyy")
        : format(new Date(l.createdAt), "d MMMM yyyy");
      dateCounts[d] = (dateCounts[d] || 0) + 1;
    }
    let lastDate = "";
    for (const l of filtered) {
      const d = l.indiamartQueryTime
        ? format(new Date(l.indiamartQueryTime), "d MMMM yyyy")
        : format(new Date(l.createdAt), "d MMMM yyyy");
      if (d !== lastDate) {
        items.push({ type: "header", date: d, count: dateCounts[d] });
        lastDate = d;
      }
      items.push({ type: "row", lead: l });
    }
    return items;
  }, [filtered, sortBest]);

  const rowVirtualizer = useVirtualizer({
    count: virtualList.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (i) => (virtualList[i].type === "header" ? 38 : 57),
    overscan: 15,
  });

  const getUniqueValues = (field: string) => {
    const values = new Set<string>();
    leads.forEach((l) => {
      if (field === "interestedProducts") {
        l.interestedProducts?.forEach((p: string) => values.add(p));
      } else {
        const val =
          l[field] || (field === "budget" ? "Not Specified" : "General");
        values.add(val);
      }
    });
    return Array.from(values).sort();
  };

  const renderHeaderFilter = (
    field: string,
    options: string[],
    currentFilters: string[],
    setFilters: React.Dispatch<React.SetStateAction<string[]>>,
  ) => (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className={cn(
            "p-1 rounded-sm hover:bg-muted transition-colors",
            currentFilters.length > 0
              ? "text-white bg-white"
              : "text-white hover:text-secondary",
          )}
        >
          <Filter className="w-3 h-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-48 p-0" align="start">
        <Command>
          <CommandInput
            placeholder={`Search ${field}...`}
            className="h-8 text-xs"
          />
          <CommandList className="max-h-48 overflow-y-auto">
            <CommandEmpty>No results.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                onSelect={() => setFilters([])}
                className="text-xs italic text-black"
              >
                Clear All
              </CommandItem>
              {options.map((opt) => (
                <CommandItem
                  key={opt}
                  onSelect={() => {
                    setFilters((prev) =>
                      prev.includes(opt)
                        ? prev.filter((s) => s !== opt)
                        : [...prev, opt],
                    );
                  }}
                  className="text-xs"
                >
                  <div
                    className={cn(
                      "mr-2 flex h-3.5 w-3.5 items-center justify-center rounded-sm border border-primary",
                      currentFilters.includes(opt)
                        ? "bg-primary text-primary-foreground"
                        : "opacity-50 [&_svg]:invisible",
                    )}
                  >
                    <Check className="h-2.5 w-2.5" />
                  </div>
                  <span className="truncate">
                    {field === "status" ? getStatusLabel(opt) : opt}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );

  const renderBudgetRangeFilter = () => (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className={cn(
            "p-1 rounded-sm hover:bg-muted transition-colors",
            budgetMin || budgetMax
              ? "text-primary bg-primary/10"
              : "text-black/50 hover:text-primary",
          )}
        >
          <Filter className="w-3 h-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="w-60 p-4 z-50 bg-popover shadow-xl border border-border"
        align="start"
      >
        <div className="space-y-4">
          <h4 className="text-xs font-medium uppercase tracking-wider text-black">
            Budget Range
          </h4>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="min-budget" className="text-[10px] uppercase">
                Min
              </Label>
              <input
                id="min-budget"
                type="number"
                placeholder="0"
                className="w-full rounded-md border border-border bg-background px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-primary/20"
                value={budgetMin}
                onChange={(e) => setBudgetMin(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="max-budget" className="text-[10px] uppercase">
                Max
              </Label>
              <input
                id="max-budget"
                type="number"
                placeholder="Max"
                className="w-full rounded-md border border-border bg-background px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-primary/20"
                value={budgetMax}
                onChange={(e) => setBudgetMax(e.target.value)}
              />
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="w-full text-[10px] h-7"
            onClick={() => {
              setBudgetMin("");
              setBudgetMax("");
            }}
          >
            Clear Range
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );

  const renderFollowUpDateFilter = () => (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className={cn(
            "p-1 rounded-sm hover:bg-muted transition-colors",
            followUpDateFilter
              ? "text-primary bg-primary/10"
              : "text-black/50 hover:text-primary",
          )}
        >
          <Filter className="w-3 h-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="w-auto p-0 z-50 bg-popover shadow-xl border border-border"
        align="end"
      >
        <div className="p-3 border-b border-border bg-muted/50 rounded-t-lg">
          <h4 className="text-xs font-medium uppercase tracking-wider text-black">
            Select Follow-up Date
          </h4>
        </div>
        <div className="p-1 bg-popover">
          <Calendar
            initialFocus
            mode="single"
            selected={followUpDateFilter}
            onSelect={setFollowUpDateFilter}
            className="p-3"
          />
        </div>
        <div className="p-3 border-t border-border flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            className="text-[10px] h-7"
            onClick={() => setFollowUpDateFilter(undefined)}
          >
            Clear Date
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );

  const STATIC_COLUMNS: { id: string; label: string; alwaysOn?: boolean }[] = [
    { id: "name", label: "Name", alwaysOn: true },
    { id: "source", label: "Source" },
    { id: "adPlatform", label: "Ad Platform (FB/IG)" },
    { id: "inquiryDate", label: "Inquiry Date" },
    { id: "createdAt", label: "Created At" },
    { id: "phone", label: "Phone" },
    { id: "email", label: "Email" },
    { id: "website", label: "Website" },
    { id: "city", label: "City" },
    { id: "state", label: "State" },
    { id: "pageName", label: "Facebook Page" },
    { id: "campaign", label: "Ad Name" },
    { id: "campaignName", label: "Campaign Name" },
    { id: "adsetName", label: "Ad Set Name" },
    { id: "formName", label: "Lead Form" },
    { id: "budget", label: "Budget" },
    { id: "product", label: "Interested" },
    { id: "remarks", label: "Remarks" },
    { id: "status", label: "Status", alwaysOn: true },
    { id: "assigned", label: "Assigned" },
    { id: "followup", label: "Follow-up" },
    { id: "visitScheduled", label: "Visit Scheduled" },
    { id: "visitActual", label: "Visit Completed" },
  ];

  const titleCase = (s: string) =>
    s
      .replace(/_/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();

  const customColumns = useMemo(() => {
    const keys = new Set<string>();
    leads.forEach((l) => {
      const cf = l.customFields;
      if (cf && typeof cf === "object") {
        Object.keys(cf).forEach((k) => keys.add(k));
      }
    });
    return Array.from(keys).map((k) => ({
      id: `custom:${k}`,
      label: titleCase(k),
      alwaysOn: false as boolean | undefined,
    }));
  }, [leads]);

  const ALL_COLUMNS = useMemo(
    () => [...STATIC_COLUMNS, ...customColumns],
    [customColumns],
  );

  const [visibleCols, setVisibleCols] = useState<Record<string, boolean>>(
    () => {
      try {
        const stored = localStorage.getItem("leadsTableColumns");
        if (stored) return JSON.parse(stored);
      } catch {}
      return {};
    },
  );

  useEffect(() => {
    leadsAPI
      .getColumnPreferences()
      .then((res) => {
        if (res.data && Object.keys(res.data).length > 0) {
          setVisibleCols(res.data);
          try {
            localStorage.setItem("leadsTableColumns", JSON.stringify(res.data));
          } catch {}
        }
      })
      .catch(() => {});
  }, []);

  const isColVisible = (id: string) => visibleCols[id] !== false;
  const toggleCol = (id: string) => {
    setVisibleCols((prev) => {
      const next = { ...prev, [id]: !isColVisible(id) };
      try {
        localStorage.setItem("leadsTableColumns", JSON.stringify(next));
      } catch {}
      leadsAPI.updateColumnPreferences(next).catch(() => {});
      return next;
    });
  };

  const showAssignedCol =
    isColVisible("assigned") && currentUser?.role !== "sales_executive";
  const visibleColumnCount =
    ALL_COLUMNS.filter(
      (c) => isColVisible(c.id) && (c.id !== "assigned" || showAssignedCol),
    ).length || 1;

  const renderViewMenu = () => (
    <Popover>
      <PopoverTrigger asChild>
        <button
          title="Columns & saved views"
          className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium uppercase tracking-widest border-2 border-black bg-white text-black hover:bg-[#FFDE00] transition-colors whitespace-nowrap"
        >
          <Bookmark className="w-3.5 h-3.5" /> View
          {activeSavedViewId && (
            <span className="w-1.5 h-1.5 rounded-full bg-[#024BAB]" />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-2" align="end">
        <p className="text-[10px] font-medium uppercase tracking-widest text-black px-2 pb-1">
          Saved views
        </p>
        <div className="max-h-32 overflow-y-auto space-y-0.5 mb-2">
          {savedViews.length === 0 && (
            <p className="text-xs text-black/50 px-2 py-1">
              No saved views yet.
            </p>
          )}
          {savedViews.map((v) => (
            <div
              key={v._id}
              className={cn(
                "flex items-center justify-between gap-2 px-2 py-1.5 text-xs cursor-pointer hover:bg-muted",
                activeSavedViewId === v._id && "bg-[#024BAB]/10 font-medium",
              )}
              onClick={() => applySavedView(v)}
            >
              <span className="truncate">{v.name}</span>
              <Trash2
                className="w-3 h-3 text-red-600 hover:text-red-800 shrink-0"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteView(v._id);
                }}
              />
            </div>
          ))}
        </div>
        <div className="flex gap-1.5 px-1 pb-2 border-b border-border">
          <Input
            value={newViewName}
            onChange={(e) => setNewViewName(e.target.value)}
            placeholder="Save current filters as…"
            className="h-8 text-xs"
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSaveView();
            }}
          />
          <Button
            size="sm"
            className="h-8 px-2"
            onClick={handleSaveView}
            disabled={savingView || !newViewName.trim()}
            title="Save view"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
          </Button>
        </div>
        {viewMode === "table" && (
          <>
            <p className="text-[10px] font-medium uppercase tracking-widest text-black px-2 pt-2 pb-1">
              Columns{" "}
              <span className="text-black/50 normal-case tracking-normal">
                · saved for your team
              </span>
            </p>
            <div className="max-h-60 overflow-y-auto space-y-0.5">
              {ALL_COLUMNS.map((col) => (
                <label
                  key={col.id}
                  className={cn(
                    "flex items-center gap-2 px-2 py-1.5 rounded-sm text-xs",
                    col.alwaysOn
                      ? "opacity-50 cursor-not-allowed"
                      : "cursor-pointer hover:bg-muted",
                  )}
                >
                  <Checkbox
                    checked={isColVisible(col.id)}
                    disabled={col.alwaysOn}
                    onCheckedChange={() => toggleCol(col.id)}
                  />
                  <span>{col.label}</span>
                </label>
              ))}
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );

  const lead =
    fullLead &&
    (fullLead._id === selectedLeadId || fullLead.id === selectedLeadId)
      ? fullLead
      : selectedLeadId
        ? leads.find((l) => (l._id || l.id) === selectedLeadId)
        : null;

  const handleUpdateStatus = async (
    newStatus: string,
    remarks?: string,
    date?: Date,
  ) => {
    if (!lead) return;

    const dateRequiredStatuses = [
      "FOLLOWUP 1",
      "FOLLOW UP 2",
      "FOLLOW UP 3",
      "FOLLOW UP 4",
      "FOLLOW UP 5",
      "REMINDER",
      "VISITING",
      "VISITED",
    ];

    if (!isStatusModalOpen) {
      setPendingStatus(newStatus);
      setRemarksInput(lead.remarks || "");
      setBudgetInput(lead.budget || "");
      loadQualification(lead);
      setSelectedProducts(lead.interestedProducts || []);
      setSelectedDate(
        lead.followUpDate
          ? new Date(lead.followUpDate)
          : (() => {
              const d = new Date();
              const days =
                getCustomLeadStatusMeta()[newStatus]?.autoFollowUpDays;
              if (days) d.setDate(d.getDate() + days);
              return d;
            })(),
      );
      setSelectedTime(
        lead.followUpDate
          ? format(new Date(lead.followUpDate), "HH:mm")
          : "12:00",
      );
      setIsStatusModalOpen(true);
      return;
    }

    try {
      setConverting(true);
      const qualification = {
        expectedValue: Number(expectedValueInput) || 0,
        purchaseTimeline: timelineInput,
        decisionMaker: decisionMakerInput.trim(),
        paymentMode: paymentModeInput,
      };
      if (newStatus === "WON") {
        // Keep the order value on the lead: Targets and Insights read it for won orders.
        await leadsAPI.update(lead._id || lead.id, qualification);
        await handleConvertToClient(remarksInput);
        setIsStatusModalOpen(false);
        setPendingStatus(null);
        return;
      }
      const updateData: any = {
        status: newStatus,
        remarks: remarksInput !== undefined ? remarksInput : lead.remarks,
        budget: budgetInput !== undefined ? budgetInput : lead.budget,
        interestedProducts: selectedProducts,
        ...qualification,
        ...(newStatus === "DROP" && {
          lostReason: lostReasonInput,
          competitor: competitorInput.trim(),
        }),
      };

      if (!["DROP", "WON"].includes(newStatus)) {
        updateData.followUpDate = date;
      }

      await leadsAPI.update(lead._id || lead.id, updateData);
      notify.success(
        "Status Updated",
        `Lead status changed to ${newStatus}${date ? ` for ${format(date, "PPP")}` : ""}`,
      );
      fetchLeads();
      if (selectedLeadId) fetchFullLead(selectedLeadId);
      setIsStatusModalOpen(false);
      setPendingStatus(null);

      const newCat = getCategoryByStatus(newStatus);
      if (newCat !== activeCategory) {
        setSelectedLeadId(null);
      }
    } catch (error: any) {
      notify.error("Error Updating Status", error.message);
    } finally {
      setConverting(false);
    }
  };

  // Kanban drag & drop: dropping a card on another column opens the normal status dialog (remarks / follow-up date)
  // for that column's first status. The server still enforces its own transition rules.
  const handleKanbanDrop = (leadId: string, cat: string) => {
    const l = leads.find((x) => String(x._id || x.id) === leadId);
    const target = categories[cat]?.[0];
    if (!l || !target || getCategoryByStatus(l.status || "ALL") === cat) return;
    setSelectedLeadId(leadId);
    setPendingStatus(target);
    setRemarksInput(l.remarks || "");
    setBudgetInput(l.budget || "");
    loadQualification(l);
    setSelectedProducts(l.interestedProducts || []);
    setSelectedDate(l.followUpDate ? new Date(l.followUpDate) : new Date());
    setSelectedTime(
      l.followUpDate ? format(new Date(l.followUpDate), "HH:mm") : "12:00",
    );
    setIsStatusModalOpen(true);
  };

  const handleCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLead.name.trim()) {
      notify.error("Name is required");
      return;
    }
    if (!newLead.company.trim()) {
      notify.error("Company is required");
      return;
    }
    if (!newLead.phone.trim()) {
      notify.error("Phone is required");
      return;
    }
    if (!/^[6-9]\d{9}$/.test(newLead.phone)) {
      notify.error(
        "Invalid Phone",
        "Enter a valid 10-digit Indian mobile number.",
      );
      return;
    }
    if (newLead.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newLead.email)) {
      notify.error("Invalid Email", "Please enter a valid email address.");
      return;
    }
    if (!newLead.requirement.trim()) {
      notify.error("Requirement is required");
      return;
    }

    try {
      setAddLeadLoading(true);
      const res = await leadsAPI.create(newLead).catch((e) => {
        if (e.status === 409 && window.confirm(`${e.message}\n\nAdd it again anyway?`))
          return leadsAPI.create({ ...newLead, allowDuplicate: true });
        throw e;
      });
      if (res.success) {
        notify.success(
          "Lead Created",
          `${newLead.name} from ${newLead.company} has been added successfully.`,
        );
        setIsAddModalOpen(false);
        setNewLead({
          name: "",
          company: "",
          phone: "",
          email: "",
          website: "",
          requirement: "",
          budget: "",
          source: "Manual",
          status: "ALL",
          assignedTo:
            currentUser?._id || (allUsers.length > 0 ? allUsers[0]._id : ""),
          interestedProducts: [],
          location: "",
          state: "",
        });
        fetchLeads();
      }
    } catch (error: any) {
      notify.error("Error Creating Lead", error.message);
    } finally {
      setAddLeadLoading(false);
    }
  };

  const handleAddProduct = async () => {
    if (!newProductName.trim()) return;
    try {
      setIsAddingProduct(true);
      const res = await productsAPI.create({
        name: newProductName,
        category: "Machines",
        price: 0,
        description: "Added from lead remarks",
      });

      if (res.success) {
        setAllProducts((prev) => [...prev, res.data]);
        setSelectedProducts((prev) => [...prev, res.data.name]);
        setNewProductName("");
        notify.success(
          "Product Added",
          `${newProductName} has been added to the database.`,
        );
      }
    } catch (error: any) {
      notify.error("Error Adding Product", error.message);
    } finally {
      setIsAddingProduct(false);
    }
  };

  const toggleProductSelection = (productName: string) => {
    setSelectedProducts((prev) =>
      prev.includes(productName)
        ? prev.filter((p) => p !== productName)
        : [...prev, productName],
    );
  };

  const handleConvertToClient = async (remarks?: string) => {
    if (!lead) return;
    try {
      setConverting(true);
      const res = await leadsAPI.convertToClient(lead._id || lead.id, {
        address: "Not Provided",
        businessType: "Not Specified",
        remarks: remarks || remarksInput,
      });
      if (res.success) {
        notify.success(
          "Lead Converted",
          "Lead has been converted to a Client successfully!",
        );
        fetchLeads();
        setSelectedLeadId(null);
      }
    } catch (error: any) {
      notify.error("Conversion Failed", error.message);
    } finally {
      setConverting(false);
    }
  };

  const noPickupAction = () => {
    if (!lead) return;
    const current = lead.status || "ALL";
    if (current === "ALL") handleUpdateStatus("FOLLOWUP 1");
    else if (current === "FOLLOWUP 1" || current === "FOLLOW UP 1")
      handleUpdateStatus("FOLLOW UP 2");
    else if (current === "FOLLOW UP 2") handleUpdateStatus("FOLLOW UP 3");
    else if (current === "FOLLOW UP 3") handleUpdateStatus("FOLLOW UP 4");
    else if (current === "FOLLOW UP 4") handleUpdateStatus("FOLLOW UP 5");
    else if (current === "FOLLOW UP 5") handleUpdateStatus("DROP");
    else handleUpdateStatus("FOLLOWUP 1");
  };

  return (
    <AppLayout title="Leads">
      {}
      <div className="flex flex-col gap-2 mb-4 animate-fade-in">
        {}
        <div className="flex flex-wrap items-center gap-2 w-full">
          {}
          <div className="contents">
            {currentUser?.role !== "sales_executive" && (
              <Dialog
                open={isAssignModalOpen}
                onOpenChange={(open) => {
                  setIsAssignModalOpen(open);
                  if (open) fetchSalesExecs();
                }}
              >
                <DialogContent className="sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle>Lead Assignment Settings</DialogTitle>
                  </DialogHeader>
                  <div className="py-4 space-y-4">
                    <p className="text-sm text-black">
                      Select the sales executives who should receive leads from
                      IndiaMART. If none are selected, leads will be assigned
                      randomly among all active executives.
                    </p>

                    {loadingExecs ? (
                      <div className="flex justify-center py-8">
                        <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-60 overflow-y-auto pr-2">
                        {salesExecs.map((exec) => (
                          <div
                            key={exec._id}
                            className="flex items-center space-x-3 p-2 rounded-md hover:bg-muted/50 transition-colors"
                          >
                            <Checkbox
                              id={`exec-${exec._id}`}
                              checked={selectedExecIds.includes(exec._id)}
                              onCheckedChange={() =>
                                toggleExecSelection(exec._id)
                              }
                            />
                            <Label
                              htmlFor={`exec-${exec._id}`}
                              className="flex-1 cursor-pointer font-medium"
                            >
                              {exec.name}
                              <span className="block text-[10px] text-black font-normal">
                                {exec.email}
                              </span>
                            </Label>
                          </div>
                        ))}
                        {salesExecs.length === 0 && (
                          <p className="text-center py-4 text-xs text-black italic">
                            No active sales executives found.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  <DialogFooter className="flex gap-2 sm:justify-end">
                    <Button
                      variant="ghost"
                      onClick={() => setIsAssignModalOpen(false)}
                      disabled={savingAssignees}
                    >
                      Cancel
                    </Button>
                    <Button
                      className="bg-blue-600 hover:bg-blue-700 text-white"
                      onClick={handleUpdateAutoAssign}
                      disabled={savingAssignees}
                    >
                      {savingAssignees ? "Saving..." : "Save Settings"}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-1.5 px-3 py-2 bg-white text-green-600 font-medium uppercase text-xs tracking-widest border-2 border-black whitespace-nowrap">
                  {fbSyncing ||
                  syncing ||
                  tiSyncing ||
                  jdSyncing ||
                  linkedinSyncing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  Add Lead
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="border-2 border-black"
              >
                <DropdownMenuItem
                  className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer text-green-700"
                  onSelect={() => setIsAddModalOpen(true)}
                >
                  <Plus className="w-3.5 h-3.5" /> Add manually
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer text-emerald-700"
                  onSelect={() => setImportModalOpen(true)}
                >
                  <FileText className="w-3.5 h-3.5" /> Import Excel / CSV
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <p className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Sync leads from
                </p>
                {fbConnected && (
                  <DropdownMenuItem
                    className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer text-[#1877F2]"
                    disabled={fbSyncing}
                    onSelect={() => setFbSyncModalOpen(true)}
                  >
                    <img
                      src={metaLogo}
                      alt=""
                      className="w-4 h-4 object-contain"
                    />
                    {fbSyncing ? "Syncing Meta..." : "Sync Meta"}
                  </DropdownMenuItem>
                )}
                {syncStatus !== null && (
                  <>
                    <DropdownMenuItem
                      id="indiamart-sync-btn"
                      className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer text-[#E07B39]"
                      disabled={syncing}
                      onSelect={() => setSyncModalOpen(true)}
                    >
                      <img
                        src={imLogo}
                        alt=""
                        className="w-4 h-4 object-contain"
                      />
                      {syncing ? "Syncing IndiaMART..." : "Sync IndiaMART"}
                    </DropdownMenuItem>
                    {/* <DropdownMenuItem className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer text-[#E07B39]/80 pl-8" onSelect={() => setSyncPanelOpen(!syncPanelOpen)}>
                      {syncPanelOpen ? "Hide" : "Show"} IndiaMART sync details
                    </DropdownMenuItem> */}
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer text-[#22C55E]"
                  disabled={tiSyncing}
                  onSelect={() => handleTradeindiaSyncAttempt()}
                >
                  <img src={tiLogo} alt="" className="w-4 h-4 object-contain" />
                  {tiSyncing ? "Syncing TradeIndia..." : "Sync TradeIndia"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer text-[#EF4444]"
                  disabled={jdSyncing}
                  onSelect={() => handleJustdialSyncAttempt()}
                >
                  <img src={jdLogo} alt="" className="w-4 h-4 object-contain" />
                  {jdSyncing ? "Checking Justdial..." : "Justdial Status"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer text-[#0A66C2]"
                  disabled={linkedinSyncing}
                  onSelect={() => handleLinkedinSync()}
                >
                  <img
                    src={linkedinLogo}
                    alt=""
                    className="w-4 h-4 object-contain"
                  />
                  {linkedinSyncing ? "Syncing LinkedIn..." : "Sync LinkedIn"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <button
              onClick={() => setSortBest((v) => !v)}
              title="Put the leads most worth calling first"
              className={cn(
                "px-3 py-2 font-medium uppercase text-xs tracking-widest border-2 border-black whitespace-nowrap",
                sortBest ? "bg-[#024BAB] text-white" : "bg-white text-black",
              )}
            >
              Best first
            </button>
            {selectedLeadIds.length > 0 && (
              <button
                onClick={() => setBulkDeleteOpen(true)}
                title="Move the selected leads to Trash"
                className="flex items-center gap-1.5 px-3 py-2 bg-red-600 text-white font-medium uppercase text-xs tracking-widest border-2 border-black whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete ({selectedLeadIds.length})
              </button>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  title="More"
                  className="flex items-center justify-center w-9 h-9 bg-white text-black border-2 border-black"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="border-2 border-black"
              >
                {currentUser?.role !== "sales_executive" && (
                  <>
                    <DropdownMenuItem
                      className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer"
                      onSelect={() => {
                        setIsAssignModalOpen(true);
                        fetchSalesExecs();
                      }}
                    >
                      <UserCheck className="w-3.5 h-3.5" /> Assign Lead
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <p className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Export
                </p>
                <DropdownMenuItem
                  className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer text-blue-700"
                  onSelect={() =>
                    openExport("Export All Leads", leads, "all-leads")
                  }
                >
                  <FileText className="w-3.5 h-3.5" /> Export all (
                  {leads.length})
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer text-blue-700"
                  onSelect={() =>
                    openExport("Export Current View", filtered, "leads")
                  }
                >
                  <FileText className="w-3.5 h-3.5" /> Export current view (
                  {filtered.length})
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer text-blue-700"
                  onSelect={() =>
                    openExport(
                      "Export Pending Contact",
                      leads.filter((l) => l.status === "PENDING CONTACT"),
                      "pending-contact",
                    )
                  }
                >
                  <FileText className="w-3.5 h-3.5" /> Export pending contact
                </DropdownMenuItem>
                {selectedLeadIds.length > 0 && (
                  <DropdownMenuItem
                    className="gap-2 text-xs font-medium uppercase tracking-wider cursor-pointer text-blue-700"
                    onSelect={() =>
                      openExport(
                        "Export Selected Leads",
                        leads.filter((l) =>
                          selectedLeadIds.includes(l._id || l.id),
                        ),
                        "selected-leads",
                      )
                    }
                  >
                    <FileText className="w-3.5 h-3.5" /> Export selected (
                    {selectedLeadIds.length})
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {}
          <div className="contents">
            <div
              className={cn("flex items-center border-2 border-black ml-auto")}
            >
              <button
                onClick={() => setViewMode("table")}
                title="Table view"
                className={cn(
                  "flex items-center gap-1.5 px-3 py-2 text-xs font-medium uppercase tracking-widest border-r-2 border-black transition-colors",
                  viewMode === "table"
                    ? "bg-[#024BAB] text-white"
                    : "bg-white text-black hover:bg-[#FFDE00]",
                )}
              >
                <List className="w-3.5 h-3.5" />{" "}
                <span className="hidden xl:inline">Table</span>
              </button>
              <button
                onClick={() => {
                  setViewMode("kanban");
                  setSelectedLeadId(null);
                }}
                title="Kanban view"
                className={cn(
                  "flex items-center gap-1.5 px-3 py-2 text-xs font-medium uppercase tracking-widest transition-colors",
                  viewMode === "kanban"
                    ? "bg-[#024BAB] text-white"
                    : "bg-white text-black hover:bg-[#FFDE00]",
                )}
              >
                <LayoutGrid className="w-3.5 h-3.5" />{" "}
                <span className="hidden xl:inline">Kanban</span>
              </button>
            </div>

            {renderViewMenu()}

            {(startDate ||
              endDate ||
              search ||
              statusFilters.length > 0 ||
              sourceFilters.length > 0 ||
              budgetFilters.length > 0 ||
              productFilters.length > 0 ||
              followUpDateFilter) && (
              <button
                onClick={() => {
                  setStartDate("");
                  setEndDate("");
                  setSearch("");
                  setStatusFilters([]);
                  setSourceFilters([]);
                  setBudgetFilters([]);
                  setProductFilters([]);
                  setBudgetMin("");
                  setBudgetMax("");
                  setFollowUpDateFilter(undefined);
                  setActiveSavedViewId("");
                }}
                className="flex items-center gap-1 px-3 py-2 bg-white text-black font-medium uppercase text-xs tracking-widest border-2 border-black hover:shadow-none hover:translate-x-[2px] hover:translate-y-[2px] transition-all whitespace-nowrap"
              >
                <X className="w-3 h-3" /> Reset All
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex w-full overflow-x-auto border-2 border-black">
            {Object.keys(categories).map((cat) => (
              <button
                key={cat}
                onClick={() => {
                  setActiveCategory(cat);
                  setSelectedLeadId(null);
                }}
                className={cn(
                  "flex-1 justify-center px-4 py-2.5 text-xs font-medium uppercase tracking-widest whitespace-nowrap transition-all flex items-center gap-2 border-r-2 border-black last:border-r-0",
                  activeCategory === cat
                    ? "bg-[#024BAB] text-white"
                    : "bg-white text-black hover:bg-[#FFDE00] hover:text-black",
                )}
              >
                {cat}
                <span
                  className={cn(
                    "text-[10px] font-medium px-1.5 py-0.5 border border-black rounded-full min-w-[20px] text-center",
                    activeCategory === cat
                      ? "bg-[#FFDE00] text-black"
                      : "bg-black text-white",
                  )}
                >
                  {leads.filter((l) => matchesCategory(l, cat)).length}
                </span>
              </button>
            ))}
          </div>

          {}
        </div>

        {}

        {}
        {syncPanelOpen && syncStatus && (
          <div className="border-2 border-black shadow-[4px_4px_0px_#000] bg-orange-50 animate-fade-in">
            <div className="flex items-center gap-2 px-4 py-3 border-b-2 border-black bg-orange-400">
              <Zap className="w-4 h-4 text-black" />
              <h4 className="text-xs font-medium uppercase tracking-widest text-black">
                IndiaMART Integration Status
              </h4>
              <span
                className={cn(
                  "text-[10px] font-medium px-2 py-0.5 border-2 border-black ml-auto",
                  syncStatus.apiKeyConfigured
                    ? "bg-green-400 text-black"
                    : "bg-red-400 text-black",
                )}
              >
                {syncStatus.apiKeyConfigured
                  ? "API Key Active"
                  : "API Key Missing"}
              </span>
            </div>
            <div className="p-4 grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
              <div className="bg-white border-2 border-black p-3">
                <p className="text-[10px] font-medium uppercase tracking-widest text-black">
                  Total IM Leads
                </p>
                <p className="text-2xl font-medium text-orange-600">
                  {syncStatus.totalIndiamartLeads || 0}
                </p>
              </div>
              <div className="bg-white border-2 border-black p-3">
                <p className="text-[10px] font-medium uppercase tracking-widest text-black">
                  Last 7 Days
                </p>
                <p className="text-2xl font-medium text-orange-500">
                  {syncStatus.last7DaysLeads || 0}
                </p>
              </div>
              {lastSyncResult && (
                <>
                  <div className="bg-green-400 border-2 border-black p-3">
                    <p className="text-[10px] font-medium uppercase tracking-widest text-black">
                      Last Sync: New
                    </p>
                    <p className="text-2xl font-medium text-black">
                      {lastSyncResult.created || 0}
                    </p>
                  </div>
                  <div className="bg-white border-2 border-black p-3">
                    <p className="text-[10px] font-medium uppercase tracking-widest text-black">
                      Last Sync: Skipped
                    </p>
                    <p className="text-2xl font-medium text-gray-500">
                      {lastSyncResult.skipped || 0}
                    </p>
                  </div>
                </>
              )}
            </div>
            {syncStatus.recentSyncs?.length > 0 && (
              <div className="px-4 pb-4">
                <p className="text-[10px] font-medium uppercase tracking-widest text-black mb-2">
                  Recent Syncs
                </p>
                <div className="space-y-1 max-h-40 overflow-y-auto border-2 border-black">
                  {syncStatus.recentSyncs.map((log: any, i: number) => (
                    <div
                      key={i}
                      className="flex items-center justify-between bg-white px-3 py-2 text-xs border-b-2 border-black last:border-b-0"
                    >
                      <span className="font-medium text-black">
                        {new Date(log.timestamp).toLocaleString("en-IN", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </span>
                      <span className="font-medium text-green-700">
                        +{log.created} new
                      </span>
                      <span className="font-medium text-black">
                        {log.skipped} skipped
                      </span>
                      <span
                        className={cn(
                          "font-medium",
                          log.errors?.length > 0
                            ? "text-red-600"
                            : "text-gray-400",
                        )}
                      >
                        {log.errors?.length > 0
                          ? `${log.errors.length} err`
                          : "✓"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <p className="text-[10px] font-medium text-black/50 px-4 pb-3">
              Auto-sync runs every 5 minutes. Click "Sync IndiaMART" to fetch
              immediately.
            </p>
          </div>
        )}
      </div>

      {}
      {viewMode === "kanban" && (
        <div className="overflow-x-auto pb-4">
          <div className="flex gap-4 min-w-max">
            {Object.entries({
              "New Lead": { bg: "bg-white", accent: "bg-primary" },
              "Discussion/Requirement": {
                bg: "bg-white",
                accent: "bg-primary",
              },
              Quotation: { bg: "bg-white", accent: "bg-primary" },
              "Visit Scheduled": { bg: "bg-white", accent: "bg-primary" },
              Visited: { bg: "bg-white", accent: "bg-primary" },
              Client: { bg: "bg-green-50", accent: "bg-green-600" },
              Dropped: { bg: "bg-red-50", accent: "bg-red-600" },
            } as Record<string, { bg: string; accent: string }>).map(
              ([cat, style]) => {
                const colLeads = filtered.filter((l) =>
                  matchesCategory(l, cat),
                );
                return (
                  <div
                    key={cat}
                    className="w-72 shrink-0 border-2 border-black shadow-[4px_4px_0px_#000]"
                  >
                    {}
                    <div
                      className={cn(
                        "flex items-center justify-between px-3 py-2.5 border-b-2 border-black",
                        style.accent,
                      )}
                    >
                      <span className="text-xs font-medium uppercase tracking-widest text-white">
                        {cat}
                      </span>
                      <span className="text-[10px] font-medium bg-white text-black px-1.5 py-0.5 border border-black min-w-[20px] text-center">
                        {colLeads.length}
                      </span>
                    </div>

                    {}
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragOverCat !== cat) setDragOverCat(cat);
                      }}
                      onDragLeave={() => setDragOverCat(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragOverCat(null);
                        handleKanbanDrop(
                          e.dataTransfer.getData("text/plain"),
                          cat,
                        );
                      }}
                      className={cn(
                        "p-2 space-y-2 min-h-[400px] max-h-[calc(100vh-340px)] overflow-y-auto transition-colors",
                        style.bg,
                        dragOverCat === cat &&
                          "ring-4 ring-inset ring-[#024BAB]",
                      )}
                    >
                      {loading ? (
                        <div className="flex justify-center pt-8">
                          <Loader2 className="w-5 h-5 animate-spin text-[#024BAB]" />
                        </div>
                      ) : colLeads.length === 0 ? (
                        <div className="text-center pt-10 text-[10px] font-medium uppercase tracking-widest text-black/30">
                          No leads
                        </div>
                      ) : (
                        colLeads.map((l) => (
                          <div
                            key={l._id || l.id}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData(
                                "text/plain",
                                String(l._id || l.id),
                              );
                              e.dataTransfer.effectAllowed = "move";
                            }}
                            onDragEnd={() => setDragOverCat(null)}
                            onClick={() => {
                              setSelectedLeadId(l._id || l.id);
                              setViewMode("table");
                              setActiveCategory(cat);
                            }}
                            className={cn(
                              "bg-white border-2 border-black p-3 cursor-grab active:cursor-grabbing transition-all hover hover:-translate-x-0.5 hover:-translate-y-0.5",
                              selectedLeadId === (l._id || l.id) &&
                                "ring-2 ring-[#024BAB]",
                            )}
                          >
                            {}
                            {l.contactTag && (
                              <div className="flex justify-end mb-1.5">
                                <span
                                  className="inline-flex items-center gap-0.5 text-[9px] font-medium px-1.5 py-0.5 border border-black uppercase"
                                  style={{
                                    backgroundColor: getContactTagStyle(l.contactTag).bg,
                                    color: getContactTagStyle(l.contactTag).text,
                                  }}
                                >
                                  {l.contactTag === "HOT" && (
                                    <Flame className="w-2.5 h-2.5" />
                                  )}
                                  {l.contactTag === "WARM" && (
                                    <Thermometer className="w-2.5 h-2.5" />
                                  )}
                                  {l.contactTag === "COLD" && (
                                    <Snowflake className="w-2.5 h-2.5" />
                                  )}
                                  {l.contactTag}
                                </span>
                              </div>
                            )}
                            <p className="font-medium text-black text-sm leading-tight">
                              {l.name}
                            </p>
                            <p className="text-[10px] text-black/60 font-medium mt-0.5 truncate">
                              {l.company}
                            </p>
                            {l.phone && (
                              <p className="text-[10px] text-black/50 mt-1">
                                {l.phone}
                              </p>
                            )}
                            <div className="flex items-center justify-between mt-2 pt-2 border-t border-black/10">
                              <SourceBadge source={l.source} size="sm" />
                              <span
                                className={cn(
                                  "text-[9px] font-medium px-1.5 py-0.5 border border-black uppercase",
                                  getStatusColorClasses(l.status) ||
                                    "bg-gray-100 text-black border-transparent",
                                )}
                              >
                                {getStatusLabel(l.status) || "—"}
                              </span>
                            </div>
                            {l.assignedTo?.name && (
                              <p className="text-[9px] text-black/40 font-medium mt-1.5 truncate">
                                → {l.assignedTo.name}
                              </p>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                );
              },
            )}
          </div>
        </div>
      )}

      {}
      {selectedLeadIds.length > 0 && (
        <BulkLeadBar
          ids={selectedLeadIds}
          users={currentUser?.role === "sales_executive" ? [] : allUsers}
          onClear={() => setSelectedLeadIds([])}
          onDone={() => {
            setSelectedLeadIds([]);
            fetchLeads();
          }}
        />
      )}
      {viewMode === "table" && (
        <div className="flex flex-col xl:flex-row gap-5 items-start">
          {}
          <div
            className="flex-1 bg-white border-2 border-black overflow-hidden animate-fade-in min-h-[500px]"
            style={{ animationDelay: "100ms" }}
          >
            <div
              ref={parentRef}
              className="overflow-x-auto overflow-y-auto relative"
              style={{
                maxHeight: "calc(100vh - 250px)",
                overflowAnchor: "none",
              }}
            >
              <table className="w-full text-sm border-collapse">
                <thead className="sticky top-0 z-20">
                  <tr className="border-b-2 border-black bg-[#024BAB]">
                    <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest min-w-[260px]">
                      <div className="flex items-center gap-2.5">
                        <Checkbox
                          aria-label="Select all leads"
                          className="border-white data-[state=checked]:bg-white data-[state=checked]:text-black"
                          checked={
                            filtered.length > 0 &&
                            filtered.every((x) =>
                              selectedLeadIds.includes(x._id || x.id),
                            )
                          }
                          onCheckedChange={(c) =>
                            setSelectedLeadIds(
                              c ? filtered.map((x) => x._id || x.id) : [],
                            )
                          }
                        />
                        <span className="block whitespace-nowrap leading-tight">
                          Name
                        </span>
                      </div>
                    </th>
                    {isColVisible("source") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest group">
                        <div className="flex items-center gap-1">
                          <span className="block whitespace-nowrap leading-tight">
                            Source
                          </span>
                          {renderHeaderFilter(
                            "source",
                            [
                              "IndiaMART",
                              "TradeIndia",
                              "Justdial",
                              "Facebook",
                              "Instagram",
                              "Meta",
                              "LinkedIn",
                              "Website",
                              "Manual",
                            ],
                            sourceFilters,
                            setSourceFilters,
                          )}
                        </div>
                      </th>
                    )}
                    {isColVisible("adPlatform") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span
                          className="block line-clamp-2 leading-tight"
                          style={{ minWidth: 113 }}
                        >
                          Ad Platform
                        </span>
                      </th>
                    )}
                    {isColVisible("inquiryDate") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span
                          className="block line-clamp-2 leading-tight"
                          style={{ minWidth: 113 }}
                        >
                          Inquiry Date
                        </span>
                      </th>
                    )}
                    {isColVisible("createdAt") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span className="block whitespace-nowrap leading-tight">
                          Created At
                        </span>
                      </th>
                    )}
                    {isColVisible("phone") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span className="block whitespace-nowrap leading-tight">
                          Phone
                        </span>
                      </th>
                    )}
                    {isColVisible("email") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span className="block whitespace-nowrap leading-tight">
                          Email
                        </span>
                      </th>
                    )}
                    {isColVisible("website") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span className="block whitespace-nowrap leading-tight">
                          Website
                        </span>
                      </th>
                    )}
                    {isColVisible("city") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span className="block whitespace-nowrap leading-tight">
                          City
                        </span>
                      </th>
                    )}
                    {isColVisible("state") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span className="block whitespace-nowrap leading-tight">
                          State
                        </span>
                      </th>
                    )}
                    {isColVisible("pageName") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span
                          className="block line-clamp-2 leading-tight"
                          style={{ minWidth: 124 }}
                        >
                          Facebook Page
                        </span>
                      </th>
                    )}
                    {isColVisible("campaign") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span className="block whitespace-nowrap leading-tight">
                          Ad Name
                        </span>
                      </th>
                    )}
                    {isColVisible("campaignName") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span
                          className="block line-clamp-2 leading-tight"
                          style={{ minWidth: 124 }}
                        >
                          Campaign Name
                        </span>
                      </th>
                    )}
                    {isColVisible("adsetName") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span
                          className="block line-clamp-2 leading-tight"
                          style={{ minWidth: 113 }}
                        >
                          Ad Set Name
                        </span>
                      </th>
                    )}
                    {isColVisible("formName") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span className="block whitespace-nowrap leading-tight">
                          Lead Form
                        </span>
                      </th>
                    )}
                    {isColVisible("budget") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <div className="flex items-center gap-1">
                          <span className="block whitespace-nowrap leading-tight">
                            Budget
                          </span>
                          {renderBudgetRangeFilter()}
                        </div>
                      </th>
                    )}
                    {isColVisible("product") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <div className="flex items-center gap-1">
                          <span className="block whitespace-nowrap leading-tight">
                            Interested
                          </span>
                          {renderHeaderFilter(
                            "interestedProducts",
                            getUniqueValues("interestedProducts"),
                            productFilters,
                            setProductFilters,
                          )}
                        </div>
                      </th>
                    )}
                    {isColVisible("remarks") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span className="block whitespace-nowrap leading-tight">
                          Remarks
                        </span>
                      </th>
                    )}
                    {customColumns
                      .filter((c) => isColVisible(c.id))
                      .map((c) => (
                        <th
                          key={c.id}
                          title={c.label}
                          className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest"
                        >
                          <span
                            className={
                              c.label.length <= 10
                                ? "block whitespace-nowrap leading-tight"
                                : "block line-clamp-2 leading-tight"
                            }
                            style={
                              c.label.length > 10
                                ? {
                                    minWidth:
                                      Math.ceil((c.label.length + 1) / 2 + 1) *
                                        10.5 +
                                      40,
                                  }
                                : undefined
                            }
                          >
                            {c.label}
                          </span>
                        </th>
                      ))}
                    <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                      <div className="flex items-center gap-1">
                        <span className="block whitespace-nowrap leading-tight">
                          Status
                        </span>
                        {renderHeaderFilter(
                          "status",
                          ALL_STATUSES,
                          statusFilters,
                          setStatusFilters,
                        )}
                      </div>
                    </th>
                    {showAssignedCol && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span className="block whitespace-nowrap leading-tight">
                          Assigned
                        </span>
                      </th>
                    )}
                    {isColVisible("followup") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <div className="flex items-center gap-1">
                          <span className="block whitespace-nowrap leading-tight">
                            Follow-up
                          </span>
                          {renderFollowUpDateFilter()}
                        </div>
                      </th>
                    )}
                    {isColVisible("visitScheduled") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span
                          className="block line-clamp-2 leading-tight"
                          style={{ minWidth: 134 }}
                        >
                          Visit Scheduled
                        </span>
                      </th>
                    )}
                    {isColVisible("visitActual") && (
                      <th className="text-left px-5 py-3 text-[11px] font-medium text-white uppercase tracking-widest">
                        <span
                          className="block line-clamp-2 leading-tight"
                          style={{ minWidth: 134 }}
                        >
                          Visit Completed
                        </span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td
                        colSpan={visibleColumnCount}
                        className="text-center py-10"
                      >
                        <Loader2 className="w-6 h-6 animate-spin mx-auto text-black" />
                        <p className="text-sm text-black mt-2">
                          Loading leads...
                        </p>
                      </td>
                    </tr>
                  ) : filtered.length === 0 ? (
                    <tr>
                      <td
                        colSpan={visibleColumnCount}
                        className="text-center py-10"
                      >
                        <p className="text-sm text-black">
                          No {activeCategory.toLowerCase()} leads found.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    <>
                      {(rowVirtualizer.getVirtualItems()[0]?.start ?? 0) >
                        0 && (
                        <tr>
                          <td
                            colSpan={visibleColumnCount}
                            style={{
                              height: rowVirtualizer.getVirtualItems()[0].start,
                              padding: 0,
                            }}
                          />
                        </tr>
                      )}
                      {rowVirtualizer.getVirtualItems().map((vRow) => {
                        const item = virtualList[vRow.index];
                        if (item.type === "header") {
                          return (
                            <tr
                              key={`hdr-${vRow.index}`}
                              data-index={vRow.index}
                              ref={rowVirtualizer.measureElement}
                              className="bg-muted/40 border-y border-border/50 shadow-sm group"
                            >
                              <td
                                colSpan={visibleColumnCount}
                                className="px-5 py-2.5 text-xs font-medium text-black uppercase tracking-widest"
                              >
                                <div className="flex items-center gap-2">
                                  <CalendarIcon className="w-3.5 h-3.5 text-primary/70" />
                                  {item.date}
                                  <span className="text-[10px] font-medium bg-muted px-1.5 py-0.5 rounded-full border border-border/50 text-black/60 invisible group-hover:visible ml-2 transition-all">
                                    {item.count} leads
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        }
                        const l = item.lead;
                        return (
                          <tr
                            key={l._id || l.id}
                            data-index={vRow.index}
                            ref={rowVirtualizer.measureElement}
                            className={cn(
                              "border-b border-border last:border-0 hover:bg-muted/50 transition-colors cursor-pointer",
                              selectedLeadId === (l._id || l.id)
                                ? "bg-muted/50"
                                : "",
                            )}
                            onClick={() => setSelectedLeadId(l._id || l.id)}
                          >
                            <td className="px-5 py-3.5 min-w-[260px]">
                              <div className="flex items-center gap-2.5">
                                <span onClick={(e) => e.stopPropagation()}>
                                  <Checkbox
                                    aria-label={`Select ${l.name}`}
                                    checked={selectedLeadIds.includes(
                                      l._id || l.id,
                                    )}
                                    onCheckedChange={(c) =>
                                      setSelectedLeadIds((p) =>
                                        c
                                          ? [...p, l._id || l.id]
                                          : p.filter(
                                              (id) => id !== (l._id || l.id),
                                            ),
                                      )
                                    }
                                  />
                                </span>
                                <div className="min-w-0">
                                  <p className="font-medium text-foreground">
                                    {l.name}
                                  </p>
                                  <p className="text-xs text-black">
                                    {l.company}
                                  </p>
                                </div>
                              </div>
                            </td>
                            {isColVisible("source") && (
                              <td className="px-5 py-3.5">
                                <SourceBadge source={l.source} />
                              </td>
                            )}
                            {isColVisible("adPlatform") && (
                              <td className="px-5 py-3.5 text-black text-nowrap">
                                {l.adPlatforms && l.adPlatforms.length > 0
                                  ? l.adPlatforms
                                      .map((p: string) =>
                                        p === "ig" ? "Instagram" : "Facebook",
                                      )
                                      .join(", ")
                                  : "-"}
                              </td>
                            )}
                            {isColVisible("inquiryDate") && (
                              <td className="px-5 py-3.5 text-black text-nowrap">
                                {l.indiamartQueryTime
                                  ? format(
                                      new Date(l.indiamartQueryTime),
                                      "dd MMM, hh:mm a",
                                    )
                                  : format(
                                      new Date(l.createdAt),
                                      "dd MMM, hh:mm a",
                                    )}
                              </td>
                            )}
                            {isColVisible("createdAt") && (
                              <td className="px-5 py-3.5 text-black text-nowrap">
                                {l.createdAt
                                  ? format(
                                      new Date(l.createdAt),
                                      "dd MMM, hh:mm a",
                                    )
                                  : "-"}
                              </td>
                            )}
                            {isColVisible("phone") && (
                              <td className="px-5 py-3.5 text-black text-nowrap">
                                {l.phone || "-"}
                              </td>
                            )}
                            {isColVisible("email") && (
                              <td className="px-5 py-3.5 text-black text-nowrap">
                                {l.email || "-"}
                              </td>
                            )}
                            {isColVisible("website") && (
                              <td className="px-5 py-3.5 text-black text-nowrap">
                                {l.website ? (
                                  <a
                                    href={
                                      /^https?:\/\//i.test(l.website)
                                        ? l.website
                                        : `https://${l.website}`
                                    }
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-green-100 text-green-800 border border-green-300 hover:underline"
                                  >
                                    Yes
                                  </a>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-gray-100 text-gray-500 border border-gray-300">
                                    No
                                  </span>
                                )}
                              </td>
                            )}
                            {isColVisible("city") && (
                              <td className="px-5 py-3.5 text-black text-nowrap">
                                {l.location || "-"}
                              </td>
                            )}
                            {isColVisible("state") && (
                              <td className="px-5 py-3.5 text-black text-nowrap">
                                {l.state || "-"}
                              </td>
                            )}
                            {isColVisible("pageName") && (
                              <td className="px-5 py-3.5 text-black text-nowrap truncate max-w-[150px]">
                                {l.facebookPageName || "-"}
                              </td>
                            )}
                            {isColVisible("campaign") && (
                              <td
                                className="px-5 py-3.5 text-black text-nowrap truncate max-w-[150px]"
                                title={l.facebookAdName || "-"}
                              >
                                {l.facebookAdName ? (
                                  <span className="flex items-center gap-1">
                                    <span className="w-2 h-2 rounded-full bg-[#1877F2] shrink-0 inline-block" />
                                    {l.facebookAdName}
                                  </span>
                                ) : (
                                  "-"
                                )}
                              </td>
                            )}
                            {isColVisible("campaignName") && (
                              <td
                                className="px-5 py-3.5 text-black text-nowrap truncate max-w-[150px]"
                                title={l.facebookCampaignName || "-"}
                              >
                                {l.facebookCampaignName || "-"}
                              </td>
                            )}
                            {isColVisible("adsetName") && (
                              <td
                                className="px-5 py-3.5 text-black text-nowrap truncate max-w-[150px]"
                                title={l.facebookAdsetName || "-"}
                              >
                                {l.facebookAdsetName || "-"}
                              </td>
                            )}
                            {isColVisible("formName") && (
                              <td
                                className="px-5 py-3.5 text-black text-nowrap truncate max-w-[150px]"
                                title={l.facebookFormName || "-"}
                              >
                                {l.facebookFormName || "-"}
                              </td>
                            )}
                            {isColVisible("budget") && (
                              <td className="px-5 py-3.5 text-black text-nowrap">
                                {l.budget || "-"}
                              </td>
                            )}
                            {isColVisible("product") && (
                              <td
                                className="px-5 py-3.5 text-black truncate max-w-[150px]"
                                title={l.interestedProducts?.join(", ") || "-"}
                              >
                                {l.interestedProducts &&
                                l.interestedProducts.length > 0
                                  ? l.interestedProducts.join(", ")
                                  : "-"}
                              </td>
                            )}
                            {isColVisible("remarks") && (
                              <td
                                className="px-5 py-3.5 text-black text-nowrap truncate max-w-[150px]"
                                title={l.remarks || "-"}
                              >
                                {l.remarks || "-"}
                              </td>
                            )}
                            {customColumns
                              .filter((c) => isColVisible(c.id))
                              .map((c) => {
                                const key = c.id.slice("custom:".length);
                                const val = l.customFields?.[key];
                                return (
                                  <td
                                    key={c.id}
                                    className="px-5 py-3.5 text-black text-nowrap truncate max-w-[150px]"
                                    title={val || "-"}
                                  >
                                    {val || "-"}
                                  </td>
                                );
                              })}
                            <td className="px-5 py-3.5">
                              <div className="flex flex-col items-start gap-1">
                                <span
                                  className={cn(
                                    "text-xs font-medium px-2.5 py-1 rounded-full border text-nowrap",
                                    getStatusColorClasses(l.status) ||
                                      "bg-muted text-black border-transparent",
                                  )}
                                >
                                  {getStatusLabel(l.status) || "ALL"}
                                </span>
                                {activeCategory === "Quotation" &&
                                  !l.status?.includes("QUOTATION") &&
                                  l.stagePath?.some((s: string) =>
                                    s.includes("QUOTATION"),
                                  ) && (
                                    <span className="text-[9px] text-purple-600 font-medium whitespace-nowrap bg-purple-50 px-1.5 py-0.5 rounded border border-purple-200 flex items-center gap-0.5">
                                      <Check className="w-2 h-2" /> Quotation
                                      Sent
                                    </span>
                                  )}
                              </div>
                            </td>
                            {showAssignedCol && (
                              <td
                                className="px-5 py-3.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Select
                                  value={
                                    typeof l.assignedTo === "object"
                                      ? l.assignedTo?._id
                                      : l.assignedTo || "unassigned"
                                  }
                                  onValueChange={(value) =>
                                    handleUpdateAssignee(l._id || l.id, value)
                                  }
                                >
                                  <SelectTrigger className="h-8 w-[140px] text-xs border-none bg-transparent hover:bg-muted focus:ring-0 px-2">
                                    <SelectValue placeholder="Unassigned" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="unassigned" disabled>
                                      Unassigned
                                    </SelectItem>
                                    {allUsers.map((u) => (
                                      <SelectItem key={u._id} value={u._id}>
                                        {u.name}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </td>
                            )}
                            {isColVisible("followup") && (
                              <td className="px-5 py-3.5 text-black">
                                {l.followUpDate
                                  ? new Date(l.followUpDate).toLocaleDateString(
                                      "en-IN",
                                      {
                                        day: "numeric",
                                        month: "short",
                                      },
                                    )
                                  : "-"}
                              </td>
                            )}
                            {isColVisible("visitScheduled") && (
                              <td className="px-5 py-3.5 text-black text-nowrap">
                                {l.visitScheduledDate
                                  ? new Date(
                                      l.visitScheduledDate,
                                    ).toLocaleDateString("en-IN", {
                                      day: "numeric",
                                      month: "short",
                                    })
                                  : "-"}
                              </td>
                            )}
                            {isColVisible("visitActual") && (
                              <td className="px-5 py-3.5 text-black text-nowrap">
                                {l.visitActualDate
                                  ? new Date(
                                      l.visitActualDate,
                                    ).toLocaleDateString("en-IN", {
                                      day: "numeric",
                                      month: "short",
                                    })
                                  : "-"}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                      {(() => {
                        const vItems = rowVirtualizer.getVirtualItems();
                        if (vItems.length === 0) return null;
                        const bottomPad =
                          rowVirtualizer.getTotalSize() -
                          vItems[vItems.length - 1].end;
                        return bottomPad > 0 ? (
                          <tr>
                            <td
                              colSpan={visibleColumnCount}
                              style={{ height: bottomPad, padding: 0 }}
                            />
                          </tr>
                        ) : null;
                      })()}
                    </>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {lead && (
            <div className="w-full xl:w-96 sticky top-24 xl:top-[100px] mt-0 h-fit max-h-[calc(100vh-140px)] animate-slide-in-left">
              <LeadDetailPanel
                lead={lead}
                onClose={() => setSelectedLeadId(null)}
                onRefresh={() => {
                  fetchLeads();
                  if (selectedLeadId) fetchFullLead(selectedLeadId);
                }}
                className="card-shadow"
              />
            </div>
          )}
        </div>
      )}

      <Dialog open={isStatusModalOpen} onOpenChange={setIsStatusModalOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <span className="text-black font-normal">Updating to:</span>
              <span
                className={cn(
                  "text-xs font-medium px-2.5 py-1 rounded-full border",
                  getStatusColorClasses(pendingStatus || "ALL"),
                )}
              >
                {pendingStatus}
              </span>
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-4">
            {}
            <div className="space-y-2">
              <Label
                htmlFor="budget"
                className="text-xs text-black uppercase tracking-wider"
              >
                Budget
              </Label>
              <div className="relative">
                <IndianRupee className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-black" />
                <input
                  id="budget"
                  type="number"
                  min="0"
                  max="999999999"
                  placeholder="0"
                  className="w-full rounded-lg border border-border bg-background pl-10 p-4 text-base focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all font-medium"
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                />
              </div>
            </div>

            {}
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border/50">
              <div className="space-y-1">
                <Label className="text-xs text-black uppercase tracking-wider">
                  Expected order value (₹)
                </Label>
                <input
                  type="number"
                  min="0"
                  className="w-full rounded-lg border border-border bg-background p-2.5 text-sm"
                  value={expectedValueInput}
                  onChange={(e) => setExpectedValueInput(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-black uppercase tracking-wider">
                  Buying timeline
                </Label>
                <select
                  className="w-full rounded-lg border border-border bg-background p-2.5 text-sm"
                  value={timelineInput}
                  onChange={(e) => setTimelineInput(e.target.value)}
                >
                  <option value="">Not known</option>
                  <option value="immediate">Immediate</option>
                  <option value="1-3 months">1–3 months</option>
                  <option value="3-6 months">3–6 months</option>
                  <option value="6+ months">6+ months</option>
                  <option value="just exploring">Just exploring</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-black uppercase tracking-wider">
                  Decision maker
                </Label>
                <input
                  className="w-full rounded-lg border border-border bg-background p-2.5 text-sm"
                  placeholder="Name / role"
                  maxLength={80}
                  value={decisionMakerInput}
                  onChange={(e) => setDecisionMakerInput(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-black uppercase tracking-wider">
                  Payment mode
                </Label>
                <select
                  className="w-full rounded-lg border border-border bg-background p-2.5 text-sm"
                  value={paymentModeInput}
                  onChange={(e) => setPaymentModeInput(e.target.value)}
                >
                  <option value="">Not known</option>
                  <option value="cash">Cash</option>
                  <option value="loan">Loan</option>
                  <option value="subsidy">Subsidy</option>
                  <option value="tender">Tender</option>
                </select>
              </div>
            </div>

            {pendingStatus === "DROP" && (
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border/50">
                <div className="space-y-1">
                  <Label className="text-xs text-black uppercase tracking-wider">
                    Lost reason{" "}
                    <span className="text-destructive font-medium">*</span>
                  </Label>
                  <select
                    className="w-full rounded-lg border border-border bg-background p-2.5 text-sm"
                    value={lostReasonInput}
                    onChange={(e) => setLostReasonInput(e.target.value)}
                  >
                    <option value="">Choose a reason…</option>
                    {getLostReasons().map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-black uppercase tracking-wider">
                    Competitor (if any)
                  </Label>
                  <input
                    className="w-full rounded-lg border border-border bg-background p-2.5 text-sm"
                    placeholder="Who did they buy from?"
                    maxLength={80}
                    value={competitorInput}
                    onChange={(e) => setCompetitorInput(e.target.value)}
                  />
                </div>
              </div>
            )}

            {}
            <div className="space-y-2 pt-2 border-t border-border/50">
              <Label
                htmlFor="remarks"
                className="text-xs text-black uppercase tracking-wider"
              >
                Remarks <span className="text-destructive font-medium">*</span>
              </Label>
              <textarea
                id="remarks"
                placeholder="Add a remark for this status change..."
                className="w-full min-h-[120px] rounded-lg border border-border bg-background p-4 text-base focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all resize-none"
                maxLength={500}
                value={remarksInput}
                onChange={(e) => setRemarksInput(e.target.value)}
              />
              <p className="text-[10px] text-muted-foreground text-right">
                {remarksInput.length}/500
              </p>
            </div>

            {}
            <div className="space-y-2 pt-2 border-t border-border/50">
              <Label className="text-xs text-black uppercase tracking-wider">
                Interested In
              </Label>
              <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto p-1 rounded-md border border-dashed border-border/50">
                {allProducts.map((p) => (
                  <button
                    key={p._id}
                    type="button"
                    onClick={() => toggleProductSelection(p.name)}
                    className={cn(
                      "px-3 py-1 text-xs rounded-full border transition-all",
                      selectedProducts.includes(p.name)
                        ? "bg-primary border-primary text-primary-foreground font-medium"
                        : "bg-background border-border text-black hover:border-primary/50",
                    )}
                  >
                    {p.name}
                  </button>
                ))}
              </div>

              {}
              <div className="flex gap-2 mt-2">
                <input
                  type="text"
                  placeholder="New product..."
                  className="flex-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary/20"
                  value={newProductName}
                  onChange={(e) => setNewProductName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddProduct();
                    }
                  }}
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-[10px]"
                  onClick={handleAddProduct}
                  disabled={isAddingProduct || !newProductName.trim()}
                >
                  {isAddingProduct ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Plus className="w-3 h-3 mr-1" />
                  )}
                  Add & Pick
                </Button>
              </div>
            </div>

            {}
            {pendingStatus && !["DROP", "WON"].includes(pendingStatus) && (
              <div className="space-y-2 pt-2 border-t border-border/50">
                <Label className="text-xs text-black uppercase tracking-wider block">
                  Select Schedule Date & Time
                </Label>
                <div className="flex gap-2">
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        className={cn(
                          "flex-1 justify-start text-left font-normal h-10",
                          !selectedDate && "text-black",
                        )}
                      >
                        <CalendarIcon className="mr-2 h-4 w-4" />
                        {selectedDate ? (
                          format(selectedDate, "PPP")
                        ) : (
                          <span>Pick a date</span>
                        )}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      className="w-auto p-0 z-50 bg-popover shadow-xl border border-border"
                      align="start"
                    >
                      <Calendar
                        mode="single"
                        selected={selectedDate}
                        onSelect={setSelectedDate}
                        initialFocus
                        disabled={(date) =>
                          date < new Date(new Date().setHours(0, 0, 0, 0))
                        }
                      />
                    </PopoverContent>
                  </Popover>
                  <input
                    type="time"
                    className="h-10 w-[120px] rounded-md border border-input bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-primary/20"
                    value={selectedTime}
                    onChange={(e) => setSelectedTime(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="flex gap-2 sm:justify-end">
            <Button variant="ghost" onClick={() => setIsStatusModalOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-primary hover:bg-primary/90 text-white gap-1.5"
              onClick={() => {
                if (!pendingStatus) return;
                let finalDate = selectedDate;
                if (selectedDate && selectedTime) {
                  const [hours, minutes] = selectedTime.split(":").map(Number);
                  finalDate = new Date(selectedDate);
                  finalDate.setHours(hours, minutes, 0, 0);
                }
                handleUpdateStatus(pendingStatus, remarksInput, finalDate);
              }}
              disabled={
                converting ||
                !remarksInput.trim() ||
                (pendingStatus === "DROP" && !lostReasonInput) ||
                (pendingStatus &&
                  !["DROP", "WON"].includes(pendingStatus) &&
                  !selectedDate)
              }
            >
              Update Status
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <AlertDialogContent className="border-2 border-black">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {selectedLeadIds.length} lead(s)?
            </AlertDialogTitle>
            <AlertDialogDescription>
              They will be moved to Trash and can be restored from there.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkDeleting}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={bulkDeleting}
              className="bg-red-600 hover:bg-red-700"
              onClick={(e) => {
                e.preventDefault();
                handleBulkDelete();
              }}
            >
              {bulkDeleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {}
      <SendWhatsAppDialog
        open={waDialogOpen}
        onOpenChange={setWaDialogOpen}
        leads={
          selectedLeadIds.length > 0
            ? filtered.filter((l) => selectedLeadIds.includes(l._id || l.id))
            : filtered
        }
        onSent={() => setSelectedLeadIds([])}
      />

      <Dialog open={isAddModalOpen} onOpenChange={setIsAddModalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Plus className="w-5 h-5 text-green-600" />
              Add New Lead Manually
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleCreateLead} className="space-y-6 py-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {}
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label
                    htmlFor="name"
                    className="text-xs font-medium uppercase text-black"
                  >
                    Contact Name *
                  </Label>
                  <Input
                    id="name"
                    placeholder="Enter full name"
                    maxLength={100}
                    value={newLead.name}
                    onChange={(e) =>
                      setNewLead({ ...newLead, name: e.target.value })
                    }
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="company"
                    className="text-xs font-medium uppercase text-black"
                  >
                    Company Name *
                  </Label>
                  <Input
                    id="company"
                    placeholder="Enter company name"
                    maxLength={120}
                    value={newLead.company}
                    onChange={(e) =>
                      setNewLead({ ...newLead, company: e.target.value })
                    }
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="phone"
                    className="text-xs font-medium uppercase text-black"
                  >
                    Phone Number *
                  </Label>
                  <Input
                    id="phone"
                    placeholder="10-digit mobile number"
                    value={newLead.phone}
                    onChange={(e) =>
                      setNewLead({
                        ...newLead,
                        phone: e.target.value.replace(/\D/g, "").slice(0, 10),
                      })
                    }
                    maxLength={10}
                    inputMode="numeric"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="email"
                    className="text-xs font-medium uppercase text-black"
                  >
                    Email Address
                  </Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="Enter Email address address"
                    value={newLead.email}
                    onChange={(e) =>
                      setNewLead({ ...newLead, email: e.target.value })
                    }
                    maxLength={100}
                  />
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="website"
                    className="text-xs font-medium uppercase text-black"
                  >
                    Website
                  </Label>
                  <Input
                    id="website"
                    placeholder="Enter website URL"
                    value={newLead.website}
                    onChange={(e) =>
                      setNewLead({ ...newLead, website: e.target.value })
                    }
                    maxLength={200}
                  />
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="location"
                    className="text-xs font-medium uppercase text-black"
                  >
                    Location
                  </Label>
                  <div className="relative">
                    <Input
                      id="location"
                      type="text"
                      placeholder="City or 6-digit pincode"
                      value={newLead.location}
                      onChange={(e) => handleLocationChange(e.target.value)}
                      maxLength={50}
                    />
                    {pincodeLoading && (
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-black/40 animate-pulse">
                        Looking up…
                      </span>
                    )}
                  </div>
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="state"
                    className="text-xs font-medium uppercase text-black"
                  >
                    State
                  </Label>
                  <Input
                    id="state"
                    type="text"
                    placeholder="State (auto-filled from pincode)"
                    value={newLead.state}
                    onChange={(e) =>
                      setNewLead({ ...newLead, state: e.target.value })
                    }
                  />
                </div>
              </div>

              {}
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label
                    htmlFor="source"
                    className="text-xs font-medium uppercase text-black"
                  >
                    Source
                  </Label>
                  <Select
                    value={newLead.source}
                    onValueChange={(val) =>
                      setNewLead({ ...newLead, source: val })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select Source" />
                    </SelectTrigger>
                    <SelectContent>
                      {[
                        "Manual",
                        "IndiaMART",
                        "TradeIndia",
                        "Justdial",
                        "Facebook",
                        "Instagram",
                        "Meta",
                        "LinkedIn",
                        "Website",
                      ].map((s) => (
                        <SelectItem key={s} value={s}>
                          {s}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="budget"
                    className="text-xs font-medium uppercase text-black"
                  >
                    Budget
                  </Label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium text-black">
                      ₹
                    </span>
                    <Input
                      id="budget"
                      className="pl-8"
                      placeholder="e.g. 50,000"
                      maxLength={15}
                      value={newLead.budget}
                      onChange={(e) =>
                        setNewLead({ ...newLead, budget: e.target.value })
                      }
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="assignedTo"
                    className="text-xs font-medium uppercase text-black"
                  >
                    Assign To *
                  </Label>
                  <Select
                    value={newLead.assignedTo}
                    onValueChange={(val) =>
                      setNewLead({ ...newLead, assignedTo: val })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select User" />
                    </SelectTrigger>
                    <SelectContent>
                      {allUsers.map((u) => (
                        <SelectItem key={u._id} value={u._id}>
                          {u.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label className="text-xs font-medium uppercase text-black">
                    Interested In
                  </Label>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        className="w-full justify-between font-normal"
                      >
                        {newLead.interestedProducts.length > 0
                          ? `${newLead.interestedProducts.length} selected`
                          : "Select Products"}
                        <ChevronDown className="w-4 h-4 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-64 p-0" align="start">
                      <Command>
                        <CommandInput placeholder="Search products..." />
                        <CommandList>
                          <CommandEmpty>No product found.</CommandEmpty>
                          <CommandGroup>
                            {allProducts.map((p) => (
                              <CommandItem
                                key={p._id}
                                onSelect={() => {
                                  const products =
                                    newLead.interestedProducts.includes(p.name)
                                      ? newLead.interestedProducts.filter(
                                          (item) => item !== p.name,
                                        )
                                      : [...newLead.interestedProducts, p.name];
                                  setNewLead({
                                    ...newLead,
                                    interestedProducts: products,
                                  });
                                }}
                              >
                                <div
                                  className={cn(
                                    "mr-2 flex h-4 w-4 items-center justify-center rounded-sm border border-primary",
                                    newLead.interestedProducts.includes(p.name)
                                      ? "bg-primary text-primary-foreground"
                                      : "opacity-50",
                                  )}
                                >
                                  {newLead.interestedProducts.includes(
                                    p.name,
                                  ) && <Check className="h-3 w-3" />}
                                </div>
                                {p.name}
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                </div>
              </div>
            </div>

            {}
            <div className="space-y-2">
              <Label
                htmlFor="requirement"
                className="text-xs font-medium uppercase text-black"
              >
                Requirement *
              </Label>
              <Textarea
                id="requirement"
                placeholder="Describe what the customer looking for..."
                maxLength={1000}
                className="min-h-[100px] resize-none"
                value={newLead.requirement}
                onChange={(e) =>
                  setNewLead({ ...newLead, requirement: e.target.value })
                }
                required
              />
            </div>

            <DialogFooter className="pt-4 border-t gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setIsAddModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="bg-green-600 hover:bg-green-700 text-white min-w-[120px]"
                disabled={addLeadLoading}
              >
                {addLeadLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  "Create Lead"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {/* Excel Import Modal */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white border-2 border-black shadow-[6px_6px_0px_#000] w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b-2 border-black px-5 py-4">
              <h2 className="text-base font-medium uppercase tracking-widest">
                Import Leads via Excel
              </h2>
              <button
                onClick={() => {
                  setImportModalOpen(false);
                  setImportFile(null);
                  setImportPreview([]);
                }}
                className="p-1 hover:bg-gray-100 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              {/* Expected headers */}
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-gray-500 mb-2">
                  Required Excel Columns
                </p>
                <div className="border-2 border-black overflow-x-auto">
                  <table className="w-full min-w-[340px] text-xs border-collapse">
                    <thead>
                      <tr className="bg-gray-100 border-b-2 border-black">
                        <th className="text-left px-3 py-2 font-medium uppercase tracking-wider border-r border-black">
                          Column Header
                        </th>
                        <th className="text-left px-3 py-2 font-medium uppercase tracking-wider">
                          Required?
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {EXCEL_HEADERS.map((h, i) => (
                        <tr
                          key={h.key}
                          className={i % 2 === 0 ? "bg-white" : "bg-gray-50"}
                        >
                          <td className="px-3 py-1.5 font-medium border-r border-black font-mono">
                            {h.label}
                          </td>
                          <td
                            className={`px-3 py-1.5 font-medium text-xs ${h.required ? "text-red-600" : "text-gray-400"}`}
                          >
                            {h.required ? "Required" : "Optional"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-gray-500 mt-1.5">
                  Add a "source" column to set it per lead. Numbers that are
                  already leads are skipped. Column names are case-insensitive.
                </p>
              </div>

              {/* File upload */}
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-gray-500 mb-2">
                  Upload File (.xlsx / .xls / .csv)
                </p>
                <label className="flex flex-col items-center justify-center w-full border-2 border-dashed border-black bg-gray-50 hover:bg-gray-100 cursor-pointer py-6 transition-colors">
                  <FileText className="w-6 h-6 mb-2 text-emerald-700" />
                  <span className="text-xs font-medium">
                    {importFile
                      ? importFile.name
                      : "Click to select Excel or CSV file"}
                  </span>
                  <span className="text-[10px] text-muted-foreground mt-0.5">
                    .xlsx, .xls or .csv · max 5MB
                  </span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleExcelFile(f);
                    }}
                  />
                </label>
              </div>

              {/* Preview count */}
              {importPreview.length > 0 && (
                <div className="flex items-center gap-2 px-3 py-2 bg-emerald-50 border-2 border-emerald-600">
                  <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="text-xs font-medium text-emerald-700">
                    {importPreview.length} rows ready to import
                  </span>
                </div>
              )}

              <div className="space-y-3 text-xs">
                <label className="block">
                  Source, when a row has none
                  <select
                    className="block w-full h-9 border-2 border-black bg-white px-2 mt-1"
                    value={importOptions.source}
                    onChange={(e) => setImportOptions((o) => ({ ...o, source: e.target.value }))}
                  >
                    {["Manual", "IndiaMART", "TradeIndia", "Justdial", "Website", "Facebook", "Instagram", "Google Ads", "LinkedIn", "WhatsApp"].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                {currentUser?.role !== "sales_executive" && allUsers.length > 0 && (
                  <div>
                    <p>Share them between (nobody ticked = all to you)</p>
                    <div className="max-h-32 overflow-y-auto border-2 border-black p-2 mt-1 space-y-1">
                      {allUsers.map((u) => (
                        <label key={u._id} className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            className="accent-black"
                            checked={importOptions.assigneeIds.includes(u._id)}
                            onChange={(e) =>
                              setImportOptions((o) => ({
                                ...o,
                                assigneeIds: e.target.checked
                                  ? [...o.assigneeIds, u._id]
                                  : o.assigneeIds.filter((x) => x !== u._id),
                              }))
                            }
                          />
                          {u.name}
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="accent-black"
                    checked={importOptions.sendWelcome}
                    onChange={(e) => setImportOptions((o) => ({ ...o, sendWelcome: e.target.checked }))}
                  />
                  Send them the WhatsApp welcome message and start funnels
                </label>
              </div>

              <div className="flex gap-3 pt-1">
                <button
                  onClick={() => {
                    setImportModalOpen(false);
                    setImportFile(null);
                    setImportPreview([]);
                  }}
                  className="flex-1 px-4 py-2 border-2 border-black font-medium uppercase text-xs tracking-widest hover:bg-gray-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleImport}
                  disabled={importing || importPreview.length === 0}
                  className="flex-1 px-4 py-2 bg-emerald-600 border-2 border-black text-white font-medium uppercase text-xs tracking-widest hover:bg-emerald-700 transition-colors shadow-[3px_3px_0px_#000] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {importing ? (
                    <span className="flex items-center justify-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Importing...
                    </span>
                  ) : (
                    `Import ${importPreview.length > 0 ? importPreview.length + " Leads" : ""}`
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Facebook Sync Modal */}
      {fbSyncModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white border-2 border-black w-full max-w-sm mx-4 p-6">
            <div className="flex items-center gap-3 border-b-2 border-black pb-3 mb-4">
              <img
                src={metaLogo}
                alt="Meta"
                className="w-6 h-6 object-contain"
              />
              <h2 className="text-lg font-medium uppercase tracking-widest">
                Sync Meta
              </h2>
            </div>
            <p className="text-xs font-medium text-gray-500 uppercase tracking-wider mb-3">
              Leads Fetch Range
            </p>
            <div className="flex flex-col gap-2 mb-5">
              {(
                [
                  { value: "today", label: "Today Only" },
                  { value: "3days", label: "Last 3 Days" },
                  { value: "7days", label: "Last 7 Days" },
                  { value: "30days", label: "Last 30 Days" },
                  { value: "custom", label: "Custom Date Range" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setFbSyncDateOption(opt.value)}
                  className={`w-full text-left px-4 py-2.5 border-2 border-black font-medium text-sm transition-colors ${
                    fbSyncDateOption === opt.value
                      ? "bg-[#1877F2] text-white"
                      : "bg-white hover:bg-blue-50"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {fbSyncDateOption === "custom" && (
              <div className="grid grid-cols-2 gap-3 mb-5">
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wider mb-1">
                    From
                  </label>
                  <input
                    type="date"
                    value={fbCustomFrom}
                    onChange={(e) => setFbCustomFrom(e.target.value)}
                    className="w-full border-2 border-black px-2 py-1.5 text-sm font-medium focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wider mb-1">
                    To
                  </label>
                  <input
                    type="date"
                    value={fbCustomTo}
                    onChange={(e) => setFbCustomTo(e.target.value)}
                    className="w-full border-2 border-black px-2 py-1.5 text-sm font-medium focus:outline-none"
                  />
                </div>
              </div>
            )}
            <div className="flex gap-3">
              <button
                onClick={() => setFbSyncModalOpen(false)}
                className="flex-1 px-4 py-2 border-2 border-black font-medium uppercase text-xs tracking-widest hover:bg-gray-100 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  if (
                    fbSyncDateOption === "custom" &&
                    (!fbCustomFrom || !fbCustomTo)
                  ) {
                    notify.error(
                      "Select Date Range",
                      "Please pick both from and to dates.",
                    );
                    return;
                  }
                  const today = new Date();
                  let since: string;
                  let until: string | undefined;
                  if (fbSyncDateOption === "today") {
                    const d = new Date(today);
                    d.setHours(0, 0, 0, 0);
                    since = d.toISOString();
                  } else if (fbSyncDateOption === "3days") {
                    const d = new Date(today);
                    d.setDate(d.getDate() - 3);
                    since = d.toISOString();
                  } else if (fbSyncDateOption === "7days") {
                    const d = new Date(today);
                    d.setDate(d.getDate() - 7);
                    since = d.toISOString();
                  } else if (fbSyncDateOption === "30days") {
                    const d = new Date(today);
                    d.setDate(d.getDate() - 30);
                    since = d.toISOString();
                  } else {
                    since = new Date(fbCustomFrom).toISOString();
                    until = new Date(fbCustomTo + "T23:59:59").toISOString();
                  }
                  setFbSyncModalOpen(false);
                  handleFacebookSync(since, until);
                }}
                disabled={fbSyncing}
                className="flex-1 px-4 py-2 bg-[#1877F2] border-2 border-black text-white font-medium uppercase text-xs tracking-widest hover:bg-blue-700 transition-colors disabled:opacity-50"
              >
                {fbSyncing ? "Syncing..." : "Sync Now"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IndiaMART Sync Date Range Modal */}
      {syncModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white border-2 border-black shadow-[6px_6px_0px_#000] w-full max-w-sm mx-4 p-6">
            <h2 className="text-lg font-medium uppercase tracking-widest mb-4 border-b-2 border-black pb-2">
              Sync IndiaMART
            </h2>
            <p className="text-xs font-medium text-gray-500 uppercase tracking-wider mb-3">
              Select Date Range
            </p>
            <div className="flex flex-col gap-2 mb-5">
              {(
                [
                  { value: "today", label: "Today Only" },
                  { value: "yesterday", label: "Today + Yesterday" },
                  { value: "custom", label: "Custom Date Range" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setSyncDateOption(opt.value)}
                  className={`w-full text-left px-4 py-2.5 border-2 border-black font-medium text-sm transition-colors ${
                    syncDateOption === opt.value
                      ? "bg-[#E07B39] text-white"
                      : "bg-white hover:bg-orange-50"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {syncDateOption === "custom" && (
              <div className="grid grid-cols-2 gap-3 mb-5">
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wider mb-1">
                    From
                  </label>
                  <input
                    type="date"
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    className="w-full border-2 border-black px-2 py-1.5 text-sm font-medium focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wider mb-1">
                    To
                  </label>
                  <input
                    type="date"
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                    className="w-full border-2 border-black px-2 py-1.5 text-sm font-medium focus:outline-none"
                  />
                </div>
              </div>
            )}
            <div className="flex gap-3">
              <button
                onClick={() => setSyncModalOpen(false)}
                className="flex-1 px-4 py-2 border-2 border-black font-medium uppercase text-xs tracking-widest hover:bg-gray-100 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleIndiamartSync}
                className="flex-1 px-4 py-2 bg-[#E07B39] border-2 border-black text-white font-medium uppercase text-xs tracking-widest hover:bg-orange-600 transition-colors shadow-[3px_3px_0px_#000]"
              >
                Sync
              </button>
            </div>
          </div>
        </div>
      )}

      <ExportFieldsDialog
        open={showExportDialog}
        onOpenChange={setShowExportDialog}
        title={exportSet.title}
        fields={LEAD_EXPORT_FIELDS}
        data={exportSet.data}
        filenamePrefix={exportSet.prefix}
        formats={["xlsx", "pdf", "csv"]}
      />
    </AppLayout>
  );
}
