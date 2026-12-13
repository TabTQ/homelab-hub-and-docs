import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Dialog } from "./Dialog";
import { ToastProvider, useToast } from "./Toast";

describe("Dialog", () => {
  it("is a named modal dialog that focuses its first field and returns focus on close", () => {
    function T() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          {open && (
            <Dialog title="Rename" onClose={() => setOpen(false)}>
              <input aria-label="Name" />
              <button onClick={() => setOpen(false)}>Done</button>
            </Dialog>
          )}
        </>
      );
    }
    render(<T />);
    const opener = screen.getByText("Open");
    opener.focus();
    fireEvent.click(opener);
    const d = screen.getByRole("dialog", { name: "Rename" });
    expect(d).toHaveAttribute("aria-modal", "true");
    expect(screen.getByLabelText("Name")).toHaveFocus();
    fireEvent.click(screen.getByText("Done"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("closes on Escape and on the backdrop, unless it is not dismissible", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Dialog title="X" onClose={onClose}>
        <button>ok</button>
      </Dialog>,
    );
    fireEvent.keyDown(screen.getByText("ok"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(document.querySelector(".overlay")!);
    expect(onClose).toHaveBeenCalledTimes(2);
    rerender(
      <Dialog title="X" onClose={onClose} dismissible={false}>
        <button>ok</button>
      </Dialog>,
    );
    fireEvent.keyDown(screen.getByText("ok"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("closes only the top dialog on Escape", () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(
      <Dialog title="Outer" onClose={outer}>
        <Dialog title="Inner" onClose={inner}>
          <button>inner</button>
        </Dialog>
      </Dialog>,
    );
    fireEvent.keyDown(screen.getByText("inner"), { key: "Escape" });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });
});

describe("Toast queue", () => {
  function Buttons({ undo }: { undo?: () => void }) {
    const toast = useToast();
    return (
      <>
        <button onClick={() => toast.success("Saved.")}>ok</button>
        <button onClick={() => toast.error("Failed.")}>bad</button>
        <button onClick={() => toast.info("Deleted.", { action: { label: "Undo", run: undo! } })}>del</button>
      </>
    );
  }

  it("fades successes, keeps errors until closed", () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Buttons />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText("ok"));
    fireEvent.click(screen.getByText("bad"));
    expect(screen.getByRole("status")).toHaveTextContent("Saved.");
    expect(screen.getByRole("alert")).toHaveTextContent("Failed.");
    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.queryByText("Saved.")).toBeNull();
    expect(screen.getByText("Failed.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByText("Failed.")).toBeNull();
    vi.useRealTimers();
  });

  it("runs the action and dismisses the toast", () => {
    const undo = vi.fn();
    render(
      <ToastProvider>
        <Buttons undo={undo} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText("del"));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalled();
    expect(screen.queryByText("Deleted.")).toBeNull();
  });
});
