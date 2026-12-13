"use client";
import Icon from "@/components/ui/Icon";


import { useSession } from "next-auth/react";
import { useCallback, useEffect, useState } from "react";
import { apiPath } from "@/lib/api";
import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import { useAdminPageAccess } from "@/lib/use-admin-page-access";

interface Section {
  id: number;
  name: string;
  module_id: number;
  sort_order: number;
  guide?: string | null;
}

interface Module {
  id: number;
  name: string;
}

export default function SectionGuidesPage() {
  const { data: session, status } = useSession();
  const sessionEmail = session?.user?.email || null;
  const { loading: accessLoading, allowed } = useAdminPageAccess("content", status, sessionEmail);
  const [modules, setModules] = useState<Module[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [selectedModule, setSelectedModule] = useState<number | null>(null);
  const [selectedSection, setSelectedSection] = useState<number | null>(null);
  const [guideText, setGuideText] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedSection) {
      setGuideText("");
      return;
    }
    const section = sections.find((s) => s.id === selectedSection);
    setGuideText(section?.guide || "");
  }, [selectedSection, sections]);

  const fetchModules = useCallback(async () => {
    if (!sessionEmail) return;
    setError(null);
    try {
      const res = await fetch(`${apiPath("admin/modules")}?email=${encodeURIComponent(sessionEmail)}`);
      if (!res.ok) {
        throw new Error("Модульдерді жүктеу қатесі");
      }
      const data = await res.json();
      setModules(data);
    } catch (e: any) {
      setError(e?.message || "Модульдерді жүктеу қатесі");
    }
  }, [sessionEmail]);

  const fetchSections = useCallback(async (moduleId: number) => {
    if (!sessionEmail) return;
    setError(null);
    try {
      const res = await fetch(
        `${apiPath(`admin/modules/${moduleId}/sections`)}?email=${encodeURIComponent(sessionEmail)}`
      );
      if (!res.ok) {
        throw new Error("Бөлімдерді жүктеу қатесі");
      }
      const data = await res.json();
      setSections(data);
      setSelectedSection(null);
      setGuideText("");
    } catch (e: any) {
      setError(e?.message || "Бөлімдерді жүктеу қатесі");
    }
  }, [sessionEmail]);

  useEffect(() => {
    if (allowed && sessionEmail) {
      void fetchModules();
    }
  }, [allowed, sessionEmail, fetchModules]);

  useEffect(() => {
    if (allowed && selectedModule && sessionEmail) {
      void fetchSections(selectedModule);
    } else {
      setSections([]);
      setSelectedSection(null);
      setGuideText("");
    }
  }, [allowed, selectedModule, sessionEmail, fetchSections]);

  const saveGuide = async () => {
    if (!sessionEmail || !selectedSection) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const formData = new FormData();
      formData.append("email", sessionEmail);
      formData.append("guide", guideText);

      const res = await fetch(apiPath(`admin/sections/${selectedSection}`), {
        method: "PUT",
        body: formData,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error((data as any)?.detail || "Анықтамалықты сақтау қатесі");
      }
      const updated = await res.json();
      setSections((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      setSuccess("Анықтамалық сақталды");
    } catch (e: any) {
      setError(e?.message || "Сақтау қатесі");
    } finally {
      setSaving(false);
    }
  };

  if (status === "loading" || accessLoading) {
    return (
      <div className="qmu-page min-h-screen flex items-center justify-center">
        <div className="text-xl font-bold text-qmu-fg">Жүктелуде...</div>
      </div>
    );
  }

  if (!session || !allowed) {
    return (
      <div className="qmu-page min-h-screen flex items-center justify-center">
        <div className="text-xl font-bold text-qmu-fg">{!session ? "Әкімші бетіне кіру үшін авторизация керек" : "Қолжетім жоқ"}</div>
      </div>
    );
  }

  return (
    <div className="qmu-page min-h-screen pb-20 md:pb-0">
      <DesktopNav />
      <main className="md:ml-64 flex justify-center px-4 sm:px-6 lg:px-8 py-8">
        <div className="w-full max-w-5xl">
          <div className="qmu-card p-6 mb-6">
            <h1 className="qmu-display text-2xl sm:text-3xl font-extrabold text-qmu-fg flex items-center gap-2.5 mb-4">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-qmu-brand-soft text-qmu-brand-ink border border-qmu-brand-line">
                <Icon name="book" size={20} />
              </span>
              Бөлімдер бойынша анықтамалықтар
            </h1>
            {error && (
              <div className="mb-4 rounded-xl bg-qmu-danger-soft border border-qmu-danger-line px-4 py-2.5 text-sm text-qmu-danger">
                {error}
              </div>
            )}
            {success && (
              <div className="mb-4 rounded-xl bg-qmu-success-soft border border-qmu-success-line px-4 py-2.5 text-sm text-qmu-success">
                {success}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div className="space-y-3">
                <div>
                  <div className="text-sm font-bold text-qmu-fg-2 mb-1">Модуль</div>
                  <select
                    className="w-full rounded-xl border-2 border-qmu-border px-3 py-2 text-sm bg-qmu-surface text-qmu-fg focus:border-qmu-brand focus:outline-none"
                    value={selectedModule ?? ""}
                    onChange={(e) => setSelectedModule(e.target.value ? Number(e.target.value) : null)}
                  >
                    <option value="">Модульді таңдаңыз</option>
                    {modules.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="text-sm font-bold text-qmu-fg-2 mb-1">Бөлім</div>
                  <div className="max-h-64 overflow-y-auto rounded-xl border-2 border-qmu-border bg-qmu-surface-2">
                    {sections.length === 0 && (
                      <div className="px-3 py-3 text-xs text-qmu-muted">Алдымен модульді таңдаңыз</div>
                    )}
                    {sections.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedSection(s.id)}
                        className={`w-full text-left px-3 py-2.5 text-sm border-b border-qmu-border last:border-b-0 transition-colors ${
                          selectedSection === s.id
                            ? "bg-qmu-brand-soft text-qmu-brand-ink font-bold"
                            : "hover:bg-qmu-surface text-qmu-fg"
                        }`}
                      >
                        {s.name}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="md:col-span-2 flex flex-col">
                {!selectedSection ? (
                  <div className="flex-1 flex items-center justify-center text-qmu-muted text-sm border-2 border-dashed border-qmu-border rounded-2xl bg-qmu-surface-2 min-h-[260px]">
                    Алдымен модуль және бөлім таңдаңыз
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col">
                    <div className="mb-2 text-sm text-qmu-muted">
                      Таңдалған бөлім үшін теориялық материалды / түсіндірме мәтінді жазыңыз. Оқушыларға түсетін
                      «анықтамалық» осы жерден алынады.
                    </div>
                    <textarea
                      className="flex-1 min-h-[260px] rounded-2xl border-2 border-qmu-border px-3.5 py-2.5 text-sm bg-qmu-surface text-qmu-fg placeholder:text-qmu-muted focus:border-qmu-brand focus:outline-none resize-y"
                      placeholder="Мысалы: негізгі формулалар, анықтамалар, түсіндірме..."
                      value={guideText}
                      onChange={(e) => setGuideText(e.target.value)}
                    />
                    <div className="mt-4 flex justify-end">
                      <button
                        type="button"
                        onClick={saveGuide}
                        disabled={saving}
                        className="qmu-btn-primary px-5 py-2.5 text-sm disabled:opacity-60"
                      >
                        {saving ? "Сақталуда..." : "Анықтамалықты сақтау"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
      <MobileNav currentPage="admin" />
    </div>
  );
}


