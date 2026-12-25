import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Facebook, Instagram, Loader2, Youtube } from "lucide-react";
import { socialAPI } from "@/services/api";
import { LinkedInIcon } from "@/components/icons/LinkedInIcon";
import { cn } from "@/lib/utils";

export interface GrowthMonth {
  month: string; // YYYY-MM
  followers: number | null;
  gained: number | null; // null = nothing recorded that month
  posts: number;
  engagement: number;
  reach: number;
}
interface GrowthAccount {
  _id: string;
  platform: string;
  accountName: string;
  profilePicture: string;
  months: GrowthMonth[];
}

const BLUE = "#024BAB";
const RED = "#DC2626";

const METRICS = [
  { key: "gained", label: "New followers" },
  { key: "followers", label: "Total followers" },
  { key: "engagement", label: "Engagement" },
  { key: "reach", label: "Reach" },
  { key: "posts", label: "Posts" },
] as const;
type Metric = (typeof METRICS)[number]["key"];

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  instagram: Instagram,
  facebook: Facebook,
  linkedin: LinkedInIcon,
  youtube: Youtube,
};

const compact = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);
const monthLabel = (m: string, long = false) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString("en-IN", {
    month: long ? "long" : "short",
    year: long ? "numeric" : undefined,
  });
const signed = (n: number | null) =>
  n === null ? "—" : `${n > 0 ? "+" : ""}${n.toLocaleString("en-IN")}`;

function MonthTip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload: GrowthMonth }[];
}) {
  const m = payload?.[0]?.payload;
  if (!active || !m) return null;
  return (
    <div className="border-2 border-black bg-white px-2.5 py-1.5 text-xs nb-shadow-sm">
      <p className="mb-0.5 font-medium">{monthLabel(m.month, true)}</p>
      <p>New followers: {signed(m.gained)}</p>
      <p>Total followers: {m.followers?.toLocaleString("en-IN") ?? "—"}</p>
      <p>Engagement: {m.engagement.toLocaleString("en-IN")}</p>
      <p>Reach: {m.reach.toLocaleString("en-IN")}</p>
      <p>Posts: {m.posts}</p>
    </div>
  );
}

function MonthChart({
  months,
  metric,
  height,
  labels,
}: {
  months: GrowthMonth[];
  metric: Metric;
  height: number;
  labels?: boolean;
}) {
  if (!months.some((m) => m[metric] !== null))
    return (
      <div
        className="flex items-center justify-center px-4 text-center text-xs text-muted-foreground"
        style={{ height }}
      >
        No follower history for this account yet.
      </div>
    );
  const axes = (
    <>
      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
      <XAxis
        dataKey="month"
        tickFormatter={(m) => monthLabel(m)}
        tick={{ fontSize: 10 }}
        tickLine={false}
        axisLine={false}
      />
      <YAxis
        width={44}
        tick={{ fontSize: 10 }}
        tickLine={false}
        axisLine={false}
        allowDecimals={false}
        domain={metric === "followers" ? ["auto", "auto"] : undefined}
        tickFormatter={compact}
      />
      <Tooltip
        content={<MonthTip />}
        cursor={
          metric === "followers"
            ? { stroke: "#9CA3AF" }
            : { fill: "rgba(2,75,171,0.06)" }
        }
      />
    </>
  );
  const margin = { left: 0, right: 8, top: labels ? 18 : 6, bottom: 0 };
  return (
    <div style={{ height }}>
      <ResponsiveContainer>
        {metric === "followers" ? (
          <LineChart data={months} margin={margin}>
            {axes}
            <Line
              type="linear"
              dataKey="followers"
              stroke={BLUE}
              strokeWidth={2}
              isAnimationActive={false}
              dot={{ r: 4, fill: BLUE, stroke: "#fff", strokeWidth: 2 }}
            />
          </LineChart>
        ) : (
          <BarChart data={months} margin={margin}>
            {axes}
            <ReferenceLine y={0} stroke="#0A0A0A" />
            <Bar dataKey={metric} maxBarSize={36} isAnimationActive={false}>
              {months.map((m) => (
                <Cell key={m.month} fill={(m[metric] ?? 0) < 0 ? RED : BLUE} />
              ))}
              {labels && (
                <LabelList
                  dataKey={metric}
                  position="top"
                  fontSize={10}
                  fill="#0A0A0A"
                  formatter={(v: number | null) =>
                    v === null
                      ? ""
                      : metric === "gained" && v > 0
                        ? `+${compact(v)}`
                        : compact(v)
                  }
                />
              )}
            </Bar>
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

function AccountPicture({ account }: { account: GrowthAccount }) {
  const Icon = ICONS[account.platform];
  return (
    <div className="relative shrink-0">
      <div className="flex h-9 w-9 items-center justify-center rounded-full border border-black bg-muted text-sm font-medium">
        {account.accountName.replace(/^@/, "").charAt(0).toUpperCase()}
      </div>
      {account.profilePicture && (
        <img
          referrerPolicy="no-referrer"
          src={account.profilePicture}
          alt=""
          className="absolute inset-0 h-9 w-9 rounded-full border border-black object-cover"
          onError={(e) => (e.currentTarget.style.visibility = "hidden")}
        />
      )}
      {Icon && (
        <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border border-black bg-white">
          <Icon className="h-2.5 w-2.5" />
        </span>
      )}
    </div>
  );
}

const btn = (on: boolean) =>
  cn(
    "px-2.5 py-1 text-[11px] font-medium transition-colors",
    on ? "bg-[#024BAB] text-white" : "hover:bg-muted",
  );

/** Month by month growth: every account together, then one chart per connected account. */
export function MonthlyGrowth({ refreshKey }: { refreshKey?: unknown }) {
  const [count, setCount] = useState<6 | 12>(6);
  const [metric, setMetric] = useState<Metric>("gained");
  const [data, setData] = useState<{
    total: GrowthMonth[];
    accounts: GrowthAccount[];
  } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    socialAPI
      .getGrowth(count)
      .then((r) => {
        if (!live) return;
        setData(r.data);
        setError("");
      })
      .catch((e) => live && setError(e.message || "Couldn't load growth"));
    return () => {
      live = false;
    };
  }, [count, refreshKey]);

  const label = METRICS.find((m) => m.key === metric)!.label;

  return (
    <section className="space-y-4" aria-label="Monthly growth">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-medium">Monthly Growth</h3>
        <div className="flex flex-wrap gap-2">
          <div className="flex flex-wrap border-2 border-black bg-white">
            {METRICS.map((m) => (
              <button
                key={m.key}
                aria-pressed={metric === m.key}
                onClick={() => setMetric(m.key)}
                className={btn(metric === m.key)}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div className="flex border-2 border-black bg-white">
            {([6, 12] as const).map((n) => (
              <button
                key={n}
                aria-pressed={count === n}
                onClick={() => setCount(n)}
                className={btn(count === n)}
              >
                {n}M
              </button>
            ))}
          </div>
        </div>
      </div>

      {error ? (
        <p className="border-2 border-black bg-white p-4 text-xs text-red-700">
          Couldn't load monthly growth: {error}
        </p>
      ) : !data ? (
        <div className="flex justify-center border-2 border-black bg-white py-16">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          <div className="border-2 border-black bg-white p-4 nb-shadow-sm">
            <p className="mb-3 text-sm font-medium">All accounts · {label}</p>
            <MonthChart months={data.total} metric={metric} height={240} labels />
          </div>

          {data.accounts.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Connect an account to see its own growth here.
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {data.accounts.map((a) => {
                const now = a.months[a.months.length - 1];
                return (
                  <div
                    key={a._id}
                    className="border-2 border-black bg-white p-4 nb-shadow-sm"
                  >
                    <div className="mb-3 flex items-center gap-3">
                      <AccountPicture account={a} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {a.accountName}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {now.followers === null
                            ? "Followers not tracked"
                            : `${now.followers.toLocaleString("en-IN")} followers`}
                        </p>
                      </div>
                      <div className="text-right">
                        <p
                          className={cn(
                            "text-sm font-medium",
                            (now.gained ?? 0) < 0 && "text-red-700",
                            (now.gained ?? 0) > 0 && "text-green-700",
                          )}
                        >
                          {signed(now.gained)}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          this month
                        </p>
                      </div>
                    </div>
                    <MonthChart months={a.months} metric={metric} height={150} />
                  </div>
                );
              })}
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">
            Follower growth is counted from the day tracking started for each
            account. A post shared to several accounts shows its combined
            engagement and reach under each of them.
          </p>
        </>
      )}
    </section>
  );
}
