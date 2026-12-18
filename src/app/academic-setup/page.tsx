import { redirect } from "next/navigation";
import { HubProvider } from "@/lib/store";
import { currentUser } from "@/server/auth";
import { localMode, localPostgres } from "@/server/config";
import { getState } from "@/server/store";
import AcademicSetup from "./setup";

export const metadata = { title: "Academic Setup" };

export default async function SetupPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.guest) redirect("/dashboard");
  const initial = await getState(user);
  if (!initial.profile.academicSetupPending) redirect("/dashboard");
  return <HubProvider initial={initial} user={user} local={localMode} localPostgres={localPostgres} aiAvailable={false}>
    <AcademicSetup/>
  </HubProvider>;
}
