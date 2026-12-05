import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import JobPostWizard from "@/components/jobpost/JobPostWizard";
import { isUuid } from "@/lib/payments/constants";
import { createClient, getAuthorizedUser } from "@/lib/supabase/server";

export default async function EditProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = await createClient();
  const { data: { user } } = await getAuthorizedUser(db);
  if (!user) redirect("/login?next=" + encodeURIComponent(`/post-job/${id}`));
  const { data: client } = await db.from("clients").select("id").eq("user_id", user.id).maybeSingle();
  if (!client) notFound();
  const { data: project } = await db.from("projects").select("*")
    .eq("id", id).eq("client_id", client.id).in("status", ["draft", "open", "paused"]).maybeSingle();
  if (!project) notFound();
  return (
    <>
      <Link href={`/jobs/${id}`} className="sr-only focus:not-sr-only">Back to project</Link>
      <JobPostWizard project={project} />
    </>
  );
}
