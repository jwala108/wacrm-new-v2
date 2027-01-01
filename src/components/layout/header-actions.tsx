"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { usePhone } from "@/hooks/use-media-query";

const SLOT = "header-actions";
const never = () => () => {};

export function HeaderActionsSlot() {
  return <div id={SLOT} className="contents" />;
}

/** On a phone a page puts its main button in the top bar. */
export function HeaderActions({ children }: { children: ReactNode }) {
  const phone = usePhone();
  const slot = useSyncExternalStore(never, () => document.getElementById(SLOT), () => null);
  return phone && slot ? createPortal(children, slot) : null;
}
