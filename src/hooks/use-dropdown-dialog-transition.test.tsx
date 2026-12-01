import React, { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../tests/ui/harness";
import { useDropdownDialogTransition } from "./use-dropdown-dialog-transition";

let transition: ReturnType<typeof useDropdownDialogTransition>;
function Probe() {
  const value = useDropdownDialogTransition();
  useEffect(() => {
    transition = value;
  }, [value]);
  return null;
}

let v: ReturnType<typeof ui>;
let source: HTMLDivElement;
let trigger: HTMLButtonElement;
let menu: HTMLDivElement;
let item: HTMLDivElement;
let otherMenu: HTMLDivElement;
const opened = vi.fn();

// Native event dispatch keeps currentTarget accurate during each lifecycle handler.
function dispatch(target: HTMLElement, callback: (event: Event) => void) {
  const event = new Event("transition-test", { cancelable: true });
  target.addEventListener("transition-test", callback, { once: true });
  target.dispatchEvent(event);
  return event;
}
function select() {
  return dispatch(item, (event) => transition.deferOpen(event, "edit", opened));
}
beforeEach(async () => {
  v = ui();
  opened.mockReset();
  source = document.createElement("div");
  trigger = document.createElement("button");
  trigger.id = "source-trigger";
  menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-labelledby", trigger.id);
  item = document.createElement("div");
  menu.append(item);
  otherMenu = document.createElement("div");
  otherMenu.setAttribute("role", "menu");
  source.append(trigger, menu, otherMenu);
  document.body.append(source);
  await v.render(<Probe />);
});
afterEach(async () => {
  await v.cleanup();
  source.remove();
  vi.restoreAllMocks();
});

describe("dropdown dialog handoff lifecycle", () => {
  it("lets selection close the menu and opens only once from that exact menu's teardown", () => {
    expect(select().defaultPrevented).toBe(false);
    expect(opened).not.toHaveBeenCalled();
    expect(dispatch(otherMenu, transition.onMenuCloseAutoFocus).defaultPrevented).toBe(false);
    expect(opened).not.toHaveBeenCalled();
    // The menu itself is normally detached by the time its FocusScope callback runs.
    menu.remove();
    expect(dispatch(menu, transition.onMenuCloseAutoFocus).defaultPrevented).toBe(true);
    expect(opened).toHaveBeenCalledOnce();
    dispatch(menu, transition.onMenuCloseAutoFocus);
    expect(opened).toHaveBeenCalledOnce();
  });

  it("discards a selected record if its trigger disappears before menu teardown", () => {
    select();
    trigger.remove();
    expect(dispatch(menu, transition.onMenuCloseAutoFocus).defaultPrevented).toBe(false);
    expect(opened).not.toHaveBeenCalled();
    source.append(trigger);
    dispatch(menu, transition.onMenuCloseAutoFocus);
    expect(opened).not.toHaveBeenCalled();
  });

  it("cancels pending callbacks after the owner unmounts even if its DOM remains", async () => {
    select();
    await v.render(null);
    expect(trigger.isConnected).toBe(true);
    dispatch(menu, transition.onMenuCloseAutoFocus);
    select();
    dispatch(menu, transition.onMenuCloseAutoFocus);
    expect(opened).not.toHaveBeenCalled();
  });

  it("returns focus for the matching dialog once and does not reuse it on a direct opening", () => {
    select();
    dispatch(menu, transition.onMenuCloseAutoFocus);
    const focus = vi.spyOn(trigger, "focus");
    const close = (id: string) =>
      dispatch(source, (event) => transition.onDialogCloseAutoFocus(id, event));
    expect(close("unrelated").defaultPrevented).toBe(false);
    expect(focus).not.toHaveBeenCalled();
    expect(close("edit").defaultPrevented).toBe(true);
    expect(focus).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(trigger);
    expect(close("edit").defaultPrevented).toBe(false);
    expect(focus).toHaveBeenCalledOnce();
  });

  it("does not focus a removed trigger or retain it for another dialog close", () => {
    select();
    dispatch(menu, transition.onMenuCloseAutoFocus);
    const focus = vi.spyOn(trigger, "focus");
    trigger.remove();
    const close = () =>
      dispatch(source, (event) => transition.onDialogCloseAutoFocus("edit", event));
    expect(close().defaultPrevented).toBe(false);
    source.append(trigger);
    expect(close().defaultPrevented).toBe(false);
    expect(focus).not.toHaveBeenCalled();
  });

  it("clears focus restoration when its owning page unmounts", async () => {
    select();
    dispatch(menu, transition.onMenuCloseAutoFocus);
    const focus = vi.spyOn(trigger, "focus");
    await v.render(null);
    expect(
      dispatch(source, (event) => transition.onDialogCloseAutoFocus("edit", event)).defaultPrevented
    ).toBe(false);
    expect(focus).not.toHaveBeenCalled();
  });
});
