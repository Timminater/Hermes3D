import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { KnowledgePanel } from "@/features/office/knowledge/KnowledgePanel";
import type { KnowledgeEntry, KnowledgeProposal, KnowledgeSearchResult } from "@/lib/office/knowledge";

const gatewayUrl = "ws://test-gateway.invalid";
const otherGateway = "ws://other-gateway.invalid";
const timestamp = "2026-01-02T03:04:05.000Z";
const source = { kind: "url", label: "Deployment guide", reference: "https://example.com/guide" } as const;
const title = "Deployment checklist";
const content = "Confirm the backup.\n\nThen verify the logs.";
const proposal: KnowledgeProposal = {
  id: "pending-note",
  expiresAt: timestamp,
  title,
  content,
  sources: [source],
  matches: [{ id: "existing-note", title: "Existing playbook", fragment: "Confirm the backup.", duplicate: true }],
};
const note: KnowledgeEntry = {
  id: "existing-note",
  title: "Existing playbook",
  createdAt: timestamp,
  updatedAt: timestamp,
  sections: [{ content, sources: [source], createdAt: timestamp }],
};

type RequestBody = { gatewayUrl: string; action: string; [key: string]: unknown };

function installServer(handle: (body: RequestBody, signal?: AbortSignal | null) => Promise<Response> | Response) {
  const requests: RequestBody[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe("/api/office/knowledge");
    expect(init).toMatchObject({ method: "POST", cache: "no-store" });
    const body = JSON.parse(String(init?.body)) as RequestBody;
    requests.push(body);
    return handle(body, init?.signal);
  }));
  return requests;
}

function fillDraft() {
  fireEvent.click(screen.getByRole("button", { name: "Add note" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: title } });
  fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: content } });
  fireEvent.change(screen.getByRole("combobox", { name: "Source type" }), { target: { value: "url" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Source name" }), { target: { value: source.label } });
  fireEvent.change(screen.getByRole("textbox", { name: "Source URL" }), { target: { value: source.reference } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.lang = "en";
});

it("keeps proposals out of the library, cancels explicitly, and appends only to the selected duplicate", async () => {
  const requests = installServer((body) => {
    if (body.action === "propose") return Response.json({ proposal });
    if (body.action === "cancel") return Response.json({ cancelled: true });
    if (body.action === "append") return Response.json({ entry: note });
    return Response.json({ results: [] });
  });
  render(<KnowledgePanel gatewayUrl={gatewayUrl} />);
  await screen.findByText("No notes have been saved yet.");

  fillDraft();
  fireEvent.click(screen.getByRole("button", { name: "Review note" }));
  await screen.findByRole("heading", { name: "Review proposal" });
  expect(screen.getByText("Possible duplicate")).toBeVisible();
  expect(screen.getByRole("button", { name: "Append to selected note" })).toBeDisabled();
  expect(requests).toEqual([
    { gatewayUrl, action: "search", q: "" },
    { gatewayUrl, action: "propose", title, content, sources: [source] },
  ]);

  fireEvent.click(screen.getByRole("button", { name: "Cancel proposal" }));
  expect(await screen.findByText("Proposal cancelled.")).toHaveAttribute("role", "status");
  expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue(content);
  expect(requests.at(-1)).toEqual({ gatewayUrl, action: "cancel", proposalId: proposal.id });

  fireEvent.click(screen.getByRole("button", { name: "Review note" }));
  fireEvent.click(await screen.findByRole("radio", { name: /Existing playbook/ }));
  fireEvent.click(screen.getByRole("button", { name: "Append to selected note" }));
  expect(await screen.findByText("Note saved.")).toHaveAttribute("role", "status");
  expect(screen.getByRole("heading", { name: "Existing playbook" })).toBeVisible();
  expect(requests).toContainEqual({ gatewayUrl, action: "append", proposalId: proposal.id, targetId: note.id });
  expect(requests.some((body) => body.action === "create")).toBe(false);
});

it("retries the same explicit decision after a lost acknowledgement", async () => {
  let attempts = 0;
  const requests = installServer((body) => {
    if (body.action === "propose") return Response.json({ proposal });
    if (body.action === "create") {
      if (attempts++ === 0) throw new TypeError("Network interrupted.");
      return Response.json({ entry: note });
    }
    return Response.json({ results: [] });
  });
  render(<KnowledgePanel gatewayUrl={gatewayUrl} />);
  fillDraft();
  fireEvent.click(screen.getByRole("button", { name: "Review note" }));
  fireEvent.click(await screen.findByRole("button", { name: "Save new note" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Studio could not confirm the action.");
  expect(screen.queryByRole("button", { name: "Cancel proposal" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Note saved.")).toBeVisible();
  const confirmation = { gatewayUrl, action: "create", proposalId: proposal.id };
  expect(requests.filter((body) => body.action === "create")).toEqual([confirmation, confirmation]);
});

it("keeps draft content after the review becomes stale", async () => {
  const requests = installServer((body) => {
    if (body.action === "propose") return Response.json({ proposal });
    if (body.action === "create") return Response.json({ code: "proposal_stale" }, { status: 409 });
    return Response.json({ results: [] });
  });
  render(<KnowledgePanel gatewayUrl={gatewayUrl} />);
  fillDraft();
  fireEvent.click(screen.getByRole("button", { name: "Review note" }));
  fireEvent.click(await screen.findByRole("button", { name: "Save new note" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Review the draft again.");
  expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue(content);
  expect(screen.queryByText("Note saved.")).toBeNull();
  expect(requests.filter((body) => body.action === "propose")).toHaveLength(1);
});

it("copies a plain fragment with its source and reads its full note in the same scope", async () => {
  const fragment = "<img src=x onerror=alert(1)> **verify**";
  const result: KnowledgeSearchResult = {
    id: note.id, title: note.title, fragment, updatedAt: timestamp,
    sources: [source, { kind: "url", label: "Unsafe link", reference: "javascript:alert(1)" }],
  };
  const requests = installServer((body) => {
    if (body.action === "read") return Response.json({ entry: note });
    return Response.json({ results: body.q ? [result] : [] });
  });
  const writeText = vi.fn(async () => {});
  const clipboard = vi.spyOn(window, "navigator", "get").mockReturnValue({ clipboard: { writeText } } as unknown as Navigator);
  try {
    const { container } = render(<KnowledgePanel gatewayUrl={gatewayUrl} />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search knowledge" }), { target: { value: "verify" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText(fragment)).toBeVisible();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("link", { name: source.label })).toHaveAttribute("href", source.reference);
    expect(screen.queryByRole("link", { name: /Unsafe link/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy fragment with sources" }));
    await screen.findByText("Copied");
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(`${fragment}\n\nSources\nDeployment guide · ${source.reference}`));

    fireEvent.click(screen.getByRole("button", { name: note.title }));
    expect(await screen.findByRole("heading", { name: note.title })).toBeVisible();
    expect(screen.getByRole("link", { name: source.label })).toBeVisible();
    expect(requests).toContainEqual({ gatewayUrl, action: "search", q: "verify" });
    expect(requests).toContainEqual({ gatewayUrl, action: "read", id: note.id });
  } finally {
    clipboard.mockRestore();
  }
});

it("drops a late search response when the gateway changes", async () => {
  let replyToOldSearch: (response: Response) => void = () => {};
  let oldSearchSignal: AbortSignal | null | undefined;
  const requests = installServer((body, signal) => {
    if (body.gatewayUrl === gatewayUrl) {
      oldSearchSignal = signal;
      return new Promise((resolve) => { replyToOldSearch = resolve; });
    }
    return Response.json({ results: [] });
  });
  const { rerender } = render(<KnowledgePanel gatewayUrl={gatewayUrl} />);
  await waitFor(() => expect(requests).toHaveLength(1));
  rerender(<KnowledgePanel gatewayUrl={otherGateway} />);
  expect(await screen.findByText("No notes have been saved yet.")).toBeVisible();
  expect(oldSearchSignal?.aborted).toBe(true);
  await act(async () => {
    replyToOldSearch(Response.json({ results: [{ ...note, fragment: content, sources: [source] }] }));
  });
  expect(screen.queryByText(note.title)).toBeNull();
  expect(requests.at(-1)).toEqual({ gatewayUrl: otherGateway, action: "search", q: "" });
});

it("localizes the library controls while preserving literal note text", async () => {
  document.documentElement.lang = "nl";
  installServer(() => Response.json({ results: [{ ...note, fragment: "No notes matched your search.", sources: [] }] }));
  render(<KnowledgePanel gatewayUrl={gatewayUrl} />);
  expect(screen.getByRole("searchbox", { name: "Zoeken in de kennisbank" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Notitie toevoegen" })).toBeVisible();
  expect(await screen.findByText("No notes matched your search.")).toBeVisible();
});
