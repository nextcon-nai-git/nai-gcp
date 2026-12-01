"use client";

import { useCallback, useEffect, useRef } from "react";

type PendingDialog = {
  menu: HTMLElement;
  trigger: HTMLElement;
  dialogId: string;
  open: () => void;
};

/** Opens a dialog only after its source dropdown has released focus and pointer locks. */
export function useDropdownDialogTransition() {
  const mounted = useRef(true);
  const pending = useRef<PendingDialog | null>(null);
  const returnFocus = useRef<Pick<PendingDialog, "dialogId" | "trigger"> | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current = null;
      returnFocus.current = null;
    };
  }, []);

  const deferOpen = useCallback((event: Event, dialogId: string, open: () => void) => {
    pending.current = null;
    if (!mounted.current) return;
    const item = event.currentTarget ?? event.target;
    const menu = item instanceof HTMLElement ? item.closest<HTMLElement>('[role="menu"]') : null;
    const triggerId = menu?.getAttribute("aria-labelledby");
    const trigger = triggerId ? menu?.ownerDocument.getElementById(triggerId) : null;
    if (!menu || !(trigger instanceof HTMLElement) || !trigger.isConnected) return;
    pending.current = { menu, trigger, dialogId, open };
    // Do not prevent selection: Radix must close and unmount the menu naturally.
  }, []);

  const onMenuCloseAutoFocus = useCallback((event: Event) => {
    const next = pending.current;
    if (!next || (event.currentTarget ?? event.target) !== next.menu) return;
    pending.current = null;
    // The owning row can disappear during a filter, context change or navigation.
    if (!mounted.current || !next.trigger.isConnected) return;
    event.preventDefault();
    returnFocus.current = { dialogId: next.dialogId, trigger: next.trigger };
    next.open();
  }, []);

  const onDialogCloseAutoFocus = useCallback((dialogId: string, event: Event) => {
    const target = returnFocus.current;
    if (!target || target.dialogId !== dialogId) return;
    returnFocus.current = null;
    if (!mounted.current || !target.trigger.isConnected) return;
    event.preventDefault();
    target.trigger.focus();
  }, []);

  return { deferOpen, onMenuCloseAutoFocus, onDialogCloseAutoFocus };
}
