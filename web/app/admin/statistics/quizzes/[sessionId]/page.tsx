"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useState } from "react";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import { finishAdminQuizSession, getAdminQuizSessionAnalysis } from "@/lib/api";
import { isAllowedForPage } from "@/lib/admin-access";
import { saveFile } from "@/lib/constructor-export";
import { buildQuizAnalysisSheets, quizAnalysisFilename } from "@/lib/quiz-analysis-export";
import { useAdminPageAccess } from "@/lib/use-admin-page-access";
import { buildXlsx, XLSX_MIME } from "@/lib/xlsx";
import type { QuizSessionAnalysis } from "@/types";
import styles from "../../Statistics.module.css";
import QuizSessionView from "./_components/QuizSessionView";

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.page}>
      <DesktopNav />
      <main className={`${styles.main} md:ml-64`}><div className={styles.shell}>{children}</div></main>
      <MobileNav currentPage="admin" />
    </div>
  );
}

export default function QuizSessionAnalysisPage() {
  const params = useParams<{ sessionId: string }>();
  const sessionId = Number(params.sessionId);
  const validId = Number.isInteger(sessionId) && sessionId > 0;
  const { data: session, status } = useSession();
  const email = session?.user?.email || null;
  const { access, loading: accessLoading } = useAdminPageAccess("review", status, email);
  const authorized = !accessLoading && !!access?.is_admin && isAllowedForPage("review", access.role);

  const [data, setData] = useState<QuizSessionAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    if (!email || !authorized || !validId) return;
    setLoading(true);
    const result = await getAdminQuizSessionAnalysis(sessionId, email);
    setLoading(false);
    if (result.data) setData(result.data);
    setError(result.status === 404 ? "Мұндай ойын табылмады." : result.error);
  }, [email, authorized, validId, sessionId]);

  useEffect(() => { void load(); }, [load]);

  const finish = useCallback(async () => {
    if (!email || !data) return;
    if (!window.confirm("Ойынды аяқтайсыз ба? Ойыншылар бұдан былай жауап бере алмайды, бірақ нәтижелерін көреді.")) return;
    setFinishing(true);
    const result = await finishAdminQuizSession(data.session.session_id, email);
    setFinishing(false);
    if (result.data) setData(result.data);
    setError(result.error);
  }, [email, data]);

  const exportXlsx = useCallback(async () => {
    if (!data) return;
    setExporting(true);
    try {
      saveFile(await buildXlsx(buildQuizAnalysisSheets(data)), quizAnalysisFilename(data), XLSX_MIME);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "Excel файлын жасау мүмкін болмады");
    } finally {
      setExporting(false);
    }
  }, [data]);

  if (status === "loading" || accessLoading) {
    return <Shell><div className={styles.skeletonBlock} style={{ height: 420 }} role="status" aria-busy="true" aria-label="Жүктелуде" /></Shell>;
  }
  if (!session || !authorized) return <Shell><p className={styles.empty}>Қолжетім жоқ.</p></Shell>;

  return (
    <Shell>
      <nav className={styles.breadcrumbs} aria-label="Навигация">
        <Link href="/admin">Әкімші панелі</Link><span aria-hidden="true">/</span>
        <Link href="/admin/statistics?tab=quizzes">Статистика · Квиздер</Link><span aria-hidden="true">/</span>
        <span aria-current="page">Ойын #{validId ? sessionId : "?"}</span>
      </nav>
      {error && (
        <div role="alert" className={styles.alert} style={{ marginBottom: 16 }}>
          <span>{validId ? error : "Ойын нөмірі қате."}</span>
          {validId && !data && error !== "Мұндай ойын табылмады." && <button type="button" className={`${styles.button} ${styles.buttonSmall}`} onClick={() => void load()}>Қайталау</button>}
        </div>
      )}
      {!validId ? <p className={styles.empty}>Ойын нөмірі қате.</p>
        : !data ? (loading || !error ? <div className={styles.skeletonBlock} style={{ height: 420 }} role="status" aria-busy="true" aria-label="Жүктелуде" /> : null)
          : (
            <div className={styles.panel} data-stale={loading} aria-busy={loading}>
              <QuizSessionView data={data} onFinish={data.session.status === "finished" ? null : () => void finish()}
                finishing={finishing} onExport={() => void exportXlsx()} exporting={exporting} />
            </div>
          )}
    </Shell>
  );
}
