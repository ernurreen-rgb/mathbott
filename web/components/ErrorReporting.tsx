"use client";

import { useEffect } from "react";
import { installGlobalErrorReporting } from "@/lib/error-report";

/** Sends errors no component caught to the admin error log (/admin/ops?tab=errors). Renders nothing. */
export default function ErrorReporting() {
  useEffect(() => {
    installGlobalErrorReporting();
  }, []);
  return null;
}
