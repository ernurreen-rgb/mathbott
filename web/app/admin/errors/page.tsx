import { redirect } from "next/navigation";

/** The error log moved to a tab of /admin/ops; old links and bookmarks land there. */
export default function AdminErrorsPage() {
  redirect("/admin/ops?tab=errors");
}
