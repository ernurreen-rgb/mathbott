"use client";

import type { ReactNode } from "react";
import { useSession } from "next-auth/react";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";

/**
 * The side and bottom menus around quiz pages that guests can open too (history, mistake review).
 * A signed-in student keeps the menus like on every other page; a guest who joined by PIN has no
 * account pages to go to, so the menus stay hidden once the session says so.
 */
export default function QuizNavFrame({ children }: { children: ReactNode }) {
  const { status } = useSession();
  if (status === "unauthenticated") return <>{children}</>;
  return (
    <div className="qmu-page min-h-screen pb-24 md:pb-0 md:pl-64">
      <DesktopNav currentPage="quizzes" />
      <MobileNav currentPage="quizzes" />
      {children}
    </div>
  );
}
