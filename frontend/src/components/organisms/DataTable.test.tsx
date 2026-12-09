import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import DataTable from "./DataTable";

const COLUMNS = [
  { key: "reference", header: "Reference" },
  { key: "amount", header: "Amount" },
];

describe("DataTable", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("keeps the empty state inside a table row", async () => {
    await act(async () => {
      root.render(<DataTable data={[]} columns={COLUMNS} emptyMessage="No invoices yet" />);
    });

    const table = container.querySelector("table");
    expect(table).toBeTruthy();
    // A bare <div> as a child of <table> is invalid markup and browsers move it
    // out of the table, so the message must live in a cell.
    const cell = table?.querySelector("tbody > tr > td");
    expect(cell).toBeTruthy();
    expect(cell?.textContent).toContain("No invoices yet");
    expect(table?.querySelector(":scope > div")).toBeNull();
  });

  it("renders one row per record when data exists", async () => {
    await act(async () => {
      root.render(
        <DataTable
          data={[
            { id: "1", reference: "INV-1", amount: "500" },
            { id: "2", reference: "INV-2", amount: "700" },
          ]}
          columns={COLUMNS}
        />,
      );
    });

    expect(container.querySelectorAll("table tbody tr")).toHaveLength(2);
  });
});
