import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const api = vi.hoisted(() => ({
  getStats: vi.fn(),
  getPosts: vi.fn(),
  getAccounts: vi.fn(),
  getDisconnectedAccounts: vi.fn(),
  reconnectAccount: vi.fn(),
  createPost: vi.fn(),
  updatePost: vi.fn(),
  importFromIntegration: vi.fn(),
  getYouTubeAuthUrl: vi.fn(),
}));
vi.mock("@/services/api", () => ({
  socialAPI: api,
  usersAPI: { getAll: async () => ({ data: [] }) },
  uploadAPI: { upload: vi.fn() },
}));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", name: "Asha", role: "admin" } }),
}));
vi.mock("@/components/layout/AppLayout", () => ({
  AppLayout: ({ children }: any) => <div>{children}</div>,
}));
vi.mock("@/components/social/SocialAnalyticsDashboard", () => ({ SocialAnalyticsDashboard: () => null }));

import SocialMediaPlannerPage from "@/pages/SocialMediaPlannerPage";

const show = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/social-planner/:section?" element={<SocialMediaPlannerPage />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  api.getStats.mockResolvedValue({ data: {} });
  api.getPosts.mockResolvedValue({ data: [] });
  api.importFromIntegration.mockResolvedValue({ data: { connected: 0 } });
  api.createPost.mockResolvedValue({ data: {} });
  api.getDisconnectedAccounts.mockResolvedValue({ data: [] });
  api.reconnectAccount.mockResolvedValue({});
  api.getAccounts.mockResolvedValue({
    data: [{ _id: "yt1", platform: "youtube", accountName: "My Channel", accountId: "UC1", isActive: true }],
  });
});

describe("YouTube posts", () => {
  it("only offers video and saves the YouTube settings", async () => {
    localStorage.setItem(
      "social_wizard_draft",
      JSON.stringify({ videoUrl: "https://x/uploads/a.mp4", caption: "Hello", scheduledDate: "2099-01-01" }),
    );
    show("/social-planner/posts");
    fireEvent.click((await screen.findAllByRole("button", { name: /new post|create/i }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: /My Channel/ }));
    const next = () => fireEvent.click(screen.getByRole("button", { name: "Next" }));
    next();
    expect(screen.getByRole("button", { name: "Image" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Carousel" })).toBeDisabled();
    next();
    fireEvent.change(screen.getByLabelText("Video title"), { target: { value: "Launch film" } });
    fireEvent.change(screen.getByLabelText("Who can watch"), { target: { value: "unlisted" } });
    next();
    next();
    fireEvent.click(screen.getByRole("button", { name: /Save Draft/ }));
    await waitFor(() => expect(api.createPost).toHaveBeenCalled());
    expect(api.createPost.mock.calls[0][0]).toMatchObject({
      platforms: ["youtube"],
      accountIds: ["yt1"],
      postType: "reel",
      videoUrl: "https://x/uploads/a.mp4",
      youtubeTitle: "Launch film",
      youtubePrivacy: "unlisted",
      youtubeMadeForKids: false,
    });
  });

  it("lists the channel and offers to connect one", async () => {
    show("/social-planner/accounts");
    expect(await screen.findByText("My Channel")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Connect YouTube/ })).toBeEnabled();
  });

  it("syncs only when Sync is pressed and reconnects only on request", async () => {
    api.getDisconnectedAccounts.mockResolvedValue({
      data: [{ _id: "ig1", platform: "instagram", accountName: "@old", accountId: "9", isActive: false }],
    });
    show("/social-planner/accounts");
    await screen.findByText("My Channel");
    expect(api.importFromIntegration).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sync" }));
    await waitFor(() => expect(api.importFromIntegration).toHaveBeenCalledTimes(1));
    expect(api.reconnectAccount).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Reconnect @old"));
    await waitFor(() => expect(api.reconnectAccount).toHaveBeenCalledWith("ig1"));
  });
});
