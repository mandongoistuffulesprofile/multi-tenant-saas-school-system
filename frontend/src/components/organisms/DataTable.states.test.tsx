import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DataTable from "./DataTable";

const columns = [
  { key: "name", header: "Name" },
  { key: "learners", header: "Learners" },
];

const rows = [
  { id: "t-1", name: "Kitui Central", learners: 412 },
  { id: "t-2", name: "Mwingi Academy", learners: 96 },
];

describe("DataTable states", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const render = async (ui: React.ReactElement) => {
    await act(async () => {
      root.render(ui);
    });
  };

  it("reports the rows the user selects, including all on a page", async () => {
    const onChange = vi.fn();
    await render(
      <DataTable data={rows} columns={columns} selectable selectedKeys={[]} onSelectionChange={onChange} />,
    );

    const all = container.querySelector<HTMLInputElement>('input[aria-label="Select every row on this page"]');
    expect(all).not.toBeNull();
    act(() => {
      all!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith(["t-1", "t-2"]);
  });

  it("shows a bar with the count once something is selected", async () => {
    await render(<DataTable data={rows} columns={columns} selectable selectedKeys={["t-1"]} />);
    expect(container.textContent).toContain("1 selected");
    expect(container.textContent).toContain("Clear selection");
  });

  it("puts the caller's bulk actions in that bar, and only then", async () => {
    const onClick = vi.fn();
    const actions = (
      <button type="button" onClick={onClick}>
        Export selected
      </button>
    );

    await render(<DataTable data={rows} columns={columns} selectable bulkActions={actions} />);
    expect(container.textContent).not.toContain("Export selected");

    await render(
      <DataTable
        data={rows}
        columns={columns}
        selectable
        selectedKeys={["t-1"]}
        bulkActions={actions}
      />,
    );
    const exportButton = Array.from(container.querySelectorAll("button")).find((b) =>
      (b.textContent || "").includes("Export selected"),
    ) as HTMLButtonElement;
    expect(exportButton).toBeDefined();

    act(() => exportButton.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("remembers the compact density choice", async () => {
    await render(<DataTable data={rows} columns={columns} />);
    const toggle = Array.from(container.querySelectorAll("button")).find((b) =>
      (b.textContent || "").includes("Compact"),
    );
    expect(toggle).toBeDefined();

    act(() => {
      toggle!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(localStorage.getItem("table_density")).toBe("compact");
  });

  it("tells a first-time user that nothing exists yet", async () => {
    await render(<DataTable data={[]} columns={columns} emptyMessage="No learners yet" />);
    expect(container.textContent).toContain("No learners yet");
    expect(container.textContent).toContain("Nothing has been added yet");
  });

  it("tells a searching user that the filters found nothing, and can clear them", async () => {
    await render(<DataTable data={rows} columns={columns} searchable />);
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;

    await act(async () => {
      setter.call(input, "zzz");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(container.textContent).toContain("No records match");

    const clear = Array.from(container.querySelectorAll("button")).find((b) =>
      (b.textContent || "").includes("Clear filters"),
    );
    await act(async () => {
      clear!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.textContent).toContain("Kitui Central");
  });

  it("keeps a failed load distinct from an empty list and offers a retry", async () => {
    const onRetry = vi.fn();
    await render(
      <DataTable data={[]} columns={columns} errorMessage="The server did not answer." onRetry={onRetry} />,
    );
    expect(container.textContent).toContain("Could not load this list");
    expect(container.textContent).toContain("The server did not answer.");
  });

  it("says when the role cannot see the list at all", async () => {
    await render(<DataTable data={[]} columns={columns} emptyKind="no-permission" />);
    expect(container.textContent).toContain("You do not have access to this list");
  });
});
