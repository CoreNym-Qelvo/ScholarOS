import { redirect } from "next/navigation";
import { currentUser } from "@/server/auth";
import { localMode, localPostgres } from "@/server/config";
import { getState } from "@/server/store";
import { HubProvider } from "@/lib/store";
import { Shell } from "@/components/shell";
import { aiTaskAvailable } from "@/server/ai-manager";

export default async function Workspace({children}:{children:React.ReactNode}){
  const user=await currentUser();
  if(!user) redirect("/login");
  const initial=await getState(user);
  if(!user.guest && initial.profile.academicSetupPending) redirect("/academic-setup");
  const aiAvailable = await aiTaskAvailable(user, "general_chat");
  return <HubProvider user={user} local={localMode} localPostgres={localPostgres} initial={initial} aiAvailable={aiAvailable}>
    <Shell>{children}</Shell>
  </HubProvider>;
}
