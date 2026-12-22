"use client";

import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * The address somebody asked for, on the place that is kept for it. The page
 * is made before anybody asks for anything, so only the browser knows; and an
 * address that could never be a handle is not repeated back.
 */
export default function Asked() {
  const path = usePathname();
  const here = useSyncExternalStore(never, () => true, () => false);
  // short enough to be one. whether it may be claimed is decided when somebody tries to
  const handle = here ? /^\/(\w{3,20})$/.exec(path)?.[1]?.toLowerCase() : undefined;
  return <>canon.so/{handle ?? "…"}</>;
}
