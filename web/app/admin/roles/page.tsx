"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useMemo, useState } from "react";

import DesktopNav from "@/components/DesktopNav";
import MobileNav from "@/components/MobileNav";
import { getAdminRoles, setAdminRoleBySuper } from "@/lib/api";
import { useAdminPageAccess } from "@/lib/use-admin-page-access";
import { showToast } from "@/lib/toast";
import type { AdminRole, AdminRoleUserItem } from "@/types";

const PAGE_LIMIT = 20;

const ROLE_LABELS: Record<AdminRole, string> = {
  content_editor: "Контент редакторы",
  reviewer: "Рецензент (Reviewer)",
  super_admin: "Супер әкімші",
};

const formatDateTime = (value: string | null | undefined): string => {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("kk-KZ");
};

const isSameEmail = (a: string | null | undefined, b: string | null | undefined): boolean =>
  (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase();

export default function AdminRolesPage() {
  const { data: session, status } = useSession();
  const email = session?.user?.email || null;
  const { loading: accessLoading, allowed } = useAdminPageAccess("super", status, email);

  const [items, setItems] = useState<AdminRoleUserItem[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rowPendingId, setRowPendingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<AdminRole | "">("");
  const [appliedRoleFilter, setAppliedRoleFilter] = useState<AdminRole | "">("");

  const [targetEmail, setTargetEmail] = useState("");
  const [targetRole, setTargetRole] = useState<AdminRole>("content_editor");
  const [inlineRoles, setInlineRoles] = useState<Record<number, AdminRole>>({});

  const page = useMemo(() => Math.floor(offset / PAGE_LIMIT) + 1, [offset]);
  const totalPages = useMemo(() => Math.max(1, Math.ceil(total / PAGE_LIMIT)), [total]);

  const fetchRoles = useCallback(async () => {
    if (!email) return;
    setLoading(true);
    setError(null);

    const { data, error: err } = await getAdminRoles(email, {
      search: appliedSearch || undefined,
      role: appliedRoleFilter || undefined,
      limit: PAGE_LIMIT,
      offset,
    });

    if (err) {
      setError(err);
      setItems([]);
      setTotal(0);
      setInlineRoles({});
    } else if (data) {
      const nextItems = data.items || [];
      const roleMap: Record<number, AdminRole> = {};
      for (const item of nextItems) {
        roleMap[item.id] = item.role;
      }
      setItems(nextItems);
      setTotal(data.total || 0);
      setInlineRoles(roleMap);
    }

    setLoading(false);
  }, [email, appliedSearch, appliedRoleFilter, offset]);

  useEffect(() => {
    if (!email || !allowed) return;
    void fetchRoles();
  }, [email, allowed, fetchRoles]);

  const applySearch = () => {
    setAppliedSearch(searchInput.trim());
    setAppliedRoleFilter(roleFilter);
    setOffset(0);
  };

  const resetSearch = () => {
    setSearchInput("");
    setAppliedSearch("");
    setRoleFilter("");
    setAppliedRoleFilter("");
    setOffset(0);
  };

  const handleRoleSave = async () => {
    if (!email) return;
    if (!targetEmail.trim()) {
      showToast.error("Email енгізіңіз");
      return;
    }

    setSaving(true);
    const { data, error: err } = await setAdminRoleBySuper(email, {
      target_email: targetEmail.trim(),
      role: targetRole,
    });
    setSaving(false);

    if (err || !data) {
      showToast.error(err || "Рөлді жаңарту сәтсіз аяқталды");
      return;
    }

    showToast.success(data.changed ? "Рөл жаңартылды" : "Өзгеріс жоқ");
    setTargetEmail("");
    setOffset(0);
    await fetchRoles();
  };

  const handleInlineRoleSave = async (item: AdminRoleUserItem) => {
    if (!email) return;
    const nextRole = inlineRoles[item.id] || item.role;
    if (nextRole === item.role) return;

    setRowPendingId(item.id);
    const { data, error: err } = await setAdminRoleBySuper(email, {
      target_email: item.email,
      role: nextRole,
    });
    setRowPendingId(null);

    if (err || !data) {
      showToast.error(err || "Рөлді жаңарту сәтсіз аяқталды");
      return;
    }

    showToast.success(data.changed ? "Рөл жаңартылды" : "Өзгеріс жоқ");
    await fetchRoles();
  };

  const handleRemoveAdmin = async (userEmail: string) => {
    if (!email) return;
    if (isSameEmail(email, userEmail)) {
      showToast.error("Өз әкімші құқығыңызды өшіре алмайсыз");
      return;
    }
    if (!window.confirm(`${userEmail} үшін әкімші құқығын өшіру керек пе?`)) {
      return;
    }

    setSaving(true);
    const { data, error: err } = await setAdminRoleBySuper(email, {
      target_email: userEmail,
      remove_admin: true,
    });
    setSaving(false);

    if (err || !data) {
      showToast.error(err || "Әкімшіні өшіру сәтсіз аяқталды");
      return;
    }

    showToast.success(data.changed ? "Әкімші құқығы өшірілді" : "Өзгеріс жоқ");
    setOffset(0);
    await fetchRoles();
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
        <div className="text-xl font-bold text-qmu-fg">{!session ? "Әкімші рөлдеріне қол жеткізу үшін жүйеге кіріңіз" : "Қолжетім жоқ"}</div>
      </div>
    );
  }

  return (
    <div className="qmu-page min-h-screen pb-20 md:pb-0">
      <DesktopNav />

      <main className="md:ml-64 flex justify-center px-4 sm:px-6 lg:px-8 py-8">
        <div className="w-full max-w-7xl">
          <div className="qmu-card p-6 mb-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
              <div>
                <h1 className="qmu-display text-2xl sm:text-3xl font-extrabold text-qmu-fg">
                  Рөлдерді басқару
                </h1>
                <p className="text-sm text-qmu-muted mt-1">Әкімші рөлдерін тағайындау және өзгерту</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => void fetchRoles()}
                  className="qmu-btn-secondary py-2 px-4 text-sm"
                >
                  Жаңарту
                </button>
                <Link href="/admin/bank/audit" className="qmu-btn-primary py-2 px-4 text-sm">
                  Аудит тарихы
                </Link>
                <Link href="/admin" className="qmu-btn-secondary py-2 px-4 text-sm">
                  Артқа
                </Link>
              </div>
            </div>

            {error && <div className="rounded-xl bg-qmu-danger-soft border border-qmu-danger-line text-qmu-danger px-4 py-3 text-sm mb-4">{error}</div>}

            <div className="bg-qmu-surface-2 rounded-2xl p-4 border border-qmu-border mb-4 space-y-3">
              <div className="text-sm font-bold text-qmu-fg">Рөл тағайындау</div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <input
                  type="email"
                  value={targetEmail}
                  onChange={(e) => setTargetEmail(e.target.value)}
                  placeholder="Пайдаланушы email-і"
                  className="w-full rounded-xl border-2 border-qmu-border bg-qmu-surface text-qmu-fg placeholder:text-qmu-muted px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none"
                />
                <select
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value as AdminRole)}
                  className="w-full rounded-xl border-2 border-qmu-border bg-qmu-surface text-qmu-fg px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none"
                >
                  <option value="content_editor">{ROLE_LABELS.content_editor}</option>
                  <option value="reviewer">{ROLE_LABELS.reviewer}</option>
                  <option value="super_admin">{ROLE_LABELS.super_admin}</option>
                </select>
                <button
                  onClick={() => void handleRoleSave()}
                  disabled={saving}
                  className="rounded-xl bg-qmu-success-solid hover:bg-qmu-success-hover disabled:opacity-60 text-white font-bold py-2 px-4 text-sm shadow-qmu-success"
                >
                  {saving ? "Сақталуда..." : "Сақтау"}
                </button>
              </div>
            </div>

            <div className="bg-qmu-surface-2 rounded-2xl p-4 border border-qmu-border mb-4 space-y-3">
              <div className="text-sm font-bold text-qmu-fg">Сүзгі</div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Email бойынша іздеу"
                  className="w-full rounded-xl border-2 border-qmu-border bg-qmu-surface text-qmu-fg placeholder:text-qmu-muted px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none"
                />
                <select
                  data-testid="roles-filter-role"
                  value={roleFilter}
                  onChange={(e) => setRoleFilter((e.target.value || "") as AdminRole | "")}
                  className="w-full rounded-xl border-2 border-qmu-border bg-qmu-surface text-qmu-fg px-3 py-2 text-sm focus:border-qmu-brand focus:outline-none"
                >
                  <option value="">Барлық рөлдер</option>
                  <option value="content_editor">{ROLE_LABELS.content_editor}</option>
                  <option value="reviewer">{ROLE_LABELS.reviewer}</option>
                  <option value="super_admin">{ROLE_LABELS.super_admin}</option>
                </select>
                <button
                  onClick={applySearch}
                  className="qmu-btn-primary py-2 px-4 text-sm"
                >
                  Іздеу
                </button>
                <button
                  onClick={resetSearch}
                  className="qmu-btn-secondary py-2 px-4 text-sm"
                >
                  Тазалау
                </button>
              </div>
            </div>

            <div className="mb-4 text-sm font-semibold text-qmu-muted">Барлығы: {total}</div>

            {loading ? (
              <div className="text-center py-8 text-qmu-muted">Жүктелуде...</div>
            ) : items.length === 0 ? (
              <div className="text-center py-8 text-qmu-muted">Әкімші пайдаланушылары табылмады</div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-qmu-border">
                <table className="w-full text-sm">
                  <thead className="bg-qmu-surface-2 text-qmu-muted text-xs uppercase tracking-wide">
                    <tr>
                      <th className="text-left px-4 py-3 font-bold">Email</th>
                      <th className="text-left px-4 py-3 font-bold">Рөл</th>
                      <th className="text-left px-4 py-3 font-bold">Құрылған уақыты</th>
                      <th className="text-left px-4 py-3 font-bold">Соңғы белсенділік</th>
                      <th className="text-left px-4 py-3 font-bold">Әрекеттер</th>
                    </tr>
                  </thead>
                  <tbody className="bg-qmu-surface divide-y divide-qmu-border text-qmu-fg">
                    {items.map((item) => (
                      <tr key={item.id}>
                        <td className="px-4 py-3 font-medium">{item.email}</td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              data-testid={`inline-role-select-${item.id}`}
                              value={inlineRoles[item.id] || item.role}
                              onChange={(e) =>
                                setInlineRoles((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value as AdminRole,
                                }))
                              }
                              className="border-2 border-qmu-border bg-qmu-surface text-qmu-fg rounded-lg px-2 py-1 text-xs focus:border-qmu-brand focus:outline-none"
                              disabled={saving || rowPendingId === item.id}
                            >
                              <option value="content_editor">{ROLE_LABELS.content_editor}</option>
                              <option value="reviewer">{ROLE_LABELS.reviewer}</option>
                              <option value="super_admin">{ROLE_LABELS.super_admin}</option>
                            </select>
                            <button
                              data-testid={`inline-role-save-${item.id}`}
                              onClick={() => void handleInlineRoleSave(item)}
                              disabled={
                                saving ||
                                rowPendingId === item.id ||
                                (inlineRoles[item.id] || item.role) === item.role
                              }
                              className="bg-qmu-success-solid hover:bg-qmu-success-hover disabled:opacity-50 text-white text-xs font-bold py-1.5 px-3 rounded-lg"
                            >
                              {rowPendingId === item.id ? "Сақталуда..." : "Сақтау"}
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-qmu-fg-2">{formatDateTime(item.created_at)}</td>
                        <td className="px-4 py-3 text-qmu-fg-2">{formatDateTime(item.last_active)}</td>
                        <td className="px-4 py-3">
                          <button
                            onClick={() => void handleRemoveAdmin(item.email)}
                            disabled={saving || rowPendingId === item.id || isSameEmail(email, item.email)}
                            className="bg-qmu-danger-solid hover:bg-qmu-danger-hover disabled:opacity-50 text-white text-xs font-bold py-1.5 px-3 rounded-lg"
                          >
                            Әкімшіліктен шығару
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-4 flex items-center justify-between">
              <div className="text-sm text-qmu-muted">
                Бет {page} / {totalPages}
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_LIMIT))}
                  disabled={offset === 0}
                  className="qmu-btn-secondary disabled:opacity-50 px-3 py-1.5 text-sm"
                >
                  Артқа
                </button>
                <button
                  onClick={() => setOffset((prev) => prev + PAGE_LIMIT)}
                  disabled={offset + PAGE_LIMIT >= total}
                  className="qmu-btn-secondary disabled:opacity-50 px-3 py-1.5 text-sm"
                >
                  Алға
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>

      <MobileNav currentPage="admin" />
    </div>
  );
}

