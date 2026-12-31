import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  getPages: vi.fn(),
  getForms: vi.fn(),
  getConnectedPages: vi.fn(),
  connectPage: vi.fn(),
}));
vi.mock("@/services/api", () => ({
  facebookAPI: api,
  usersAPI: { getAll: async () => ({ data: [] }) },
}));

import { FacebookWizard } from "@/components/integrations/FacebookWizard";

const page = (id: string, name: string) => ({ id, name, category: "Gym", picture: null, fanCount: 1 });

beforeEach(async () => {
  vi.clearAllMocks();
  api.getPages.mockResolvedValue({ data: [page("1", "Alpha"), page("2", "Beta"), page("3", "Gamma")] });
  api.getConnectedPages.mockResolvedValue({ data: [] });
  api.getForms.mockImplementation(async (id: string) => ({
    data: [{ id: `f${id}`, name: `Form ${id}`, status: "ACTIVE", leadsCount: 0 }],
  }));
  api.connectPage.mockResolvedValue({});
  render(<FacebookWizard onClose={() => {}} onConnected={() => {}} startAtStep="select_page" />);
  fireEvent.click(await screen.findByRole("button", { name: /Alpha/ }));
  fireEvent.click(screen.getByRole("button", { name: /Beta/ }));
  fireEvent.click(screen.getByRole("button", { name: /Next/ }));
  await screen.findByText("Form 2");
});

const connect = () => screen.getByRole("button", { name: /Connect Facebook/ });

it("connects every ticked page and retries only the failed one", async () => {
  api.connectPage.mockImplementationOnce(async () => ({})).mockImplementationOnce(async () => {
    throw new Error("no access");
  });
  fireEvent.click(connect());
  await waitFor(() => expect(connect()).toBeEnabled());
  expect(api.connectPage.mock.calls.map((c) => c[0])).toEqual(["1", "2"]);
  fireEvent.click(connect());
  await screen.findByText("Facebook Connected!");
  expect(api.connectPage.mock.calls.map((c) => c[0])).toEqual(["1", "2", "2"]);
});

it("needs a form per page and sends each page only its own forms", async () => {
  fireEvent.click(screen.getByRole("button", { name: /Form 1/ }));
  expect(connect()).toBeDisabled(); // Beta has none: an empty list would mean "all forms"
  fireEvent.click(screen.getByRole("button", { name: /Form 2/ }));
  fireEvent.click(connect());
  await waitFor(() => expect(api.connectPage).toHaveBeenCalledTimes(2));
  expect(api.connectPage.mock.calls.map((c) => [c[0], c[1]])).toEqual([["1", ["f1"]], ["2", ["f2"]]]);
});
