"use client";

import * as React from "react";

function optionAt(target: EventTarget) {
  return target instanceof Element ? target.closest<HTMLElement>('[role="option"]') : null;
}

/** Keep a tenant selection tied to the option the person actually pressed. */
export function useCompanyInput() {
  const pressed = React.useRef<{ node: HTMLElement; pointerId: number } | null>(null);
  const search = React.useRef({ text: "", until: 0 });
  function reset() {
    pressed.current = null;
    search.current = { text: "", until: 0 };
  }

  // Radix selects on mouse pointerup, even when the press began on another
  // row. Touch, pen and assistive clicks keep their native activation path.
  const pointerEvents: React.HTMLAttributes<HTMLDivElement> = {
    onPointerDownCapture(event) {
      const node = optionAt(event.target);
      pressed.current =
        node && event.pointerType === "mouse" && event.button === 0 && !event.ctrlKey
          ? { node, pointerId: event.pointerId }
          : null;
    },
    onPointerUpCapture(event) {
      const start = pressed.current;
      pressed.current = null;
      const node = optionAt(event.target);
      if (
        node &&
        event.pointerType === "mouse" &&
        (event.button !== 0 || start?.node !== node || start.pointerId !== event.pointerId)
      )
        event.preventDefault();
    },
    onPointerCancelCapture() {
      pressed.current = null;
    },
  };

  // Radix schedules list navigation and typeahead focus with setTimeout.
  // Enter can arrive first, or the target can disappear on Escape/sign-out.
  // Move focus now, keeping activation, dismissal and focus trapping in Radix.
  function onKeyDownCapture(event: React.KeyboardEvent<HTMLDivElement>) {
    const { key, timeStamp } = event;
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.nativeEvent.isComposing
    )
      return;
    const previous = timeStamp < search.current.until ? search.current.text : "";
    const navigation = ["ArrowUp", "ArrowDown", "Home", "End"].includes(key);
    if (!navigation && (key.length !== 1 || (key === " " && !previous))) return;
    event.preventDefault();

    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]:not([data-disabled])')
    );
    const current = items.findIndex((item) => item === document.activeElement);
    let target: HTMLElement | undefined;
    if (navigation) {
      search.current = { text: "", until: 0 };
      if (key === "Home") target = items[0];
      if (key === "End") target = items.at(-1);
      if (key === "ArrowDown") target = items[current + 1];
      if (key === "ArrowUp") target = current < 0 ? items.at(-1) : items[current - 1];
    } else {
      // Repeated initials cycle through matches. A longer prefix can match
      // the currently focused row and spaces remain usable within names.
      const text = previous + key.toLocaleLowerCase("pt-BR");
      search.current = { text, until: timeStamp + 1000 };
      const prefix = [...text].every((char) => char === text[0]) ? text[0] : text;
      const start = Math.max(0, current + (prefix.length === 1 ? 1 : 0));
      target = [...items.slice(start), ...items.slice(0, start)].find((item) =>
        item.dataset.companyLabel?.toLocaleLowerCase("pt-BR").startsWith(prefix)
      );
    }
    if (!target) return;
    if (target === items[0]) {
      const viewport = event.currentTarget.querySelector<HTMLElement>(
        "[data-radix-select-viewport]"
      );
      if (viewport) viewport.scrollTop = 0;
    }
    target.scrollIntoView({ block: "nearest" });
    target.focus({ preventScroll: true });
  }
  return { reset, pointerEvents, onKeyDownCapture };
}
