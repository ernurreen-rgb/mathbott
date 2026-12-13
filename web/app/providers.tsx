"use client";

import { SessionProvider } from "next-auth/react";
import { Toaster } from "react-hot-toast";
import { PresenceProvider } from "@/components/presence/PresenceProvider";
import { DesktopNavProvider } from "@/lib/desktop-nav-context";
import QuizGuestSync from "@/components/quiz/QuizGuestSync";
import ServiceWorkerRegister from "@/components/ServiceWorkerRegister";
import ErrorReporting from "@/components/ErrorReporting";
import { I18nProvider } from "@/lib/i18n/provider";
import type { Locale } from "@/lib/i18n/config";
import { ThemeProvider } from "@/lib/theme/provider";

export function Providers({ locale, signedIn, children }: { locale: Locale; signedIn: boolean; children: React.ReactNode }) {
  return (
    <SessionProvider>
      <ThemeProvider initialSignedIn={signedIn}>
        <I18nProvider initialLocale={locale}>
          <QuizGuestSync />
          <ServiceWorkerRegister />
          <ErrorReporting />
          <DesktopNavProvider>
            <PresenceProvider>{children}</PresenceProvider>
          </DesktopNavProvider>
          {/* react-hot-toast styles its cards inline (white); enforce Qarqyn surface in both themes. */}
          <Toaster
            toastOptions={{
              className:
                "!bg-qmu-surface !text-qmu-fg !border-2 !border-qmu-border !rounded-2xl !font-semibold !shadow-lg",
            }}
          />
        </I18nProvider>
      </ThemeProvider>
    </SessionProvider>
  );
}
