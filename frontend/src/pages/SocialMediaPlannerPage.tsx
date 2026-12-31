import { AppLayout } from "@/components/layout/AppLayout";
import { socialAPI, usersAPI } from "@/services/api";
import {
  YouTubeFields,
  youtubeOptions,
  type YouTubeOptions,
} from "@/components/social/YouTubeFields";
import { MediaUpload } from "@/components/social/MediaUpload";
import { SocialAnalyticsDashboard } from "@/components/social/SocialAnalyticsDashboard";
import { LinkedInIcon } from "@/components/icons/LinkedInIcon";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/components/ui/use-toast";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { cn } from "@/lib/utils";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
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
  ArrowUpDown,
  Search,
  Calendar,
  Plus,
  Loader2,
  RefreshCw,
  Instagram,
  Facebook,
  MoreVertical,
  Filter,
  CheckCircle2,
  XCircle,
  Clock,
  Send,
  Eye,
  Pencil,
  Trash2,
  Link2Off,
  ChevronRight,
  ChevronLeft,
  Image as ImageIcon,
  Hash,
  Globe,
  AlertCircle,
  Check,
  ThumbsUp,
  ThumbsDown,
  Zap,
  Sparkles,
  BarChart3,
  ExternalLink,
  Copy,
  Info,
  Users,
  X,
  Youtube,
} from "lucide-react";
import {
  format,
  formatDistanceToNow,
  isPast,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  isSameMonth,
  isToday,
} from "date-fns";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ContentSkeleton } from "@/components/ui/content-skeleton";

interface SocialPost {
  _id: string;
  caption: string;
  imageUrl?: string;
  hashtags: string[];
  platforms: string[];
  accountIds?: string[];
  postType?: PostType;
  mediaUrls?: string[];
  videoUrl?: string;
  coverImageUrl?: string;
  scheduledAt: string;
  scheduledBy?: { _id: string; name: string };
  status: string;
  approvalNote?: string;
  rejectionReason?: string;
  facebookPostId?: string;
  instagramPostId?: string;
  linkedinPostId?: string;
  youtubePostId?: string;
  youtubeTitle?: string;
  youtubePrivacy?: YouTubeOptions["youtubePrivacy"];
  youtubeMadeForKids?: boolean;
  postedAt?: string;
  failureReason?: string;
  createdBy?: { name: string };
  approvedBy?: { name: string };
  rejectedBy?: { name: string };
  createdAt: string;
  source?: string;
  permalink?: string;
  engagement?: {
    views?: number;
    likes?: number;
    comments?: number;
    saved?: number;
    shares?: number;
  };
}

interface SocialAccount {
  _id: string;
  platform: string;
  accountName: string;
  accountId: string;
  profilePicture?: string;
  isActive: boolean;
  connectedBy?: { name: string };
  createdAt: string;
}

type WizardStep = 1 | 2 | 3 | 4 | 5;
type PostType = "image" | "carousel" | "reel";

const STATUS_CONFIG: Record<
  string,
  { label: string; color: string; icon: React.ElementType }
> = {
  DRAFT: {
    label: "Draft",
    color: "bg-gray-100 text-gray-600 border-gray-200",
    icon: Pencil,
  },
  PENDING_APPROVAL: {
    label: "Pending Approval",
    color: "bg-orange-100 text-orange-700 border-orange-200",
    icon: Clock,
  },
  APPROVED: {
    label: "Approved",
    color: "bg-blue-100 text-blue-700 border-blue-200",
    icon: CheckCircle2,
  },
  REJECTED: {
    label: "Rejected",
    color: "bg-red-100 text-red-700 border-red-200",
    icon: XCircle,
  },
  SCHEDULED: {
    label: "Scheduled",
    color: "bg-purple-100 text-purple-700 border-purple-200",
    icon: Calendar,
  },
  POSTING: {
    label: "Posting...",
    color: "bg-blue-100 text-blue-600 border-blue-200",
    icon: Loader2,
  },
  POSTED: {
    label: "Posted",
    color: "bg-green-100 text-green-700 border-green-200",
    icon: CheckCircle2,
  },
  PARTIALLY_POSTED: {
    label: "Partially Posted",
    color: "bg-amber-100 text-amber-700 border-amber-200",
    icon: AlertCircle,
  },
  FAILED: {
    label: "Failed",
    color: "bg-red-100 text-red-700 border-red-200",
    icon: AlertCircle,
  },
};

const FILTER_TABS = [
  { id: "ALL", label: "All" },
  { id: "DRAFT", label: "Draft" },
  { id: "PENDING_APPROVAL", label: "Pending" },
  { id: "SCHEDULED", label: "Scheduled" },
  { id: "POSTED", label: "Posted" },
  { id: "FAILED", label: "Failed" },
];

export default function SocialMediaPlannerPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const { section } = useParams();
  const navigate = useNavigate();
  // Everyone who manages posts: same roles the API allows to approve, publish and edit scheduled posts.
  const isAdmin = ["super_admin", "admin", "marketing_manager"].includes(user?.role || "");

  // The sidebar dropdown drives the section: /social-planner (analytics), /posts, /calendar, /accounts.
  const activeTab: "posts" | "calendar" | "accounts" | "analytics" =
    section === "posts" || section === "calendar" || section === "accounts"
      ? section
      : searchParams.get("tab") === "accounts"
        ? "accounts"
        : "analytics";
  const setActiveTab = (t: string) =>
    navigate(t === "analytics" ? "/social-planner" : `/social-planner/${t}`, {
      replace: true,
    });
  const sectionTitle = {
    analytics: "Analytics",
    posts: "Posts",
    calendar: "Calendar",
    accounts: "Connected Accounts",
  }[activeTab];

  const [stats, setStats] = useState<any>(null);

  const fetchStats = useCallback(async () => {
    try {
      const res = await socialAPI.getStats();
      setStats(res.data);
    } catch {}
  }, []);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  useEffect(() => {
    const connected = searchParams.get("connected");
    const error = searchParams.get("error");
    if (connected) {
      toast({ title: `Connected! ${connected} account(s) saved.` });
      setActiveTab("accounts");
    }
    if (error) {
      toast({
        title: "Connection failed",
        description: error,
        variant: "destructive",
      });
      setActiveTab("accounts");
    }
  }, [searchParams, toast]);

  return (
    <AppLayout title="Social Media Planner">
      <div className="flex flex-col h-full">
        {}
        {stats && activeTab === "posts" && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 px-1 py-4 bg-muted/20">
            <KpiCard
              title="Total Posts"
              value={stats.total}
              icon={BarChart3}
              bg="bg-gray-200"
            />
            <KpiCard
              title="Pending"
              value={stats.pending}
              icon={Clock}
              bg="bg-[#FB923C]"
            />
            <KpiCard
              title="Scheduled"
              value={stats.scheduled}
              icon={Calendar}
              bg="bg-[#024BAB]"
            />
            <KpiCard
              title="Posted"
              value={stats.posted}
              icon={CheckCircle2}
              bg="bg-[#00C48C]"
            />
            <KpiCard
              title="Connected"
              value={stats.connectedAccounts}
              icon={Users}
              bg="bg-[#0EA5E9]"
            />
          </div>
        )}

        {}
        <div className="flex-1 overflow-hidden">
          {activeTab === "posts" && (
            <PostsTab
              isAdmin={isAdmin}
              toast={toast}
              onStatsChange={fetchStats}
            />
          )}
          {activeTab === "calendar" && <CalendarTab isAdmin={isAdmin} toast={toast} />}
          {activeTab === "analytics" && (
            <SocialAnalyticsDashboard isAdmin={isAdmin} toast={toast} />
          )}
          {activeTab === "accounts" && (
            <AccountsTab isAdmin={isAdmin} toast={toast} />
          )}
        </div>
      </div>
    </AppLayout>
  );
}

const canEditPost = (post: SocialPost, manager: boolean) =>
  ["DRAFT", "REJECTED", "FAILED", "PARTIALLY_POSTED"].includes(post.status) ||
  (manager && ["PENDING_APPROVAL", "SCHEDULED"].includes(post.status));

function PostsTab({
  isAdmin,
  toast,
  onStatsChange,
}: {
  isAdmin: boolean;
  toast: any;
  onStatsChange: () => void;
}) {
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("ALL");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<SocialPost | null>(null);
  const [viewingPost, setViewingPost] = useState<SocialPost | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [approvalDialogPost, setApprovalDialogPost] =
    useState<SocialPost | null>(null);
  const [rejectionDialogPost, setRejectionDialogPost] =
    useState<SocialPost | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [actionLoading, setActionLoading] = useState(false);

  // Filters and sort run in the browser over the loaded posts; newest first by default.
  const [sort, setSort] = useState("newest");
  const [q, setQ] = useState("");
  const [fPlatform, setFPlatform] = useState("");
  const [fType, setFType] = useState("");
  const [fSource, setFSource] = useState("");
  const [fAccount, setFAccount] = useState("");
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  useEffect(() => {
    socialAPI
      .getAccounts()
      .then((r) => setAccounts(r.data || []))
      .catch(() => {});
  }, []);

  const dateOf = (p: SocialPost) =>
    new Date(p.postedAt || p.scheduledAt || p.createdAt).getTime();
  const engagementOf = (p: SocialPost) => {
    const e = p.engagement || {};
    return (
      (e.likes || 0) + (e.comments || 0) + (e.saved || 0) + (e.shares || 0)
    );
  };
  const activeFilters = [
    q,
    fPlatform,
    fType,
    fSource,
    fAccount,
    fFrom,
    fTo,
  ].filter(Boolean).length;
  const clearFilters = () => {
    setQ("");
    setFPlatform("");
    setFType("");
    setFSource("");
    setFAccount("");
    setFFrom("");
    setFTo("");
  };
  const visiblePosts = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const from = fFrom ? new Date(fFrom).getTime() : 0;
    const to = fTo ? new Date(fTo).getTime() + 24 * 60 * 60 * 1000 : Infinity;
    const list = posts.filter((p) => {
      if (
        needle &&
        !(p.caption || "").toLowerCase().includes(needle) &&
        !(p.hashtags || []).join(" ").toLowerCase().includes(needle)
      )
        return false;
      if (fPlatform && !(p.platforms || []).includes(fPlatform)) return false;
      if (fType && (p.postType || "image") !== fType) return false;
      if (fSource && (p.source || "manual") !== fSource) return false;
      if (fAccount && !(p.accountIds || []).map(String).includes(fAccount))
        return false;
      const d = dateOf(p);
      return d >= from && d < to;
    });
    const by: Record<string, (a: SocialPost, b: SocialPost) => number> = {
      newest: (a, b) => dateOf(b) - dateOf(a),
      oldest: (a, b) => dateOf(a) - dateOf(b),
      engagement: (a, b) => engagementOf(b) - engagementOf(a),
      likes: (a, b) => (b.engagement?.likes || 0) - (a.engagement?.likes || 0),
      views: (a, b) => (b.engagement?.views || 0) - (a.engagement?.views || 0),
      caption: (a, b) => (a.caption || "").localeCompare(b.caption || ""),
    };
    return [...list].sort(by[sort] || by.newest);
  }, [posts, q, fPlatform, fType, fSource, fAccount, fFrom, fTo, sort]);

  const fetchPosts = useCallback(async () => {
    setLoading(true);
    try {
      const params = filter !== "ALL" ? { status: filter } : {};
      const res = await socialAPI.getPosts(params);
      setPosts(res.data);
    } catch {
      toast({ title: "Failed to load posts", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [filter, toast]);

  useEffect(() => {
    fetchPosts();
  }, [fetchPosts]);

  const handleSubmitForApproval = async (post: SocialPost) => {
    setActionLoading(true);
    try {
      await socialAPI.submitPost(post._id);
      toast({ title: "Submitted for approval" });
      await fetchPosts();
      onStatsChange();
    } catch (err: any) {
      toast({
        title: "Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleApprove = async () => {
    if (!approvalDialogPost) return;
    setActionLoading(true);
    try {
      await socialAPI.approvePost(approvalDialogPost._id);
      toast({
        title: "Post approved!",
        description: "It will be published at the scheduled time.",
      });
      setApprovalDialogPost(null);
      await fetchPosts();
      onStatsChange();
    } catch (err: any) {
      toast({
        title: "Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleReject = async () => {
    if (!rejectionDialogPost || !rejectionReason.trim()) return;
    setActionLoading(true);
    try {
      await socialAPI.rejectPost(rejectionDialogPost._id, rejectionReason);
      toast({ title: "Post rejected" });
      setRejectionDialogPost(null);
      setRejectionReason("");
      await fetchPosts();
      onStatsChange();
    } catch (err: any) {
      toast({
        title: "Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await socialAPI.deletePost(deleteId);
      toast({ title: "Post deleted" });
      setDeleteId(null);
      await fetchPosts();
      onStatsChange();
    } catch (err: any) {
      toast({
        title: "Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setDeleting(false);
    }
  };

  const handlePublishNow = async (post: SocialPost) => {
    setActionLoading(true);
    try {
      await socialAPI.publishPost(post._id);
      toast({ title: "Publishing started!" });
      setTimeout(fetchPosts, 3000);
    } catch (err: any) {
      toast({
        title: "Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full">
      {}
      <div className="flex flex-wrap items-center gap-2 px-1 py-3">
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          title="Status"
          className={cn(
            "h-9 border-2 border-black bg-white px-2 text-xs font-medium outline-none",
            filter !== "ALL" && "bg-[#FFF1E6]",
          )}
        >
          {FILTER_TABS.map((t) => (
            <option key={t.id} value={t.id}>
              {t.id === "ALL" ? "All statuses" : t.label}
            </option>
          ))}
        </select>

        <div className="flex h-9 min-w-[180px] flex-1 items-center gap-2 border-2 border-black bg-white px-2.5">
          <Search className="h-3.5 w-3.5 shrink-0" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search caption or hashtags…"
            className="w-full bg-transparent text-xs outline-none"
          />
        </div>

        <Popover>
          <PopoverTrigger asChild>
            <button className="flex h-9 items-center gap-1.5 border-2 border-black bg-white px-3 text-xs font-medium hover:bg-[#FFDE00]">
              <Filter className="h-3.5 w-3.5" /> Filters
              {activeFilters - (q ? 1 : 0) > 0 && (
                <span className="ml-0.5 min-w-4 bg-[#024BAB] px-1 text-center text-[10px] text-white">
                  {activeFilters - (q ? 1 : 0)}
                </span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 space-y-3 p-3">
            <div className="grid grid-cols-2 gap-2">
              {[
                {
                  v: fPlatform,
                  set: setFPlatform,
                  all: "All platforms",
                  opts: [
                    ["instagram", "Instagram"],
                    ["facebook", "Facebook"],
                    ["linkedin", "LinkedIn"],
                    ["youtube", "YouTube"],
                  ],
                },
                {
                  v: fType,
                  set: setFType,
                  all: "All types",
                  opts: [
                    ["image", "Image"],
                    ["carousel", "Carousel"],
                    ["reel", "Reel"],
                  ],
                },
                {
                  v: fSource,
                  set: setFSource,
                  all: "All sources",
                  opts: [
                    ["manual", "Created here"],
                    ["autopilot", "Autopilot"],
                    ["imported", "Imported"],
                  ],
                },
                {
                  v: fAccount,
                  set: setFAccount,
                  all: "All accounts",
                  opts: accounts.map((a) => [a._id, a.accountName]),
                },
              ].map((f) => (
                <select
                  key={f.all}
                  value={f.v}
                  onChange={(e) => f.set(e.target.value)}
                  className={cn(
                    "h-9 w-full border-2 border-black bg-white px-2 text-xs outline-none",
                    f.v && "bg-[#FFF1E6]",
                  )}
                >
                  <option value="">{f.all}</option>
                  {f.opts.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[10px] uppercase tracking-wider text-muted-foreground">
                From
                <input
                  type="date"
                  value={fFrom}
                  onChange={(e) => setFFrom(e.target.value)}
                  className="mt-0.5 h-9 w-full border-2 border-black bg-white px-2 text-xs normal-case outline-none"
                />
              </label>
              <label className="text-[10px] uppercase tracking-wider text-muted-foreground">
                To
                <input
                  type="date"
                  value={fTo}
                  onChange={(e) => setFTo(e.target.value)}
                  className="mt-0.5 h-9 w-full border-2 border-black bg-white px-2 text-xs normal-case outline-none"
                />
              </label>
            </div>
            <label className="block text-[10px] uppercase tracking-wider text-muted-foreground">
              Sort by
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value)}
                className="mt-0.5 h-9 w-full border-2 border-black bg-white px-2 text-xs normal-case outline-none"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="engagement">Most engagement</option>
                <option value="likes">Most likes</option>
                <option value="views">Most views</option>
                <option value="caption">Caption A–Z</option>
              </select>
            </label>
            {activeFilters > 0 && (
              <button
                onClick={clearFilters}
                className="h-8 w-full border-2 border-black bg-white text-xs font-medium hover:bg-[#FFDE00]"
              >
                Clear all filters
              </button>
            )}
          </PopoverContent>
        </Popover>

        <span className="text-xs text-muted-foreground whitespace-nowrap">
          {visiblePosts.length === posts.length
            ? `${posts.length} posts`
            : `${visiblePosts.length} of ${posts.length}`}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={fetchPosts}
          title="Refresh"
        >
          <RefreshCw className="w-4 h-4" />
        </Button>
        <Button
          size="sm"
          className="bg-primary text-white hover:bg-purple-700"
          onClick={() => {
            setEditingPost(null);
            setWizardOpen(true);
          }}
        >
          <Plus className="w-4 h-4 mr-1" /> New Post
        </Button>
      </div>

      {}
      <div>
        {loading ? (
          <ContentSkeleton />
        ) : visiblePosts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
            <Calendar className="w-10 h-10 text-muted-foreground/30" />
            <p className="text-sm text-muted-foreground">
              {posts.length ? (
                "No posts match these filters."
              ) : (
                <>
                  No posts yet. Click <strong>New Post</strong> to schedule your
                  first one.
                </>
              )}
            </p>
          </div>
        ) : (
          <div className="mt-4 border-2 border-black bg-white overflow-x-auto">
            <table className="w-full text-sm min-w-[820px]">
              <thead>
                <tr className="bg-[#024BAB] text-white text-[11px] uppercase tracking-wider">
                  <th className="text-left px-3 py-2.5 font-medium">Post</th>
                  <th className="text-left px-3 py-2.5 font-medium">Status</th>
                  <th className="text-left px-3 py-2.5 font-medium">
                    Platforms
                  </th>
                  <th className="text-left px-3 py-2.5 font-medium">Date</th>
                  <th className="text-left px-3 py-2.5 font-medium">By</th>
                  <th className="text-right px-3 py-2.5 font-medium">Likes</th>
                  <th className="px-3 py-2.5 w-24" />
                </tr>
              </thead>
              <tbody>
                {visiblePosts.map((post) => {
                  const cfg = STATUS_CONFIG[post.status] || STATUS_CONFIG.DRAFT;
                  const StatusIcon = cfg.icon;
                  const when =
                    post.postedAt || post.scheduledAt || post.createdAt;
                  const canEdit = canEditPost(post, isAdmin);
                  const canDelete = !["POSTING", "POSTED"].includes(post.status);
                  return (
                    <tr
                      key={post._id}
                      className="border-b border-black/10 hover:bg-black/[0.03] cursor-pointer"
                      onClick={() => setViewingPost(post)}
                    >
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-3 min-w-0">
                          {post.imageUrl ? (
                            <img
                              referrerPolicy="no-referrer"
                              src={post.imageUrl}
                              alt=""
                              className="w-10 h-10 object-cover shrink-0 border-2 border-black rounded-full"
                            />
                          ) : (
                            <div className="w-10 h-10 shrink-0 bg-purple-100 border-2 border-black flex items-center justify-center rounded-full">
                              <ImageIcon className="w-4 h-4 text-purple-400" />
                            </div>
                          )}
                          <div className="min-w-0 max-w-[320px]">
                            <p className="text-xs font-medium text-black line-clamp-2 leading-snug">
                              {post.caption || "(no caption)"}
                            </p>
                            {post.status === "REJECTED" &&
                              post.rejectionReason && (
                                <p className="text-[10px] text-red-600 truncate">
                                  Rejected: {post.rejectionReason}
                                </p>
                              )}
                            {["FAILED", "PARTIALLY_POSTED"].includes(
                              post.status,
                            ) &&
                              post.failureReason && (
                                <p className="text-[10px] text-red-600 truncate">
                                  Failed: {post.failureReason}
                                </p>
                              )}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border ${cfg.color}`}
                        >
                          <StatusIcon
                            className={`w-3 h-3 ${post.status === "POSTING" ? "animate-spin" : ""}`}
                          />
                          {cfg.label}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1.5">
                          {post.platforms.includes("facebook") && (
                            <Facebook className="w-4 h-4 text-blue-600" />
                          )}
                          {post.platforms.includes("instagram") && (
                            <Instagram className="w-4 h-4 text-pink-600" />
                          )}
                          {post.platforms.includes("linkedin") && (
                            <LinkedInIcon className="w-4 h-4" />
                          )}
                          {post.platforms.includes("youtube") && (
                            <Youtube className="w-4 h-4 text-red-600" />
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-xs text-black whitespace-nowrap">
                        {format(new Date(when), "dd MMM yyyy, h:mm a")}
                      </td>
                      <td className="px-3 py-2 text-xs text-black whitespace-nowrap">
                        {post.createdBy?.name || "—"}
                      </td>
                      <td className="px-3 py-2 text-xs text-right tabular-nums">
                        {post.engagement?.likes ?? "—"}
                      </td>
                      <td
                        className="px-3 py-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 w-7 p-0"
                            title="View"
                            onClick={() => setViewingPost(post)}
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 w-7 p-0"
                                title="Actions"
                              >
                                <MoreVertical className="w-3.5 h-3.5" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              align="end"
                              className="border-2 border-black"
                            >
                              {canEdit && (
                                <DropdownMenuItem
                                  className="gap-2 text-xs cursor-pointer"
                                  onSelect={() => {
                                    setEditingPost(post);
                                    setWizardOpen(true);
                                  }}
                                >
                                  <Pencil className="w-3.5 h-3.5" /> Edit
                                </DropdownMenuItem>
                              )}
                              {["DRAFT", "REJECTED"].includes(post.status) && (
                                <DropdownMenuItem
                                  className="gap-2 text-xs cursor-pointer"
                                  disabled={actionLoading}
                                  onSelect={() => handleSubmitForApproval(post)}
                                >
                                  <Send className="w-3.5 h-3.5" /> Submit for
                                  approval
                                </DropdownMenuItem>
                              )}
                              {isAdmin &&
                                post.status === "PENDING_APPROVAL" && (
                                  <>
                                    <DropdownMenuItem
                                      className="gap-2 text-xs cursor-pointer text-emerald-700"
                                      disabled={actionLoading}
                                      onSelect={() =>
                                        setApprovalDialogPost(post)
                                      }
                                    >
                                      <ThumbsUp className="w-3.5 h-3.5" />{" "}
                                      Approve
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      className="gap-2 text-xs cursor-pointer text-red-600"
                                      disabled={actionLoading}
                                      onSelect={() => {
                                        setRejectionDialogPost(post);
                                        setRejectionReason("");
                                      }}
                                    >
                                      <ThumbsDown className="w-3.5 h-3.5" />{" "}
                                      Reject
                                    </DropdownMenuItem>
                                  </>
                                )}
                              {isAdmin &&
                                [
                                  "SCHEDULED",
                                  "FAILED",
                                  "APPROVED",
                                  "PARTIALLY_POSTED",
                                ].includes(post.status) && (
                                  <DropdownMenuItem
                                    className="gap-2 text-xs cursor-pointer text-[#024BAB]"
                                    disabled={actionLoading}
                                    onSelect={() => handlePublishNow(post)}
                                  >
                                    <Zap className="w-3.5 h-3.5" /> Post now
                                  </DropdownMenuItem>
                                )}
                              {canDelete && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    className="gap-2 text-xs cursor-pointer text-red-600"
                                    onSelect={() => setDeleteId(post._id)}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" /> Delete
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {}
      {wizardOpen && (
        <PostWizard
          open={wizardOpen}
          onClose={() => setWizardOpen(false)}
          editingPost={editingPost}
          toast={toast}
          onSaved={async () => {
            await fetchPosts();
            onStatsChange();
          }}
        />
      )}

      {}
      {viewingPost && (
        <PostDetailModal
          post={viewingPost}
          isAdmin={isAdmin}
          onEdit={() => {
            setEditingPost(viewingPost);
            setViewingPost(null);
            setWizardOpen(true);
          }}
          onClose={() => setViewingPost(null)}
          onApprove={() => {
            setApprovalDialogPost(viewingPost);
            setViewingPost(null);
          }}
          onReject={() => {
            setRejectionDialogPost(viewingPost);
            setRejectionReason("");
            setViewingPost(null);
          }}
        />
      )}

      {}
      <AlertDialog
        open={!!approvalDialogPost}
        onOpenChange={() => setApprovalDialogPost(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <ThumbsUp className="w-5 h-5 text-green-600" /> Approve Post?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This post will be scheduled for publishing at{" "}
              <strong>
                {approvalDialogPost
                  ? format(
                      new Date(approvalDialogPost.scheduledAt),
                      "dd MMM yyyy, h:mm a",
                    )
                  : ""}
              </strong>
              .
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleApprove}
              disabled={actionLoading}
              className="bg-green-600 hover:bg-green-700 text-white"
            >
              {actionLoading && (
                <Loader2 className="w-4 h-4 animate-spin mr-1" />
              )}{" "}
              Approve
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {}
      <Dialog
        open={!!rejectionDialogPost}
        onOpenChange={() => setRejectionDialogPost(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ThumbsDown className="w-5 h-5 text-red-500" /> Reject Post
            </DialogTitle>
          </DialogHeader>
          <div className="py-2">
            <Label>
              Reason for rejection <span className="text-red-500">*</span>
            </Label>
            <Textarea
              placeholder="Tell the creator why this post is being rejected..."
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              rows={3}
              className="mt-1"
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRejectionDialogPost(null)}
            >
              Cancel
            </Button>
            <Button
              onClick={handleReject}
              disabled={actionLoading || !rejectionReason.trim()}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {actionLoading && (
                <Loader2 className="w-4 h-4 animate-spin mr-1" />
              )}{" "}
              Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {}
      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Post?</AlertDialogTitle>
            <AlertDialogDescription>
              This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={deleting}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {deleting && <Loader2 className="w-4 h-4 animate-spin mr-1" />}{" "}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

const CAL_STATUS_DOT: Record<string, string> = {
  DRAFT: "bg-gray-400",
  PENDING_APPROVAL: "bg-[#FB923C]",
  APPROVED: "bg-[#0EA5E9]",
  REJECTED: "bg-[#EF4444]",
  SCHEDULED: "bg-[#A855F7]",
  POSTING: "bg-[#0EA5E9]",
  POSTED: "bg-[#00C48C]",
  PARTIALLY_POSTED: "bg-[#FBBF24]",
  FAILED: "bg-[#EF4444]",
};

function CalendarTab({ isAdmin, toast }: { isAdmin: boolean; toast: any }) {
  const [editingPost, setEditingPost] = useState<SocialPost | null>(null);
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [viewingPost, setViewingPost] = useState<SocialPost | null>(null);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await socialAPI.getPosts({});
      setPosts(res.data);
    } catch {
      toast({ title: "Failed to load posts", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const getPostsForDate = (date: Date) =>
    posts
      .filter(
        (p) => new Date(p.scheduledAt).toDateString() === date.toDateString(),
      )
      .sort(
        (a, b) =>
          new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime(),
      );

  const monthStart = startOfMonth(currentDate);
  const monthEnd = endOfMonth(currentDate);
  const daysInMonth = eachDayOfInterval({ start: monthStart, end: monthEnd });
  const leadingEmptyDays = monthStart.getDay();

  const upcomingCount = posts.filter(
    (p) =>
      ["SCHEDULED", "APPROVED"].includes(p.status) &&
      !isPast(new Date(p.scheduledAt)),
  ).length;
  const draftCount = posts.filter((p) =>
    ["DRAFT", "PENDING_APPROVAL"].includes(p.status),
  ).length;

  const selectedDayPosts = selectedDate ? getPostsForDate(selectedDate) : [];

  return (
    <div className="p-6 overflow-y-auto h-full space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <span className="border-2 border-black bg-[#A855F7] text-white px-3 py-1.5 text-xs font-medium flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5" /> {upcomingCount} Upcoming
          </span>
          <span className="border-2 border-black bg-gray-200 text-black px-3 py-1.5 text-xs font-medium flex items-center gap-1.5">
            <Pencil className="w-3.5 h-3.5" /> {draftCount} In Draft/Review
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() =>
              setCurrentDate(
                new Date(currentDate.getFullYear(), currentDate.getMonth() - 1),
              )
            }
            className="w-8 h-8 border-2 border-black bg-white hover:bg-black hover:text-white transition-colors flex items-center justify-center"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="font-display font-medium text-base text-black min-w-[130px] text-center">
            {format(currentDate, "MMMM yyyy")}
          </span>
          <button
            onClick={() =>
              setCurrentDate(
                new Date(currentDate.getFullYear(), currentDate.getMonth() + 1),
              )
            }
            className="w-8 h-8 border-2 border-black bg-white hover:bg-black hover:text-white transition-colors flex items-center justify-center"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            onClick={() => setCurrentDate(new Date())}
            className="border-2 border-black bg-white px-3 py-1.5 text-xs font-medium hover:bg-black hover:text-white transition-colors"
          >
            Today
          </button>
        </div>
      </div>

      {loading ? (
        <ContentSkeleton />
      ) : (
        <div className="border-2 border-black bg-white">
          <div className="grid grid-cols-7 border-b-2 border-black bg-primary">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <div
                key={d}
                className="text-center text-[10px] font-medium uppercase tracking-widest text-white py-2 border-r border-white/10 last:border-r-0"
              >
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {Array.from({ length: leadingEmptyDays }).map((_, i) => (
              <div
                key={`empty-${i}`}
                className="min-h-24 border-r border-b border-black/10 bg-gray-50/50"
              />
            ))}
            {daysInMonth.map((date, idx) => {
              const dayPosts = getPostsForDate(date);
              const isCurrentDay = isToday(date);
              return (
                <div
                  key={`day-${idx}`}
                  onClick={() => setSelectedDate(date)}
                  className={cn(
                    "min-h-24 border-r border-b border-black/10 p-1.5 flex flex-col gap-1 cursor-pointer transition-colors hover:bg-primary/5",
                    isCurrentDay && "bg-[#FFDE00]/20",
                  )}
                >
                  <span
                    className={cn(
                      "text-xs font-medium w-5 h-5 flex items-center justify-center shrink-0",
                      isCurrentDay && "bg-primary text-white",
                    )}
                  >
                    {format(date, "d")}
                  </span>
                  <div className="space-y-0.5 flex-1 overflow-hidden">
                    {dayPosts.slice(0, 3).map((p) => (
                      <div
                        key={p._id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setViewingPost(p);
                        }}
                        className="flex items-center gap-1 text-[10px] font-medium truncate px-1 py-0.5 border border-black/10 bg-white hover:border-black transition-colors"
                        title={p.caption}
                      >
                        <span
                          className={cn(
                            "w-1.5 h-1.5 rounded-full shrink-0",
                            CAL_STATUS_DOT[p.status] || "bg-gray-400",
                          )}
                        />
                        <span className="truncate">
                          {format(new Date(p.scheduledAt), "h:mma")} ·{" "}
                          {p.caption || "Untitled"}
                        </span>
                      </div>
                    ))}
                    {dayPosts.length > 3 && (
                      <div className="text-[9px] text-muted-foreground font-medium px-1">
                        +{dayPosts.length - 3} more
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {}
      <div className="flex items-center gap-3 flex-wrap text-[11px] font-medium text-black">
        {Object.entries(STATUS_CONFIG).map(([key, cfg]) => (
          <span key={key} className="flex items-center gap-1.5">
            <span
              className={cn(
                "w-2.5 h-2.5 rounded-full",
                CAL_STATUS_DOT[key] || "bg-gray-400",
              )}
            />
            {cfg.label}
          </span>
        ))}
      </div>

      {}
      {selectedDate && (
        <Dialog open onOpenChange={() => setSelectedDate(null)}>
          <DialogContent className="max-w-md max-h-[80vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Calendar className="w-4 h-4" />
                {format(selectedDate, "EEEE, dd MMM yyyy")}
              </DialogTitle>
            </DialogHeader>
            {selectedDayPosts.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                No posts scheduled on this day.
              </p>
            ) : (
              <div className="space-y-2 py-1">
                {selectedDayPosts.map((p) => {
                  const cfg = STATUS_CONFIG[p.status] || STATUS_CONFIG.DRAFT;
                  const StatusIcon = cfg.icon;
                  return (
                    <button
                      key={p._id}
                      onClick={() => {
                        setViewingPost(p);
                        setSelectedDate(null);
                      }}
                      className="w-full flex items-center gap-3 p-2.5 border-2 border-black hover:bg-primary/5 transition-colors text-left"
                    >
                      {p.imageUrl ? (
                        <img
                          referrerPolicy="no-referrer"
                          src={p.imageUrl}
                          alt=""
                          className="w-10 h-10 object-cover shrink-0 border border-black"
                        />
                      ) : (
                        <div className="w-10 h-10 shrink-0 bg-purple-100 border border-black flex items-center justify-center">
                          <ImageIcon className="w-4 h-4 text-purple-400" />
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">
                          {p.caption || "Untitled"}
                        </p>
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full border mt-1 ${cfg.color}`}
                        >
                          <StatusIcon className="w-2.5 h-2.5" />
                          {cfg.label}
                        </span>
                      </div>
                      <span className="text-[10px] font-medium text-muted-foreground shrink-0">
                        {format(new Date(p.scheduledAt), "h:mm a")}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}

      {viewingPost && (
        <PostDetailModal
          post={viewingPost}
          isAdmin={isAdmin}
          readOnly
          onEdit={() => {
            setEditingPost(viewingPost);
            setViewingPost(null);
            setSelectedDate(null);
          }}
          onClose={() => setViewingPost(null)}
          onApprove={() => setViewingPost(null)}
          onReject={() => setViewingPost(null)}
        />
      )}
      {editingPost && (
        <PostWizard
          open
          onClose={() => setEditingPost(null)}
          editingPost={editingPost}
          toast={toast}
          onSaved={fetchAll}
        />
      )}
    </div>
  );
}

function PostWizard({
  open,
  onClose,
  editingPost,
  toast,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  editingPost: SocialPost | null;
  toast: any;
  onSaved: () => void;
}) {
  const { user: currentUser } = useAuth();
  const [step, setStep] = useState<WizardStep>(1);
  const [saving, setSaving] = useState(false);
  const [draftRecovered, setDraftRecovered] = useState(false);

  const DRAFT_KEY = "social_wizard_draft";
  const isNew = !editingPost;

  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [users, setUsers] = useState<{ _id: string; name: string }[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(true);

  // Restore from localStorage for new posts only
  const savedDraft = isNew
    ? (() => {
        try {
          return JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
        } catch {
          return null;
        }
      })()
    : null;

  const [accountIds, setAccountIds] = useState<string[]>(
    editingPost?.accountIds || savedDraft?.accountIds || [],
  );
  const [postType, setPostType] = useState<PostType>(
    editingPost?.postType || savedDraft?.postType || "image",
  );
  const [imageUrl, setImageUrl] = useState(
    editingPost?.imageUrl || savedDraft?.imageUrl || "",
  );
  const [mediaUrlInputs, setMediaUrlInputs] = useState<string[]>(
    editingPost?.mediaUrls?.length
      ? editingPost.mediaUrls
      : savedDraft?.mediaUrlInputs || ["", ""],
  );
  const [videoUrl, setVideoUrl] = useState(
    editingPost?.videoUrl || savedDraft?.videoUrl || "",
  );
  const [coverImageUrl, setCoverImageUrl] = useState(
    editingPost?.coverImageUrl || savedDraft?.coverImageUrl || "",
  );

  const [yt, setYt] = useState<YouTubeOptions>(() =>
    youtubeOptions(editingPost || savedDraft?.yt),
  );

  const [caption, setCaption] = useState(
    editingPost?.caption || savedDraft?.caption || "",
  );
  const [hashtagInput, setHashtagInput] = useState(
    editingPost?.hashtags.join(" ") || savedDraft?.hashtagInput || "",
  );

  const [scheduledDate, setScheduledDate] = useState(
    editingPost
      ? format(new Date(editingPost.scheduledAt), "yyyy-MM-dd")
      : savedDraft?.scheduledDate || "",
  );
  const [scheduledTime, setScheduledTime] = useState(
    editingPost
      ? format(new Date(editingPost.scheduledAt), "HH:mm")
      : savedDraft?.scheduledTime || "09:00",
  );
  const [scheduledBy, setScheduledBy] = useState(
    editingPost?.scheduledBy?._id ||
      savedDraft?.scheduledBy ||
      currentUser?.id ||
      "",
  );

  // Show recovery banner if draft had meaningful content
  useEffect(() => {
    if (
      savedDraft &&
      (savedDraft.caption || savedDraft.imageUrl || savedDraft.videoUrl)
    ) {
      setDraftRecovered(true);
    }
  }, []); // eslint-disable-line

  // Auto-save to localStorage on every change (new posts only)
  useEffect(() => {
    if (!isNew) return;
    const draft = {
      accountIds,
      postType,
      imageUrl,
      mediaUrlInputs,
      videoUrl,
      coverImageUrl,
      yt,
      caption,
      hashtagInput,
      scheduledDate,
      scheduledTime,
      scheduledBy,
    };
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }, [
    accountIds,
    postType,
    imageUrl,
    mediaUrlInputs,
    videoUrl,
    coverImageUrl,
    yt,
    caption,
    hashtagInput,
    scheduledDate,
    scheduledTime,
    scheduledBy,
    isNew,
  ]);

  useEffect(() => {
    (async () => {
      setLoadingMeta(true);
      try {
        const [accRes, userRes] = await Promise.all([
          socialAPI.getAccounts(),
          // Only admins may list users; everyone else schedules as themselves.
          usersAPI.getAll().catch(() => ({ data: [] as any[] })),
        ]);
        setAccounts(accRes.data.filter((a: SocialAccount) => a.isActive));
        const list = [...userRes.data];
        for (const u of [
          editingPost?.scheduledBy,
          currentUser && { _id: currentUser.id, name: currentUser.name },
        ])
          if (u?._id && !list.some((x: any) => x._id === u._id)) list.push(u);
        setUsers(list);
      } catch {
        toast({
          title: "Failed to load accounts/users",
          variant: "destructive",
        });
      } finally {
        setLoadingMeta(false);
      }
    })();
  }, [toast]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleAccount = (id: string) => {
    setAccountIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const platforms = Array.from(
    new Set(
      accounts.filter((a) => accountIds.includes(a._id)).map((a) => a.platform),
    ),
  );

  const toYouTube = platforms.includes("youtube");
  // YouTube only takes videos.
  useEffect(() => {
    if (toYouTube) setPostType("reel");
  }, [toYouTube]);

  const hashtags = hashtagInput
    .split(/[\s,]+/)
    .map((h) => h.trim())
    .filter(Boolean)
    .map((h) => (h.startsWith("#") ? h : `#${h}`));

  const mediaUrls = mediaUrlInputs.map((m) => m.trim()).filter(Boolean);

  const updateMediaUrl = (index: number, value: string) => {
    setMediaUrlInputs((prev) => prev.map((m, i) => (i === index ? value : m)));
  };
  const addMediaUrlField = () => setMediaUrlInputs((prev) => [...prev, ""]);
  const removeMediaUrlField = (index: number) =>
    setMediaUrlInputs((prev) => prev.filter((_, i) => i !== index));

  const mediaValid =
    postType === "image"
      ? !!imageUrl.trim()
      : postType === "carousel"
        ? mediaUrls.length >= 2
        : !!videoUrl.trim();

  const handleSave = async () => {
    if (!caption.trim() || !accountIds.length || !scheduledDate) return;

    setSaving(true);
    try {
      const scheduledAt = new Date(
        `${scheduledDate}T${scheduledTime}:00`,
      ).toISOString();
      const payload = {
        caption: caption.trim(),
        imageUrl: postType === "image" ? imageUrl.trim() : "",
        hashtags,
        platforms,
        accountIds,
        postType,
        mediaUrls: postType === "carousel" ? mediaUrls : [],
        videoUrl: postType === "reel" ? videoUrl.trim() : "",
        coverImageUrl: postType === "reel" ? coverImageUrl.trim() : "",
        ...yt,
        scheduledAt,
        scheduledBy,
      };

      if (editingPost) {
        await socialAPI.updatePost(editingPost._id, payload);
        toast({ title: "Post updated" });
      } else {
        await socialAPI.createPost(payload);
        localStorage.removeItem(DRAFT_KEY);
        toast({ title: "Post created as Draft" });
      }
      onClose();
      await onSaved();
    } catch (err: any) {
      toast({
        title: "Failed to save post",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const fullCaption = hashtags.length
    ? `${caption}\n\n${hashtags.join(" ")}`
    : caption;

  const previewImage =
    postType === "reel"
      ? coverImageUrl
      : postType === "image"
        ? imageUrl
        : mediaUrls[0];

  const selectedAccounts = accounts.filter((a) => accountIds.includes(a._id));

  const stepValid = (() => {
    if (step === 1) return accountIds.length > 0;
    if (step === 2) return mediaValid;
    if (step === 3) return caption.trim().length > 0;
    if (step === 4) return !!scheduledDate && !!scheduledBy;
    return true;
  })();

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-xl max-h-[90vh] flex flex-col p-0 gap-0">
        <DialogHeader className="px-6 pt-5 pb-4 border-b border-border shrink-0">
          <DialogTitle className="flex items-center gap-2 font-display">
            <div className="w-6 h-6 bg-primary border-2 border-black flex items-center justify-center shrink-0">
              <Instagram className="w-3.5 h-3.5 text-white" />
            </div>
            {editingPost ? "Edit Post" : "New Post"}
            <span className="ml-auto text-xs font-medium text-muted-foreground border-2 border-black px-2 py-0.5">
              Step {step} / 5
            </span>
          </DialogTitle>
          <div className="flex gap-1 mt-2">
            {[1, 2, 3, 4, 5].map((s) => (
              <div
                key={s}
                className={`h-2 flex-1 border border-black ${s <= step ? "bg-primary" : "bg-muted"}`}
              />
            ))}
          </div>
        </DialogHeader>

        {draftRecovered && isNew && (
          <div className="mx-6 mt-3 flex items-center gap-2 p-2.5 bg-amber-50 border border-amber-300 rounded text-xs text-amber-800">
            <Info className="w-3.5 h-3.5 shrink-0 text-amber-600" />
            <span className="flex-1">
              Draft recovered from your last session.
            </span>
            <button
              className="font-medium underline shrink-0"
              onClick={() => {
                localStorage.removeItem(DRAFT_KEY);
                setDraftRecovered(false);
                setAccountIds([]);
                setPostType("image");
                setImageUrl("");
                setMediaUrlInputs(["", ""]);
                setVideoUrl("");
                setCoverImageUrl("");
                setYt(youtubeOptions());
                setCaption("");
                setHashtagInput("");
                setScheduledDate("");
                setScheduledTime("09:00");
              }}
            >
              Discard
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-6 py-5 min-h-0 space-y-4">
          {loadingMeta ? (
            <ContentSkeleton rows={3} />
          ) : (
            <>
              {}
              {step === 1 && (
                <>
                  <Label className="mb-1 block">
                    Post to which account(s)?{" "}
                    <span className="text-red-500">*</span>
                  </Label>
                  {accounts.length === 0 ? (
                    <div className="flex items-start gap-2 p-3 bg-orange-50 border border-orange-200 rounded-lg">
                      <AlertCircle className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                      <p className="text-xs text-orange-700">
                        No connected accounts yet. Go to "Connected Accounts"
                        and connect Facebook, Instagram, LinkedIn or YouTube first.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {["facebook", "instagram", "linkedin", "youtube"].map((platform) => {
                        const list = accounts.filter(
                          (a) => a.platform === platform,
                        );
                        if (!list.length) return null;
                        return (
                          <div key={platform}>
                            <p className="text-[11px] font-medium text-muted-foreground uppercase mb-1">
                              {platform === "facebook"
                                ? "Facebook Pages"
                                : platform === "linkedin"
                                  ? "LinkedIn Pages"
                                  : platform === "youtube"
                                    ? "YouTube Channels"
                                    : "Instagram"}
                            </p>
                            <div className="space-y-1.5">
                              {list.map((a) => (
                                <button
                                  key={a._id}
                                  onClick={() => toggleAccount(a._id)}
                                  className={`w-full flex items-center gap-2 p-2.5 rounded-lg border-2 transition-all text-left ${
                                    accountIds.includes(a._id)
                                      ? "border-primary-900 bg-primary/5"
                                      : "border-border hover:border-muted-foreground/40"
                                  }`}
                                >
                                  {platform === "facebook" ? (
                                    <Facebook className="w-4 h-4 text-blue-600 shrink-0" />
                                  ) : platform === "linkedin" ? (
                                    <LinkedInIcon className="w-4 h-4 shrink-0" />
                                  ) : platform === "youtube" ? (
                                    <Youtube className="w-4 h-4 text-red-600 shrink-0" />
                                  ) : (
                                    <Instagram className="w-4 h-4 text-purple-600 shrink-0" />
                                  )}
                                  <span className="text-sm font-medium truncate">
                                    {a.accountName}
                                  </span>
                                  {accountIds.includes(a._id) && (
                                    <Check className="w-3.5 h-3.5 ml-auto text-primary-900 shrink-0" />
                                  )}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {}
              {step === 2 && (
                <>
                  <div>
                    <Label className="mb-2 block">Post type</Label>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: "image", label: "Image" },
                          { id: "carousel", label: "Carousel" },
                          { id: "reel", label: "Reel / Video" },
                        ] as { id: PostType; label: string }[]
                      ).map(({ id, label }) => (
                        <button
                          key={id}
                          onClick={() => setPostType(id)}
                          disabled={toYouTube && id !== "reel"}
                          className={`py-2.5 rounded-lg border-2 text-sm font-medium transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                            postType === id
                              ? "border-primary-900 bg-primary/5 text-primary-900"
                              : "border-border text-muted-foreground hover:border-muted-foreground/40"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {toYouTube && (
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        YouTube only takes videos. Vertical videos up to 3
                        minutes become Shorts.
                      </p>
                    )}
                  </div>

                  {postType === "image" && (
                    <div>
                      <Label className="flex items-center gap-1.5 mb-1">
                        <ImageIcon className="w-3.5 h-3.5" /> Image{" "}
                        <span className="text-red-500">*</span>
                      </Label>
                      <MediaUpload
                        kind="image"
                        rule="feed"
                        strict={platforms.includes("instagram")}
                        value={imageUrl ? [imageUrl] : []}
                        onChange={(u) => setImageUrl(u[0] || "")}
                      />
                    </div>
                  )}

                  {postType === "carousel" && (
                    <div>
                      <Label className="flex items-center gap-1.5 mb-1">
                        <ImageIcon className="w-3.5 h-3.5" /> Images{" "}
                        <span className="text-red-500">*</span>
                        <span className="text-muted-foreground text-xs font-normal">
                          (at least 2)
                        </span>
                      </Label>
                      <MediaUpload
                        kind="image"
                        rule="feed"
                        strict={platforms.includes("instagram")}
                        multiple
                        value={mediaUrlInputs}
                        onChange={setMediaUrlInputs}
                      />
                    </div>
                  )}

                  {postType === "reel" && (
                    <>
                      <div>
                        <Label className="mb-1 block">
                          Video <span className="text-red-500">*</span>
                        </Label>
                        <MediaUpload
                          kind="video"
                          rule={
                            platforms.some((p) => p !== "youtube")
                              ? "reel"
                              : undefined
                          }
                          value={videoUrl ? [videoUrl] : []}
                          onChange={(u) => setVideoUrl(u[0] || "")}
                        />
                      </div>
                      <div>
                        <Label className="flex items-center gap-1.5 mb-1">
                          <ImageIcon className="w-3.5 h-3.5" /> Cover Image
                          <span className="text-muted-foreground text-xs font-normal">
                            (optional)
                          </span>
                        </Label>
                        <MediaUpload
                          kind="image"
                          value={coverImageUrl ? [coverImageUrl] : []}
                          onChange={(u) => setCoverImageUrl(u[0] || "")}
                          label="Upload cover"
                        />
                      </div>
                    </>
                  )}
                </>
              )}

              {}
              {step === 3 && (
                <>
                  <div>
                    <Label>
                      Caption <span className="text-red-500">*</span>
                    </Label>
                    <Textarea
                      placeholder="Write your post caption here..."
                      value={caption}
                      onChange={(e) => setCaption(e.target.value)}
                      rows={5}
                      className="mt-1"
                    />
                    <p className="text-[11px] text-muted-foreground mt-1 text-right">
                      {caption.length} chars
                    </p>
                  </div>

                  <div>
                    <Label className="flex items-center gap-1.5">
                      <Hash className="w-3.5 h-3.5" /> Hashtags
                      <span className="text-muted-foreground text-xs font-normal">
                        (optional)
                      </span>
                    </Label>
                    <Input
                      placeholder="#branding #marketing #growth"
                      value={hashtagInput}
                      onChange={(e) => setHashtagInput(e.target.value)}
                      className="mt-1"
                    />
                    {hashtags.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {hashtags.map((h) => (
                          <span
                            key={h}
                            className="text-[10px] bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full"
                          >
                            {h}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {toYouTube && <YouTubeFields value={yt} onChange={setYt} />}
                </>
              )}

              {}
              {step === 4 && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label>
                        Date <span className="text-red-500">*</span>
                      </Label>
                      <Input
                        type="date"
                        value={scheduledDate}
                        onChange={(e) => setScheduledDate(e.target.value)}
                        min={format(new Date(), "yyyy-MM-dd")}
                        className="mt-1"
                      />
                    </div>
                    <div>
                      <Label>Time</Label>
                      <Input
                        type="time"
                        value={scheduledTime}
                        onChange={(e) => setScheduledTime(e.target.value)}
                        className="mt-1"
                      />
                    </div>
                  </div>

                  <div>
                    <Label className="flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5" /> Scheduled by{" "}
                      <span className="text-red-500">*</span>
                    </Label>
                    <select
                      value={scheduledBy}
                      onChange={(e) => setScheduledBy(e.target.value)}
                      className="mt-1 w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
                    >
                      <option value="" disabled>
                        Select a user
                      </option>
                      {users.map((u) => (
                        <option key={u._id} value={u._id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {scheduledDate && (
                    <div className="flex items-center gap-2 p-3 bg-purple-50 border border-purple-100 rounded-lg">
                      <Clock className="w-4 h-4 text-primary-900 shrink-0" />
                      <p className="text-xs text-purple-700">
                        Will be published on{" "}
                        <strong>
                          {format(
                            new Date(`${scheduledDate}T${scheduledTime}`),
                            "EEEE, dd MMM yyyy 'at' h:mm a",
                          )}
                        </strong>
                        {isPast(
                          new Date(`${scheduledDate}T${scheduledTime}`),
                        ) && (
                          <span className="text-orange-600 ml-1">
                            {editingPost?.status === "SCHEDULED"
                              ? "(pick a time in the future)"
                              : "(time is in the past — will post immediately after approval)"}
                          </span>
                        )}
                      </p>
                    </div>
                  )}
                </>
              )}

              {}
              {step === 5 && (
                <>
                  <p className="text-sm font-medium mb-1">Post Preview</p>
                  {}
                  <div className="bg-gray-50 rounded-2xl p-4 border border-border">
                    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden max-w-xs mx-auto shadow-sm">
                      {}
                      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100">
                        <div className="w-7 h-7 rounded-full bg-gradient-to-br from-purple-400 to-pink-400" />
                        <span className="text-xs font-medium">
                          {selectedAccounts[0]?.accountName || "Your Page"}
                        </span>
                      </div>
                      {}
                      {previewImage && (
                        <img
                          referrerPolicy="no-referrer"
                          src={previewImage}
                          alt=""
                          className="w-full object-cover max-h-48"
                          onError={(e) =>
                            ((e.target as HTMLImageElement).style.display =
                              "none")
                          }
                        />
                      )}
                      {}
                      <div className="px-3 py-2">
                        <p className="text-xs text-gray-800 whitespace-pre-wrap">
                          {fullCaption || (
                            <span className="text-gray-400 italic">
                              No caption
                            </span>
                          )}
                        </p>
                        <p className="text-[10px] text-gray-400 mt-1">
                          {scheduledDate
                            ? format(
                                new Date(`${scheduledDate}T${scheduledTime}`),
                                "dd MMM yyyy",
                              )
                            : "Date TBD"}
                        </p>
                      </div>
                    </div>
                  </div>

                  {}
                  <div className="bg-muted/30 rounded-lg p-4 space-y-2">
                    <SummaryRow
                      label="Accounts"
                      value={
                        selectedAccounts.map((a) => a.accountName).join(", ") ||
                        "—"
                      }
                    />
                    <SummaryRow
                      label="Post type"
                      value={
                        postType.charAt(0).toUpperCase() + postType.slice(1)
                      }
                    />
                    <SummaryRow
                      label="Scheduled"
                      value={
                        scheduledDate
                          ? format(
                              new Date(`${scheduledDate}T${scheduledTime}`),
                              "dd MMM yyyy, h:mm a",
                            )
                          : "—"
                      }
                    />
                    <SummaryRow
                      label="Scheduled by"
                      value={
                        users.find((u) => u._id === scheduledBy)?.name || "—"
                      }
                    />
                    {toYouTube && (
                      <SummaryRow
                        label="YouTube"
                        value={`${yt.youtubeTitle.trim() || caption.trim().split("\n")[0].slice(0, 100)} (${yt.youtubePrivacy})`}
                      />
                    )}
                    <SummaryRow
                      label="Hashtags"
                      value={hashtags.length ? hashtags.join(" ") : "None"}
                    />
                  </div>

                  <div className="flex items-start gap-2 p-3 bg-blue-50 border border-blue-100 rounded-lg">
                    <Info className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                    <p className="text-xs text-blue-700">
                      Post will be saved as <strong>Draft</strong>. Submit it
                      for approval before it can be published.
                    </p>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        <DialogFooter className="px-6 py-4 border-t border-border shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              step > 1 ? setStep((s) => (s - 1) as WizardStep) : onClose()
            }
          >
            <ChevronLeft className="w-4 h-4 mr-1" />
            {step === 1 ? "Cancel" : "Back"}
          </Button>
          <Button
            size="sm"
            className="bg-gradient-to-r from-primary-900 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white"
            disabled={saving || loadingMeta || !stepValid}
            onClick={() =>
              step < 5 ? setStep((s) => (s + 1) as WizardStep) : handleSave()
            }
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin mr-1" />}
            {step < 5 ? (
              <>
                <span>Next</span>
                <ChevronRight className="w-4 h-4 ml-1" />
              </>
            ) : (
              <>
                <Check className="w-4 h-4 mr-1" />
                {editingPost ? "Update" : "Save Draft"}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium text-right max-w-48 truncate">{value}</span>
    </div>
  );
}

// Accounts come from the Facebook login on the Integrations page, and only when someone presses Sync.
// A disconnected account stays disconnected through every sync until it is reconnected here.
function AccountsTab({ isAdmin, toast }: { isAdmin: boolean; toast: any }) {
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [disconnected, setDisconnected] = useState<SocialAccount[]>([]);
  const [reconnectingId, setReconnectingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [disconnectId, setDisconnectId] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const syncAbort = useRef<AbortController | null>(null);

  const fetchAccounts = useCallback(async () => {
    try {
      const [on, off] = await Promise.all([
        socialAPI.getAccounts(),
        socialAPI.getDisconnectedAccounts(),
      ]);
      setAccounts(on.data);
      setDisconnected(off.data);
    } catch {
      toast({ title: "Failed to load accounts", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const sync = useCallback(async () => {
    const ctl = new AbortController();
    syncAbort.current = ctl;
    setSyncing(true);
    try {
      await socialAPI.importFromIntegration(ctl.signal);
      setSyncError("");
    } catch (err: any) {
      if (err?.name !== "AbortError")
        setSyncError(
          err.message || "Couldn't fetch accounts from Integrations",
        );
    } finally {
      await fetchAccounts();
      if (syncAbort.current === ctl) setSyncing(false);
    }
  }, [fetchAccounts]);

  const [connectingYouTube, setConnectingYouTube] = useState(false);
  const connectYouTube = async () => {
    setConnectingYouTube(true);
    try {
      const res = await socialAPI.getYouTubeAuthUrl();
      window.location.href = res.data.authUrl;
    } catch (err: any) {
      toast({
        title: "Couldn't connect YouTube",
        description: err.message,
        variant: "destructive",
      });
      setConnectingYouTube(false);
    }
  };

  const stopSync = () => {
    syncAbort.current?.abort();
    syncAbort.current = null;
    setSyncing(false);
    toast({
      title: "Sync stopped",
      description:
        "Accounts already fetched are kept. Press Sync to run it again.",
    });
  };

  const toggleSelected = (id: string) =>
    setSelected((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
    );

  const handleBulkDisconnect = async () => {
    setDisconnecting(true);
    const results = await Promise.allSettled(
      selected.map((id) => socialAPI.disconnectAccount(id)),
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    toast({
      title: failed
        ? "Some accounts could not be disconnected"
        : "Accounts disconnected",
      description: `${selected.length - failed} disconnected${failed ? `, ${failed} failed` : ""}.`,
      variant: failed ? "destructive" : undefined,
    });
    setSelected([]);
    setBulkOpen(false);
    setDisconnecting(false);
    await fetchAccounts();
  };

  useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  const handleReconnect = async (id: string) => {
    setReconnectingId(id);
    try {
      await socialAPI.reconnectAccount(id);
      toast({ title: "Account reconnected" });
      await fetchAccounts();
    } catch {
      toast({ title: "Failed to reconnect", variant: "destructive" });
    } finally {
      setReconnectingId(null);
    }
  };

  const handleDisconnect = async () => {
    if (!disconnectId) return;
    setDisconnecting(true);
    try {
      await socialAPI.disconnectAccount(disconnectId);
      toast({ title: "Account disconnected" });
      setDisconnectId(null);
      await fetchAccounts();
    } catch {
      toast({ title: "Failed to disconnect", variant: "destructive" });
    } finally {
      setDisconnecting(false);
    }
  };

  const noFacebook = /No Facebook account connected/i.test(syncError);
  const groups = [
    {
      label: "Instagram",
      platform: "instagram",
      Icon: Instagram,
      badge:
        "bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600 text-white",
    },
    {
      label: "Facebook Pages",
      platform: "facebook",
      Icon: Facebook,
      badge: "bg-blue-600 text-white",
    },
    {
      label: "LinkedIn",
      platform: "linkedin",
      Icon: LinkedInIcon,
      badge: "bg-white",
    },
    {
      label: "YouTube",
      platform: "youtube",
      Icon: Youtube,
      badge: "bg-red-600 text-white",
    },
  ].map((g) => ({
    ...g,
    items: accounts.filter((a) => a.platform === g.platform),
  }));

  return (
    <div className="p-6 max-w-4xl">
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h2 className="font-medium text-base">Connected Accounts</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Facebook and Instagram come from the account connected on{" "}
            <Link to="/integrations" className="underline underline-offset-2">
              Integrations
            </Link>
            . Connect YouTube here.
          </p>
        </div>
        <div className="flex gap-2">
          {isAdmin && (
            <Button
              variant="outline"
              size="sm"
              onClick={connectYouTube}
              disabled={connectingYouTube}
            >
              {connectingYouTube ? (
                <Loader2 className="w-4 h-4 mr-1 animate-spin" />
              ) : (
                <Youtube className="w-4 h-4 mr-1 text-red-600" />
              )}
              Connect YouTube
            </Button>
          )}
          {syncing && (
            <Button
              variant="outline"
              size="sm"
              onClick={stopSync}
              className="border-red-600 text-red-600 hover:bg-red-50"
            >
              <X className="w-4 h-4 mr-1" /> Stop
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={sync} disabled={syncing}>
            <RefreshCw
              className={cn("w-4 h-4 mr-1", syncing && "animate-spin")}
            />
            {syncing ? "Syncing…" : "Sync"}
          </Button>
        </div>
      </div>

      {isAdmin && accounts.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 border-2 border-black bg-white px-3 py-2 text-xs">
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox
              checked={selected.length === accounts.length}
              onCheckedChange={() =>
                setSelected(
                  selected.length === accounts.length
                    ? []
                    : accounts.map((a) => a._id),
                )
              }
            />
            Select all
          </label>
          <span className="text-muted-foreground">
            {selected.length
              ? `${selected.length} selected`
              : "Tick accounts to disconnect them together"}
          </span>
          {selected.length > 0 && (
            <>
              <button
                className="text-[#024BAB] hover:underline"
                onClick={() => setSelected([])}
              >
                Clear
              </button>
              <Button
                size="sm"
                className="ml-auto bg-red-600 text-white hover:bg-red-700"
                onClick={() => setBulkOpen(true)}
              >
                <Link2Off className="mr-1.5 h-3.5 w-3.5" /> Disconnect selected
                ({selected.length})
              </Button>
            </>
          )}
        </div>
      )}

      {syncError && !noFacebook && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          Couldn't fetch accounts from Integrations: {syncError}
        </div>
      )}

      {loading ? (
        <ContentSkeleton rows={3} />
      ) : accounts.length === 0 ? (
        <div className="flex flex-col items-center py-12 gap-3 text-center border border-dashed border-border rounded-xl">
          {syncing ? (
            <>
              <Loader2 className="w-7 h-7 animate-spin text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                Fetching your pages and Instagram accounts…
              </p>
            </>
          ) : (
            <>
              <Globe className="w-8 h-8 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground max-w-sm">
                {noFacebook
                  ? "Connect Facebook on the Integrations page, then press Sync here."
                  : "No connected accounts. Press Sync to fetch pages and Instagram accounts from your Facebook login."}
              </p>
              <Button asChild size="sm" variant="outline">
                <Link to="/integrations">Go to Integrations</Link>
              </Button>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map(({ label, Icon, badge, items }) =>
            items.length === 0 ? null : (
              <section key={label}>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
                  {label} · {items.length}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {items.map((acc) => (
                    <div
                      key={acc._id}
                      className={cn(
                        "flex items-center gap-3 p-4 border border-border rounded-xl bg-white hover:shadow-sm transition-shadow",
                        selected.includes(acc._id) &&
                          "border-red-500 bg-red-50/40",
                      )}
                    >
                      {isAdmin && (
                        <Checkbox
                          checked={selected.includes(acc._id)}
                          onCheckedChange={() => toggleSelected(acc._id)}
                          aria-label={`Select ${acc.accountName}`}
                        />
                      )}
                      <div className="relative shrink-0">
                        {acc.profilePicture ? (
                          <img
                            referrerPolicy="no-referrer"
                            src={acc.profilePicture}
                            alt=""
                            className="w-12 h-12 rounded-full object-cover border border-border bg-muted"
                            onError={(e) =>
                              (e.currentTarget.style.visibility = "hidden")
                            }
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center text-base font-medium text-muted-foreground">
                            {acc.accountName
                              .replace(/^@/, "")
                              .charAt(0)
                              .toUpperCase()}
                          </div>
                        )}
                        <span
                          className={cn(
                            "absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full flex items-center justify-center ring-2 ring-white",
                            badge,
                          )}
                        >
                          <Icon className="w-3 h-3" />
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">
                          {acc.accountName}
                        </p>
                        <p className="text-[11px] text-muted-foreground font-mono truncate">
                          {acc.accountId}
                        </p>
                        <span className="inline-flex items-center gap-1 mt-1 text-[10px] text-green-700">
                          <span className="w-1.5 h-1.5 rounded-full bg-green-500" />{" "}
                          Active
                        </span>
                      </div>
                      {isAdmin && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Disconnect ${acc.accountName}`}
                          className="h-7 w-7 p-0 text-red-500 hover:bg-red-50 shrink-0"
                          onClick={() => setDisconnectId(acc._id)}
                        >
                          <Link2Off className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            ),
          )}
        </div>
      )}

      {isAdmin && disconnected.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Disconnected · {disconnected.length}
          </summary>
          <p className="mt-2 text-xs text-muted-foreground">
            Sync skips these accounts. Reconnect one to use it again.
          </p>
          <ul className="mt-2 divide-y divide-border rounded-xl border border-border bg-white">
            {disconnected.map((acc) => (
              <li
                key={acc._id}
                className="flex items-center justify-between gap-3 px-4 py-2"
              >
                <span className="min-w-0 truncate text-sm">
                  {acc.accountName}{" "}
                  <span className="text-xs text-muted-foreground">
                    {acc.platform === "facebook" ? "Facebook" : "Instagram"}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Reconnect ${acc.accountName}`}
                  disabled={reconnectingId === acc._id}
                  onClick={() => handleReconnect(acc._id)}
                >
                  Reconnect
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <AlertDialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Disconnect {selected.length} accounts?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Scheduled posts targeting these accounts will fail. Sync will not
              bring them back; use Reconnect under Disconnected. YouTube and
              LinkedIn have to be connected again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleBulkDisconnect}
              disabled={disconnecting}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {disconnecting && (
                <Loader2 className="w-4 h-4 animate-spin mr-1" />
              )}{" "}
              Disconnect all
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!disconnectId}
        onOpenChange={() => setDisconnectId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Account?</AlertDialogTitle>
            <AlertDialogDescription>
              Scheduled posts targeting this account will fail. Sync will not
              bring it back; use Reconnect under Disconnected. YouTube and
              LinkedIn have to be connected again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDisconnect}
              disabled={disconnecting}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {disconnecting && (
                <Loader2 className="w-4 h-4 animate-spin mr-1" />
              )}{" "}
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function PostDetailModal({
  post,
  isAdmin,
  readOnly,
  onEdit,
  onClose,
  onApprove,
  onReject,
}: {
  post: SocialPost;
  isAdmin: boolean;
  readOnly?: boolean; // calendar: no approve / reject here
  onEdit: () => void;
  onClose: () => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  const cfg = STATUS_CONFIG[post.status] || STATUS_CONFIG.DRAFT;
  const StatusIcon = cfg.icon;

  const fbLink = post.facebookPostId
    ? (() => {
        const parts = post.facebookPostId.split("_");
        return parts.length === 2
          ? `https://www.facebook.com/permalink.php?story_fbid=${parts[1]}&id=${parts[0]}`
          : `https://www.facebook.com/${post.facebookPostId}`;
      })()
    : null;

  const igLink = post.instagramPostId
    ? `https://www.instagram.com/p/${post.instagramPostId}/`
    : null;

  const liLink = post.linkedinPostId
    ? `https://www.linkedin.com/feed/update/${encodeURIComponent(post.linkedinPostId)}`
    : null;

  const ytLink = post.youtubePostId
    ? `https://www.youtube.com/watch?v=${encodeURIComponent(post.youtubePostId)}`
    : null;

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Eye className="w-5 h-5" /> Post Details
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {}
          {(post.imageUrl || post.videoUrl) && (
            <div className="w-full rounded-lg overflow-hidden border-2 border-black bg-black">
              {post.videoUrl ? (
                <video
                  src={post.videoUrl}
                  controls
                  className="w-full max-h-64 object-contain"
                  poster={post.coverImageUrl}
                />
              ) : (
                <img
                  referrerPolicy="no-referrer"
                  src={post.imageUrl}
                  alt=""
                  className="w-full max-h-64 object-contain"
                />
              )}
            </div>
          )}
          {post.mediaUrls && post.mediaUrls.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {post.mediaUrls.map((url, i) => (
                <img
                  referrerPolicy="no-referrer"
                  key={i}
                  src={url}
                  alt=""
                  className="w-20 h-20 object-cover shrink-0 border-2 border-black rounded"
                />
              ))}
            </div>
          )}

          {}
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border ${cfg.color}`}
            >
              <StatusIcon
                className={`w-3 h-3 ${post.status === "POSTING" ? "animate-spin" : ""}`}
              />
              {cfg.label}
            </span>
            {post.platforms.includes("facebook") && (
              <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 bg-blue-100 text-blue-700 border border-blue-300 font-medium">
                <Facebook className="w-3 h-3" /> Facebook
              </span>
            )}
            {post.platforms.includes("instagram") && (
              <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 bg-purple-100 text-purple-700 border border-purple-300 font-medium">
                <Instagram className="w-3 h-3" /> Instagram
              </span>
            )}
            {post.platforms.includes("linkedin") && (
              <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 bg-sky-100 text-sky-700 border border-sky-300 font-medium">
                <LinkedInIcon className="w-3 h-3" /> LinkedIn
              </span>
            )}
            {post.platforms.includes("youtube") && (
              <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 bg-red-100 text-red-700 border border-red-300 font-medium">
                <Youtube className="w-3 h-3" /> YouTube
              </span>
            )}
            {post.postType && (
              <span className="text-[10px] px-2 py-0.5 bg-gray-100 text-gray-600 border border-gray-200 font-medium capitalize">
                {post.postType}
              </span>
            )}
          </div>

          {}
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
              Caption
            </p>
            <p className="text-sm text-foreground whitespace-pre-wrap">
              {post.caption}
            </p>
          </div>

          {}
          {post.hashtags.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Hashtags
              </p>
              <p className="text-xs text-primary-900">
                {post.hashtags
                  .map((h) => (h.startsWith("#") ? h : `#${h}`))
                  .join(" ")}
              </p>
            </div>
          )}

          {}
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">
                Scheduled
              </p>
              <p>{format(new Date(post.scheduledAt), "dd MMM yyyy, h:mm a")}</p>
            </div>
            {post.createdBy && (
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">
                  Created By
                </p>
                <p>{post.createdBy.name}</p>
              </div>
            )}
            {post.approvedBy && (
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">
                  Approved By
                </p>
                <p>{post.approvedBy.name}</p>
              </div>
            )}
            {post.rejectedBy && (
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">
                  Rejected By
                </p>
                <p>{post.rejectedBy.name}</p>
              </div>
            )}
            {post.postedAt && (
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">
                  Posted At
                </p>
                <p>{format(new Date(post.postedAt), "dd MMM yyyy, h:mm a")}</p>
              </div>
            )}
          </div>

          {}
          {post.approvalNote && (
            <div className="p-2 bg-blue-50 border border-blue-100 rounded text-xs text-blue-700">
              <strong>Approval Note:</strong> {post.approvalNote}
            </div>
          )}
          {post.status === "REJECTED" && post.rejectionReason && (
            <div className="p-2 bg-red-50 border border-red-100 rounded text-xs text-red-700">
              <strong>Rejection Reason:</strong> {post.rejectionReason}
            </div>
          )}
          {post.failureReason && (
            <div className="p-2 bg-red-50 border border-red-100 rounded text-xs text-red-700">
              <strong>Failure Reason:</strong> {post.failureReason}
            </div>
          )}

          {}
          {(fbLink || igLink || liLink || ytLink) && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Published Links
              </p>
              <div className="flex flex-col gap-2">
                {fbLink && (
                  <a
                    href={fbLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-xs text-blue-700 bg-blue-50 border border-blue-200 px-3 py-2 rounded hover:bg-blue-100 transition-colors"
                  >
                    <Facebook className="w-3.5 h-3.5" />
                    View on Facebook
                    <ExternalLink className="w-3 h-3 ml-auto" />
                  </a>
                )}
                {igLink && (
                  <a
                    href={igLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-xs text-purple-700 bg-purple-50 border border-purple-200 px-3 py-2 rounded hover:bg-purple-100 transition-colors"
                  >
                    <Instagram className="w-3.5 h-3.5" />
                    View on Instagram
                    <ExternalLink className="w-3 h-3 ml-auto" />
                  </a>
                )}
                {liLink && (
                  <a
                    href={liLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-xs text-sky-700 bg-sky-50 border border-sky-200 px-3 py-2 rounded hover:bg-sky-100 transition-colors"
                  >
                    <LinkedInIcon className="w-3.5 h-3.5" />
                    View on LinkedIn
                    <ExternalLink className="w-3 h-3 ml-auto" />
                  </a>
                )}
                {ytLink && (
                  <a
                    href={ytLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 px-3 py-2 rounded hover:bg-red-100 transition-colors"
                  >
                    <Youtube className="w-3.5 h-3.5" />
                    View on YouTube
                    <ExternalLink className="w-3 h-3 ml-auto" />
                  </a>
                )}
                {(fbLink || igLink) && (
                <a
                  href="https://business.facebook.com/latest/insights/posts/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-xs text-gray-700 bg-gray-50 border border-gray-200 px-3 py-2 rounded hover:bg-gray-100 transition-colors"
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  View Analytics in Meta Business Suite
                  <ExternalLink className="w-3 h-3 ml-auto" />
                </a>
                )}
              </div>
            </div>
          )}

          {}
          {(post.facebookPostId ||
            post.instagramPostId ||
            post.linkedinPostId) && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Post IDs
              </p>
              {post.facebookPostId && (
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-muted-foreground w-16">
                    Facebook:
                  </span>
                  <code className="text-[10px] bg-muted px-2 py-0.5 rounded font-mono flex-1 truncate">
                    {post.facebookPostId}
                  </code>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-5 w-5 p-0"
                    onClick={() =>
                      navigator.clipboard.writeText(post.facebookPostId!)
                    }
                  >
                    <Copy className="w-3 h-3" />
                  </Button>
                </div>
              )}
              {post.instagramPostId && (
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-muted-foreground w-16">
                    Instagram:
                  </span>
                  <code className="text-[10px] bg-muted px-2 py-0.5 rounded font-mono flex-1 truncate">
                    {post.instagramPostId}
                  </code>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-5 w-5 p-0"
                    onClick={() =>
                      navigator.clipboard.writeText(post.instagramPostId!)
                    }
                  >
                    <Copy className="w-3 h-3" />
                  </Button>
                </div>
              )}
              {post.linkedinPostId && (
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-muted-foreground w-16">
                    LinkedIn:
                  </span>
                  <code className="text-[10px] bg-muted px-2 py-0.5 rounded font-mono flex-1 truncate">
                    {post.linkedinPostId}
                  </code>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-5 w-5 p-0"
                    onClick={() =>
                      navigator.clipboard.writeText(post.linkedinPostId!)
                    }
                  >
                    <Copy className="w-3 h-3" />
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {}
        {canEditPost(post, isAdmin) && (
          <Button variant="outline" className="border-2 border-black" onClick={onEdit}>
            <Pencil className="w-4 h-4 mr-1" /> Edit post
          </Button>
        )}
        {isAdmin && !readOnly && post.status === "PENDING_APPROVAL" && (
          <DialogFooter className="gap-2 flex-row justify-end">
            <Button
              variant="outline"
              className="text-red-600 border-red-300 hover:bg-red-50"
              onClick={onReject}
            >
              <ThumbsDown className="w-4 h-4 mr-1" /> Reject
            </Button>
            <Button
              className="bg-[#00C48C] text-black hover:bg-[#00C48C]/90"
              onClick={onApprove}
            >
              <ThumbsUp className="w-4 h-4 mr-1" /> Approve
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
