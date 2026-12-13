import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UNAUTHORIZED_EVENT } from "../../shared/api";
import { prepareError, useDockerAction } from "./ActionDialog";

function Harness({ onUnauthorized }: { onUnauthorized: () => void }) {
  const { start, dialog } = useDockerAction(() => {}, onUnauthorized);
  return (
    <>
      <button onClick={() => start({ path: "hosts/pi/stacks/media/delete/prepare" })}>go</button>
      {dialog}
    </>
  );
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

describe("Docker confirmation with a password step-up", () => {
  afterEach(() => vi.restoreAllMocks());

  it("asks for the password, keeps the dialog on a wrong one and on 429, and never logs out", async () => {
    document.cookie = "XSRF-TOKEN=t; path=/";
    const bodies: unknown[] = [];
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url).endsWith("/prepare"))
        return json(200, {
          token: "tok",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          title: "Delete stack media",
          detail: "Stops and deletes the stack.",
          confirm: "click",
          word: null,
          warnings: [],
          stepUp: true,
          command: "docker compose -p media down",
        });
      bodies.push(JSON.parse(String(init!.body)));
      return bodies.length === 1
        ? json(403, { error: "wrong_password", message: "Wrong password." })
        : json(429, { error: "too_many_attempts" }, { "Retry-After": "30" });
    });
    const unauthorized = vi.fn();
    const loggedOut = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, loggedOut);
    render(<Harness onUnauthorized={unauthorized} />);
    fireEvent.click(screen.getByText("go"));
    const pw = await screen.findByLabelText("Dashboard password");
    expect(screen.getByText("docker compose -p media down")).toBeInTheDocument();
    const go = screen.getByRole("button", { name: "Yes, do it" });
    expect(go).toBeDisabled();
    fireEvent.change(pw, { target: { value: "nope" } });
    fireEvent.click(go);
    await screen.findByText("Wrong password. Try again.");
    expect(bodies[0]).toEqual({ token: "tok", typed: "", password: "nope" });
    expect(screen.getByRole("dialog", { name: "Delete stack media" })).toBeInTheDocument();
    expect(screen.getByLabelText("Dashboard password")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Dashboard password"), { target: { value: "again" } });
    fireEvent.click(screen.getByRole("button", { name: "Yes, do it" }));
    await screen.findByText("Too many attempts, try again in 30 s.");
    expect(unauthorized).not.toHaveBeenCalled();
    expect(loggedOut).not.toHaveBeenCalled();
    expect(f).toHaveBeenCalledTimes(3);
    window.removeEventListener(UNAUTHORIZED_EVENT, loggedOut);
  });

  it("explains prepare refusals", async () => {
    const { ApiError } = await import("../../shared/api");
    expect(prepareError(new ApiError(403, { error: "host_access", message: "Read-only host." })).title).toBe(
      "Not allowed on this host",
    );
    expect(prepareError(new ApiError(409, { error: "compose_invalid", message: "bad yaml" }))).toEqual({
      title: "The compose file is not valid",
      message: "bad yaml",
    });
  });
});
