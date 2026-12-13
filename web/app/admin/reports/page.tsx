"use client";
import Icon from "@/components/ui/Icon";


import { useSession } from "next-auth/react";
import { Suspense, useState, useEffect, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { apiPath, updateAdminReportTask } from "@/lib/api";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import {
  getMcqCorrectOptionLimit,
  MCQ_OPTION_LABELS,
  getMcqEditorLabels,
  McqOptionLabel,
  parseMcqAnswerLabels,
  serializeMcqAnswerLabels,
  toggleMcqAnswerLabel,
} from "@/lib/question-options";
import { showToast } from "@/lib/toast";
import { hasContentAccess } from "@/lib/admin-access";
import { useAdminPageAccess } from "@/lib/use-admin-page-access";

export const dynamic = "force-dynamic";

interface Report {
  id: number;
  user_id: number;
  task_id: number;
  message: string;
  status: "pending" | "in_progress" | "resolved" | "dismissed";
  created_at: string;
  resolved_at?: string;
  resolved_by?: number;
  user_nickname?: string;
  user_email: string;
  task_text: string;
  task_answer?: string;
  task_question_type?: string;
  task_options?: Array<{ label: string; text: string }> | string | null;
  task_subquestions?: Array<{ text: string; correct?: string }> | string | null;
  task_text_scale?: string | null;
  mini_lesson_title?: string;
  lesson_title?: string;
  section_name?: string;
  section_description?: string;
  module_name?: string;
  module_description?: string;
  resolver_nickname?: string;
  trial_test_title?: string;
  trial_test_id?: number;
  source?: "lesson" | "trial_test";
}

function ReportsPageContent() {
  const { data: session, status } = useSession();
  const sessionEmail = session?.user?.email || null;
  const router = useRouter();
  const { access, loading: accessLoading, allowed } = useAdminPageAccess("review", status, sessionEmail);
  const canManageContent = hasContentAccess(access?.role);
  const searchParams = useSearchParams();
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [updatingStatus, setUpdatingStatus] = useState<string | null>(null);
  const [deletingReport, setDeletingReport] = useState<string | null>(null);
  const [editingTask, setEditingTask] = useState<{ reportId: number; task: any } | null>(null);
  const [taskForm, setTaskForm] = useState({
    text: "",
    answer: "",
    question_type: "input" as "tf" | "mcq" | "mcq6" | "context" | "input" | "select",
    text_scale: "md",
    optionA: "",
    optionB: "",
    optionC: "",
    optionD: "",
    optionE: "",
    optionF: "",
    correctOptions: ["A"] as McqOptionLabel[],
    correctTf: "true" as "true" | "false",
    subQuestion1: "",
    subQuestion2: "",
    correctSub1: "A" as "A" | "B" | "C" | "D",
    correctSub2: "A" as "A" | "B" | "C" | "D",
  });

  const reportKey = (report: Report) => `${report.source || "lesson"}:${report.id}`;

  const fetchReports = useCallback(async () => {
    if (!sessionEmail) return;

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter) {
        params.append("status", statusFilter);
      }
      params.append("email", sessionEmail);

      const [lessonRes, trialRes] = await Promise.all([
        fetch(`${apiPath('admin/reports')}?${params}`),
        fetch(`${apiPath('admin/trial-test-reports')}?${params}`),
      ]);
      if (!lessonRes.ok) {
        throw new Error(`HTTP error! status: ${lessonRes.status}`);
      }
      if (!trialRes.ok) {
        throw new Error(`HTTP error! status: ${trialRes.status}`);
      }
      const [lessonData, trialData] = await Promise.all([lessonRes.json(), trialRes.json()]);
      const merged: Report[] = [
        ...(Array.isArray(lessonData) ? lessonData.map((r: Report) => ({ ...r, source: "lesson" as const })) : []),
        ...(Array.isArray(trialData) ? trialData.map((r: Report) => ({ ...r, source: "trial_test" as const })) : []),
      ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      setReports(merged);
    } catch (e: any) {
      setError(e.message || "Шағымдарды жүктеу қатесі");
    } finally {
      setLoading(false);
    }
  }, [sessionEmail, statusFilter]);

  const updateReportStatus = async (report: Report, newStatus: string) => {
    if (!session?.user?.email) return;

    setUpdatingStatus(reportKey(report));
    try {
      const endpoint =
        report.source === "trial_test"
          ? `admin/trial-test-reports/${report.id}/status`
          : `admin/reports/${report.id}/status`;
      const response = await fetch(`${apiPath(endpoint)}?email=${session.user.email}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: `status=${newStatus}`,
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      // Обновляем локальное состояние
      setReports(reports.map(item =>
        item.id === report.id && item.source === report.source
          ? { ...item, status: newStatus as any, resolved_at: newStatus === "resolved" ? new Date().toISOString() : item.resolved_at }
          : item
      ));

    } catch (e: any) {
      setError(e.message || "Статусты өзгерту қатесі");
    } finally {
      setUpdatingStatus(null);
    }
  };

  const deleteReport = async (report: Report) => {
    if (!session?.user?.email) return;

    setDeletingReport(reportKey(report));
    try {
      const endpoint =
        report.source === "trial_test"
          ? `admin/trial-test-reports/${report.id}`
          : `admin/reports/${report.id}`;
      const response = await fetch(`${apiPath(endpoint)}?email=${encodeURIComponent(session.user.email)}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      // Шағымды тізімнен өшіреміз
      setReports(reports.filter(item => !(item.id === report.id && item.source === report.source)));
      showToast.success("Шағым сәтті жойылды!");

    } catch (e: any) {
      showToast.error(`Қате: ${e.message || "Шағымды жою мүмкін болмады"}`);
    } finally {
      setDeletingReport(null);
    }
  };

  const openTaskEditor = (report: Report) => {
    if (report.source === "trial_test") {
      showToast.error("Сынақ тесті тапсырмаларын бұл беттен өзгертуге болмайды");
      return;
    }

    let parsedOptions: Array<{ label: string; text: string }> = [];
    if (Array.isArray(report.task_options)) {
      parsedOptions = report.task_options;
    } else if (typeof report.task_options === "string" && report.task_options.trim()) {
      try {
        const parsed = JSON.parse(report.task_options);
        if (Array.isArray(parsed)) parsedOptions = parsed;
      } catch {
        parsedOptions = [];
      }
    }
    const optionMap = new Map(
      parsedOptions.map((opt) => [String(opt.label || "").trim().toUpperCase(), String(opt.text || "")])
    );

    let parsedSubquestions: Array<{ text: string; correct?: string }> = [];
    if (Array.isArray(report.task_subquestions)) {
      parsedSubquestions = report.task_subquestions;
    } else if (typeof report.task_subquestions === "string" && report.task_subquestions.trim()) {
      try {
        const parsed = JSON.parse(report.task_subquestions);
        if (Array.isArray(parsed)) parsedSubquestions = parsed;
      } catch {
        parsedSubquestions = [];
      }
    }

    let selectAnswers: string[] = ["A", "A"];
    if (report.task_question_type === "select" && report.task_answer) {
      try {
        const parsedAns = JSON.parse(report.task_answer);
        if (Array.isArray(parsedAns) && parsedAns.length >= 2) {
          selectAnswers = [String(parsedAns[0] || "A").toUpperCase(), String(parsedAns[1] || "A").toUpperCase()];
        }
      } catch {
        // fall back to subquestion.correct below
      }
    }
    const sub1Correct = String(parsedSubquestions[0]?.correct || selectAnswers[0] || "A").toUpperCase();
    const sub2Correct = String(parsedSubquestions[1]?.correct || selectAnswers[1] || "A").toUpperCase();
    const validSelectLabel = (v: string): "A" | "B" | "C" | "D" =>
      (["A", "B", "C", "D"].includes(v) ? v : "A") as "A" | "B" | "C" | "D";

    const qType = (report.task_question_type || "input") as "tf" | "mcq" | "mcq6" | "context" | "input" | "select";
    const parsedCorrectMcq = parseMcqAnswerLabels(report.task_answer || "");

    setEditingTask({ reportId: report.id, task: report });
    setTaskForm({
      text: report.task_text || "",
      answer: report.task_answer || "",
      question_type: qType,
      text_scale: report.task_text_scale || "md",
      optionA: optionMap.get("A") || "",
      optionB: optionMap.get("B") || "",
      optionC: optionMap.get("C") || "",
      optionD: optionMap.get("D") || "",
      optionE: optionMap.get("E") || "",
      optionF: optionMap.get("F") || "",
      correctOptions: parsedCorrectMcq.length > 0 ? parsedCorrectMcq : ["A"],
      correctTf: qType === "tf" ? (report.task_answer === "true" || report.task_answer === "1" ? "true" : "false") : "true",
      subQuestion1: parsedSubquestions[0]?.text || "",
      subQuestion2: parsedSubquestions[1]?.text || "",
      correctSub1: validSelectLabel(sub1Correct),
      correctSub2: validSelectLabel(sub2Correct),
    });
  };

  const saveTaskChanges = async () => {
    if (!session?.user?.email || !editingTask) return;

    try {
      const formData = new FormData();
      formData.append("text", taskForm.text);
      formData.append("answer", taskForm.answer);
      formData.append("question_type", taskForm.question_type);
      formData.append("text_scale", taskForm.text_scale || "md");

      if (taskForm.question_type === "mcq" || taskForm.question_type === "mcq6" || taskForm.question_type === "context") {
        const options = [
          { label: "A", text: taskForm.optionA },
          { label: "B", text: taskForm.optionB },
          { label: "C", text: taskForm.optionC },
          { label: "D", text: taskForm.optionD },
          ...(taskForm.question_type === "mcq6"
            ? [
                { label: "E", text: taskForm.optionE },
                { label: "F", text: taskForm.optionF },
              ]
            : []),
        ];
        if (options.some((o) => !o.text.trim())) {
          showToast.error("Барлық жауап нұсқаларын толтырыңыз");
          return;
        }
        if (taskForm.correctOptions.length === 0) {
          showToast.error("Кем дегенде бір дұрыс жауап таңдаңыз");
          return;
        }
        formData.append("options", JSON.stringify(options));
        formData.set("answer", serializeMcqAnswerLabels(taskForm.correctOptions));
      } else if (taskForm.question_type === "select") {
        const options = [
          { label: "A", text: taskForm.optionA },
          { label: "B", text: taskForm.optionB },
          { label: "C", text: taskForm.optionC },
          { label: "D", text: taskForm.optionD },
        ];
        if (options.some((o) => !o.text.trim()) || !taskForm.subQuestion1.trim() || !taskForm.subQuestion2.trim()) {
          showToast.error("Барлық нұсқалар мен қосымша сұрақтарды толтырыңыз");
          return;
        }
        const subquestions = [
          { text: taskForm.subQuestion1, correct: taskForm.correctSub1 },
          { text: taskForm.subQuestion2, correct: taskForm.correctSub2 },
        ];
        formData.append("options", JSON.stringify(options));
        formData.append("subquestions", JSON.stringify(subquestions));
        formData.set("answer", JSON.stringify([taskForm.correctSub1, taskForm.correctSub2]));
      } else if (taskForm.question_type === "tf") {
        formData.set("answer", taskForm.correctTf);
      }

      const result = await updateAdminReportTask(
        editingTask.task.task_id,
        session.user.email,
        formData
      );
      if (result.error || !result.data?.success) {
        throw new Error(result.error || "Failed to update task");
      }

      showToast.success("Тапсырма сәтті жаңартылды!");
      setEditingTask(null);

      // Refresh reports to show updated task info
      void fetchReports();

    } catch (e: any) {
      showToast.error(`Қате: ${e.message || "Тапсырманы жаңарту мүмкін болмады"}`);
    }
  };

  useEffect(() => {
    if (allowed && sessionEmail) {
      void fetchReports();
    }
  }, [allowed, sessionEmail, fetchReports]);

  const getStatusColor = (status: string) => {
    switch (status) {
      case "pending": return "bg-qmu-gold-soft text-qmu-gold border border-qmu-gold-line";
      case "in_progress": return "bg-qmu-brand-soft text-qmu-brand-ink border border-qmu-brand-line";
      case "resolved": return "bg-qmu-success-soft text-qmu-success border border-qmu-success-line";
      case "dismissed": return "bg-qmu-surface-2 text-qmu-muted border border-qmu-border";
      default: return "bg-qmu-surface-2 text-qmu-muted border border-qmu-border";
    }
  };

  const getStatusText = (status: string) => {
    switch (status) {
      case "pending": return "Күтуде";
      case "in_progress": return "Өңделуде";
      case "resolved": return "Шешілді";
      case "dismissed": return "Қабылданбады";
      default: return status;
    }
  };

  const moduleReports = reports.filter((report) => report.source !== "trial_test");
  const trialReports = reports.filter((report) => report.source === "trial_test");
  const currentView = searchParams?.get("type") === "trial" ? "trial" : "module";
  const setView = (nextView: "module" | "trial") => {
    const params = new URLSearchParams(searchParams ? searchParams.toString() : "");
    params.set("type", nextView === "trial" ? "trial" : "module");
    router.push(`/admin/reports?${params.toString()}`);
  };

  const renderReportList = (items: Report[]) => {
    if (items.length === 0) {
      return (
        <div className="qmu-card text-center py-8 sm:py-10">
          <div className="text-qmu-muted text-sm sm:text-base">Шағымдар табылмады</div>
        </div>
      );
    }

    return (
      <div className="space-y-4">
        {items.map((report) => (
          <div key={`${report.source || "lesson"}-${report.id}`} className="qmu-card p-4 sm:p-6">
            <div className="flex flex-col lg:flex-row justify-between items-start gap-4 mb-4">
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${getStatusColor(report.status)}`}>
                    {getStatusText(report.status)}
                  </span>
                  <span className="text-xs font-mono text-qmu-muted">
                    ID: {report.id}
                  </span>
                </div>
                <div className="space-y-2 text-sm text-qmu-fg-2">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                    <strong className="text-qmu-fg">Пайдаланушы:</strong>
                    <span className="break-all">{report.user_nickname || report.user_email}</span>
                  </div>
                  {(report.module_name || report.section_name || report.mini_lesson_title) && (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                      <strong className="text-qmu-fg">Модуль/Бөлім:</strong>
                      <span className="break-words">
                        {report.module_name || "Белгісіз"}
                        {report.section_name && <><Icon name="chevronRight" /> {report.section_name}</>}
                        {report.lesson_title && <><Icon name="chevronRight" /> {report.lesson_title}</>}
                        {report.mini_lesson_title && <><Icon name="chevronRight" /> {report.mini_lesson_title}</>}
                      </span>
                    </div>
                  )}
                  {report.trial_test_title && (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                      <strong className="text-qmu-fg">Сынақ тесті:</strong>
                      <span className="break-words">{report.trial_test_title}</span>
                    </div>
                  )}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                    <strong className="text-qmu-fg">Тапсырма ID:</strong>
                    <span>{report.task_id}</span>
                  </div>
                  <div>
                    <strong className="text-qmu-fg">Тапсырма:</strong>{" "}
                    <span className="break-words">{report.task_text?.substring(0, 100)}...</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                    <strong className="text-qmu-fg">Жасалған:</strong>
                    <span>{new Date(report.created_at).toLocaleString('kk-KZ')}</span>
                  </div>
                  {report.resolved_at && (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                      <strong className="text-qmu-fg">Шешілген:</strong>
                      <span>
                        {new Date(report.resolved_at).toLocaleString('kk-KZ')}
                        {report.resolver_nickname && ` (${report.resolver_nickname})`}
                      </span>
                    </div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 w-full lg:w-auto">
                {report.status === "pending" && (
                  <button
                    onClick={() => updateReportStatus(report, "in_progress")}
                    disabled={updatingStatus === reportKey(report)}
                    className="qmu-btn-primary px-3 py-2 text-sm disabled:opacity-50 flex-1 sm:flex-none min-w-0"
                  >
                    {updatingStatus === reportKey(report) ? "..." : "Өңдеуге алу"}
                  </button>
                )}
                {(report.status === "pending" || report.status === "in_progress") && (
                  <button
                    onClick={() => updateReportStatus(report, "resolved")}
                    disabled={updatingStatus === reportKey(report)}
                    className="rounded-xl bg-qmu-success-solid hover:bg-qmu-success-hover text-white font-bold px-3 py-2 text-sm shadow-qmu-success disabled:opacity-50 flex-1 sm:flex-none min-w-0"
                  >
                    {updatingStatus === reportKey(report) ? "..." : "Шешу"}
                  </button>
                )}
                {report.status !== "resolved" && report.status !== "dismissed" && (
                  <button
                    onClick={() => updateReportStatus(report, "dismissed")}
                    disabled={updatingStatus === reportKey(report)}
                    className="qmu-btn-secondary px-3 py-2 text-sm disabled:opacity-50 flex-1 sm:flex-none min-w-0"
                  >
                    {updatingStatus === reportKey(report) ? "..." : "Қабылдамау"}
                  </button>
                )}
                {report.source !== "trial_test" && (
                  <button
                    onClick={() => openTaskEditor(report)}
                    className="qmu-btn-secondary px-3 py-2 text-sm flex-1 sm:flex-none min-w-0"
                  >
                    <Icon name="edit" /> Өзгерту
                  </button>
                )}
                <button
                  onClick={() => deleteReport(report)}
                  disabled={deletingReport === reportKey(report)}
                  className="rounded-xl bg-qmu-danger-solid hover:bg-qmu-danger-hover text-white font-bold px-3 py-2 text-sm shadow-qmu-danger disabled:opacity-50 flex-1 sm:flex-none min-w-0"
                >
                  {deletingReport === reportKey(report) ? "..." : <><Icon name="trash" /> Жою</>}
                </button>
              </div>
            </div>
            <div className="border-t border-qmu-border pt-4">
              <div className="text-qmu-fg font-bold mb-2 text-sm sm:text-base">Хабарлама:</div>
              <div className="bg-qmu-surface-2 border border-qmu-border rounded-xl p-3 text-qmu-fg-2 whitespace-pre-wrap text-sm sm:text-base break-words">
                {report.message}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  if (status === "loading" || accessLoading) {
    return (
      <div className="qmu-page min-h-screen flex items-center justify-center">
        <div className="text-xl font-bold text-qmu-fg">Жүктелуде...</div>
      </div>
    );
  }

  if (!session?.user?.email || !allowed) {
    return (
      <div className="qmu-page min-h-screen flex items-center justify-center">
        <div className="text-xl font-bold text-qmu-fg">{!session?.user?.email ? "Кіру қажет" : "Қолжетім жоқ"}</div>
      </div>
    );
  }

  return (
    <div className="qmu-page min-h-screen pb-20 md:pb-0">
      <DesktopNav currentPage="admin" />
      <main className="md:ml-64 flex justify-center px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <div className="w-full max-w-7xl">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
          <h1 className="qmu-display text-2xl sm:text-3xl font-extrabold text-qmu-fg">Шағымдар</h1>
          <Link
            href={canManageContent ? "/admin/cms" : "/admin"}
            className="qmu-btn-secondary px-4 py-2 text-sm w-full sm:w-auto text-center"
          >
            {canManageContent ? "CMS-ке қайту" : "Әкімші панеліне қайту"}
          </Link>
        </div>

        {/* Статус бойынша сүзгі */}
        <div className="qmu-card p-4 mb-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-4">
            <label className="text-sm font-bold text-qmu-fg-2 whitespace-nowrap">Статус бойынша сүзу:</label>
            <div className="flex gap-2 w-full sm:w-auto">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none flex-1 sm:flex-none min-w-0"
              >
                <option value="">Барлық</option>
                <option value="pending">Күтуде</option>
                <option value="in_progress">Өңделуде</option>
                <option value="resolved">Шешілді</option>
                <option value="dismissed">Қабылданбады</option>
              </select>
              <button
                onClick={fetchReports}
                className="qmu-btn-primary px-4 py-2 text-sm whitespace-nowrap"
              >
                Жаңарту
              </button>
            </div>
            <div className="text-xs text-qmu-muted">
              Шағымдарда модуль/бөлім ақпараты көрсетіледі
            </div>
          </div>
        </div>

        {/* Қате */}
        {error && (
          <div className="bg-qmu-danger-soft border border-qmu-danger-line text-qmu-danger px-4 py-3 rounded-xl mb-6 text-sm sm:text-base">
            {error}
          </div>
        )}

        {/* Жүктелу */}
        {loading && (
          <div className="text-center py-8 sm:py-12">
            <div className="text-qmu-muted text-base sm:text-lg">Жүктелуде...</div>
          </div>
        )}

        {/* Шағымдар */}
        {!loading && (
          <div className="space-y-6">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setView("module")}
                className={`px-4 py-2 rounded-xl text-sm font-bold transition-colors ${
                  currentView === "module"
                    ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                    : "bg-qmu-surface border-2 border-qmu-border text-qmu-fg-2 hover:bg-qmu-surface-2"
                }`}
              >
                Модульден келген шағымдар ({moduleReports.length})
              </button>
              <button
                type="button"
                onClick={() => setView("trial")}
                className={`px-4 py-2 rounded-xl text-sm font-bold transition-colors ${
                  currentView === "trial"
                    ? "bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                    : "bg-qmu-surface border-2 border-qmu-border text-qmu-fg-2 hover:bg-qmu-surface-2"
                }`}
              >
                Сынақ тестінен келген шағымдар ({trialReports.length})
              </button>
            </div>

            <div>
              <h2 className="qmu-display text-xl sm:text-2xl font-bold text-qmu-fg mb-4">
                {currentView === "trial" ? "Сынақ тестінен келген шағымдар" : "Модульден келген шағымдар"}
              </h2>
              {currentView === "trial"
                ? renderReportList(trialReports)
                : renderReportList(moduleReports)}
            </div>
          </div>
        )}
        </div>
      </main>
      <MobileNav currentPage="admin" />

      {/* Task Edit Modal */}
      {editingTask && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-qmu-surface border-2 border-qmu-border rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              <h3 className="qmu-display text-lg font-bold text-qmu-fg mb-4">Тапсырманы өңдеу</h3>

              {/* Task location info */}
              {(editingTask.task.module_name || editingTask.task.section_name || editingTask.task.lesson_title || editingTask.task.mini_lesson_title) && (
                <div className="mb-4 p-3 bg-qmu-brand-soft border border-qmu-brand-line rounded-xl">
                  <div className="text-sm text-qmu-brand-ink">
                    <strong>Орналасқан жері:</strong>
                    <div className="mt-1 space-y-0.5">
                      {editingTask.task.module_name && <div><Icon name="book" /> Модуль: {editingTask.task.module_name}</div>}
                      {editingTask.task.section_name && <div><Icon name="book" /> Бөлім: {editingTask.task.section_name}</div>}
                      {editingTask.task.lesson_title && <div><Icon name="test" /> Сабақ: {editingTask.task.lesson_title}</div>}
                      {editingTask.task.mini_lesson_title && <div><Icon name="edit" /> Мини-сабақ: {editingTask.task.mini_lesson_title}</div>}
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-bold text-qmu-fg-2 mb-1">
                    Тапсырма мәтіні
                  </label>
                  <textarea
                    value={taskForm.text}
                    onChange={(e) => setTaskForm({ ...taskForm, text: e.target.value })}
                    className="w-full border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none"
                    rows={3}
                  />
                </div>

                {taskForm.question_type === "input" && (
                  <div>
                    <label className="block text-sm font-bold text-qmu-fg-2 mb-1">
                      Жауап
                    </label>
                    <input
                      type="text"
                      value={taskForm.answer}
                      onChange={(e) => setTaskForm({ ...taskForm, answer: e.target.value })}
                      className="w-full border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-sm font-bold text-qmu-fg-2 mb-1">
                    Сұрақ түрі
                  </label>
                  <select
                    value={taskForm.question_type}
                    onChange={(e) => {
                      const nextType = e.target.value as "tf" | "mcq" | "mcq6" | "context" | "input" | "select";
                      const filteredCorrect = taskForm.correctOptions
                        .filter((label) => getMcqEditorLabels(nextType).includes(label))
                        .slice(0, getMcqCorrectOptionLimit(nextType));
                      setTaskForm({
                        ...taskForm,
                        question_type: nextType,
                        correctOptions: filteredCorrect.length > 0 ? filteredCorrect : ["A"],
                      });
                    }}
                    className="border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none"
                  >
                    <option value="input">Мәтін енгізу</option>
                    <option value="tf">Шын/Жалған</option>
                    <option value="mcq">Көп таңдаулы (4 жауап)</option>
                    <option value="mcq6">Көп таңдаулы (6 жауап)</option>
                    <option value="context">Контекст</option>
                    <option value="select">Сәйкестендіру</option>
                  </select>
                </div>

                {(taskForm.question_type === "mcq" || taskForm.question_type === "mcq6" || taskForm.question_type === "context" || taskForm.question_type === "select") && (
                  <div className="space-y-3">
                    <h4 className="font-bold text-qmu-fg">Нұсқалар:</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-sm text-qmu-muted mb-1">A:</label>
                        <input
                          type="text"
                          value={taskForm.optionA}
                          onChange={(e) => setTaskForm({ ...taskForm, optionA: e.target.value })}
                          className="w-full border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-2.5 py-1.5 text-sm focus:border-qmu-brand focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-sm text-qmu-muted mb-1">B:</label>
                        <input
                          type="text"
                          value={taskForm.optionB}
                          onChange={(e) => setTaskForm({ ...taskForm, optionB: e.target.value })}
                          className="w-full border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-2.5 py-1.5 text-sm focus:border-qmu-brand focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-sm text-qmu-muted mb-1">C:</label>
                        <input
                          type="text"
                          value={taskForm.optionC}
                          onChange={(e) => setTaskForm({ ...taskForm, optionC: e.target.value })}
                          className="w-full border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-2.5 py-1.5 text-sm focus:border-qmu-brand focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-sm text-qmu-muted mb-1">D:</label>
                        <input
                          type="text"
                          value={taskForm.optionD}
                          onChange={(e) => setTaskForm({ ...taskForm, optionD: e.target.value })}
                          className="w-full border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-2.5 py-1.5 text-sm focus:border-qmu-brand focus:outline-none"
                        />
                      </div>
                      {taskForm.question_type === "mcq6" && (
                        <>
                          <div>
                            <label className="block text-sm text-qmu-muted mb-1">E:</label>
                            <input
                              type="text"
                              value={taskForm.optionE}
                              onChange={(e) => setTaskForm({ ...taskForm, optionE: e.target.value })}
                              className="w-full border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-2.5 py-1.5 text-sm focus:border-qmu-brand focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-sm text-qmu-muted mb-1">F:</label>
                            <input
                              type="text"
                              value={taskForm.optionF}
                              onChange={(e) => setTaskForm({ ...taskForm, optionF: e.target.value })}
                              className="w-full border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-2.5 py-1.5 text-sm focus:border-qmu-brand focus:outline-none"
                            />
                          </div>
                        </>
                      )}
                    </div>
                    {(taskForm.question_type === "mcq" || taskForm.question_type === "mcq6" || taskForm.question_type === "context") && (
                    <div>
                      <label className="block text-sm font-bold text-qmu-fg-2 mb-1">
                        Дұрыс жауап
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {MCQ_OPTION_LABELS.slice(0, taskForm.question_type === "mcq6" ? 6 : 4).map((label) => {
                          const isSelected = taskForm.correctOptions.includes(label);
                          return (
                            <button
                              key={label}
                              type="button"
                              onClick={() =>
                                setTaskForm((prev) => {
                                  if (prev.correctOptions.includes(label) && prev.correctOptions.length <= 1) return prev;
                                  return {
                                    ...prev,
                                    correctOptions: parseMcqAnswerLabels(
                                      toggleMcqAnswerLabel(
                                        serializeMcqAnswerLabels(prev.correctOptions),
                                        label,
                                        getMcqCorrectOptionLimit(prev.question_type)
                                      )
                                    ),
                                  };
                                })
                              }
                              className={`h-9 min-w-9 rounded-xl border-2 px-2.5 text-sm font-bold transition-colors ${
                                isSelected
                                  ? "border-qmu-brand bg-qmu-brand text-qmu-brand-fg shadow-qmu-brand-edge"
                                  : "border-qmu-border bg-qmu-surface text-qmu-fg hover:bg-qmu-surface-2"
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    )}
                    {taskForm.question_type === "select" && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 items-center">
                          <input
                            type="text"
                            placeholder="1-қосымша сұрақ"
                            value={taskForm.subQuestion1}
                            onChange={(e) => setTaskForm({ ...taskForm, subQuestion1: e.target.value })}
                            className="w-full border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-2.5 py-1.5 text-sm focus:border-qmu-brand focus:outline-none"
                          />
                          <select
                            aria-label="1-қосымша сұрақтың дұрыс жауабы"
                            value={taskForm.correctSub1}
                            onChange={(e) => setTaskForm({ ...taskForm, correctSub1: e.target.value as "A" | "B" | "C" | "D" })}
                            className="border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-2.5 py-1.5 text-sm focus:border-qmu-brand focus:outline-none"
                          >
                            {["A", "B", "C", "D"].map((l) => <option key={l} value={l}>{l}</option>)}
                          </select>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 items-center">
                          <input
                            type="text"
                            placeholder="2-қосымша сұрақ"
                            value={taskForm.subQuestion2}
                            onChange={(e) => setTaskForm({ ...taskForm, subQuestion2: e.target.value })}
                            className="w-full border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-2.5 py-1.5 text-sm focus:border-qmu-brand focus:outline-none"
                          />
                          <select
                            aria-label="2-қосымша сұрақтың дұрыс жауабы"
                            value={taskForm.correctSub2}
                            onChange={(e) => setTaskForm({ ...taskForm, correctSub2: e.target.value as "A" | "B" | "C" | "D" })}
                            className="border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-2.5 py-1.5 text-sm focus:border-qmu-brand focus:outline-none"
                          >
                            {["A", "B", "C", "D"].map((l) => <option key={l} value={l}>{l}</option>)}
                          </select>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {taskForm.question_type === "tf" && (
                  <div>
                    <label className="block text-sm font-bold text-qmu-fg-2 mb-1">
                      Дұрыс жауап
                    </label>
                    <select
                      value={taskForm.correctTf}
                      onChange={(e) => setTaskForm({ ...taskForm, correctTf: e.target.value as any })}
                      className="border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-xl px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none"
                    >
                      <option value="true">Шын</option>
                      <option value="false">Жалған</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-3 mt-6">
                <button
                  onClick={() => setEditingTask(null)}
                  className="qmu-btn-secondary px-4 py-2 text-sm"
                >
                  Бас тарту
                </button>
                <button
                  onClick={saveTaskChanges}
                  className="qmu-btn-primary px-4 py-2 text-sm"
                >
                  Сақтау
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ReportsPage() {
  return (
    <Suspense fallback={<div className="qmu-page min-h-screen" />}>
      <ReportsPageContent />
    </Suspense>
  );
}
