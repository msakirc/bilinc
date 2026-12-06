import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { DataTable } from "./DataTable";

describe("DataTable", () => {
  it("renders the headers and the row children, and forwards testid", () => {
    render(
      <DataTable headers={["Ad", "Şehir"]} testid="users-table">
        <tr>
          <td>Acme</td>
          <td>İstanbul</td>
        </tr>
      </DataTable>,
    );
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["Ad", "Şehir"]);
    expect(screen.getByTestId("users-table")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Acme" })).toBeInTheDocument();
  });
});
