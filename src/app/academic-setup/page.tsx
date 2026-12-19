import { cache } from "react";
import { redirect } from "next/navigation";
import { setupTitle } from "@/lib/navigation";
import { HubProvider } from "@/lib/store";
import { currentUser } from "@/server/auth";
import { localMode, localPostgres } from "@/server/config";
import { getState } from "@/server/store";
import AcademicSetup from "./setup";

const loadSetup = cache(async () => {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.guest) redirect("/dashboard");
  const initial = await getState(user);
  if (!initial.profile.academicSetupPending) redirect("/dashboard");
  return { user, initial };
});

export async function generateMetadata() {
  const { initial: { profile } } = await loadSetup();
  return { title: setupTitle(profile.semesterSetupStarted, profile.locale) };
}

export default async function SetupPage() {
  const { user, initial } = await loadSetup();
  return <HubProvider initial={initial} user={user} local={localMode} localPostgres={localPostgres} aiAvailable={false}>
    <AcademicSetup/>
  </HubProvider>;
}
