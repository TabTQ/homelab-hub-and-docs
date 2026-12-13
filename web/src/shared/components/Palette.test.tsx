import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Palette } from "./Palette";

describe("Palette", () => {
  it("is a combobox over a listbox, moves with arrows and runs with Enter, remembering the pick", () => {
    localStorage.clear();
    const docker = vi.fn();
    const items = [
      { group: "Pages", title: "Dashboard", run: vi.fn() },
      { group: "Pages", title: "Docker", run: docker },
      { group: "Commands", title: "Recheck services", run: vi.fn() },
    ];
    const onClose = vi.fn();
    const { unmount } = render(<Palette items={items} open onClose={onClose} scope="t" />);
    const box = screen.getByRole("combobox", { name: "Search" });
    expect(box).toHaveFocus();
    expect(box).toHaveAttribute("aria-controls", screen.getByRole("listbox").id);
    fireEvent.change(box, { target: { value: "d" } });
    const first = screen.getAllByRole("option")[0];
    expect(box).toHaveAttribute("aria-activedescendant", first.id);
    expect(first).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    const second = screen.getAllByRole("option")[1];
    expect(box).toHaveAttribute("aria-activedescendant", second.id);
    fireEvent.change(box, { target: { value: "dock" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(docker).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    unmount();

    render(<Palette items={items} open onClose={onClose} scope="t" />);
    expect(screen.getByRole("group", { name: "Recent" })).toHaveTextContent("Docker");
  });

  it("says when nothing matches", () => {
    render(<Palette items={[{ group: "Pages", title: "Dashboard", run: () => {} }]} open onClose={() => {}} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzz" } });
    expect(screen.getByRole("status")).toHaveTextContent("No matches");
  });
});
