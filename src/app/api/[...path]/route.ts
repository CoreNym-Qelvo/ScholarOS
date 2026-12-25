import {binding,device,exchange,mobileRedirect,unregister} from "@/server/mobile-auth";
import {replaceValue,checkShared,settings,Conflict,delta} from "@/server/mobile-sync";
import {signIn} from "@/server/auth";
import {googleLoginAvailable} from "@/server/google-login";
import {googleNativeAvailable,googleNativeLogin} from "@/server/google-native";
import { z } from "zod";
import { activities, byDate, heatmapRange, levelFor, summarize } from "@/lib/metrics";
import { today } from "@/lib/dates";
import { schemas, type Collection, type State } from "@/lib/model";
import { authenticate, callback, currentUser, deleteIdentity, requireUser } from "@/server/auth";
import { finishGoogleLogin, registerGoogleAccount, startGoogleLogin } from "@/server/google-login";
import { flushDeletedFiles, removeFile, serveFile, upload } from "@/server/files";
import { getRules } from "@/server/rules";
import { getState, writeState } from "@/server/store";
import { createId, deleteRecord, importCompletedCourses, missing, owned, saveRecord, saveSemesterDraft, saveSemesterPlan, study, updateProfile } from "@/server/mutations";
import { errorResponse, HttpError, json, readBody, validOrigin } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Route = { params: Promise<{ path: string[] }> };

function contributions(state: State, detail: string | undefined, url: URL) {
  const now = today(state.profile.timezone);
  const list = activities(state);
  if (detail === "stats") return summarize(list, now);
  if (detail) {
    const date = z.iso.date().parse(detail);
    return list.filter(item => item.date === date);
  }
  const year = url.searchParams.get("year");
  const range = heatmapRange(now, year ? z.coerce.number().int().min(1000).max(9998).parse(year) : undefined);
  const days = byDate(list);
  return range.days.filter(date => date >= range.start && date <= range.end).map(date => {
    const entries = days.get(date) || [];
    return { date, count: entries.length, level: levelFor(entries.length), seconds: entries.reduce((n, a) => n + a.seconds, 0) };
  });
}

const redirect = (path: string) => new Response(null, {
  status: 303, headers: { location: path, "cache-control": "no-store, private" },
});

async function handle(request: Request, route: Route) {
  const { method } = request;
  const { path } = await route.params;
  const [section, arg] = path;
  const url = new URL(request.url);
  if (path.length > 2) throw missing();
  if (method !== "GET" && !validOrigin(request)) throw new HttpError(403, "Invalid request origin.");
  if (section === "auth" && arg) {
    if(method==="GET"&&arg==="mobile"){
      const target=mobileRedirect();
      if(!target||target.href!==url.searchParams.get("redirect_uri"))throw new HttpError(400,"Invalid mobile redirect.");
      return redirect(await startGoogleLogin(url.searchParams.get("lang")??undefined,binding.parse(Object.fromEntries(url.searchParams))));
    }
    if(method==="POST"&&arg==="mobile-exchange")return exchange(request,signIn);
    if (method === "GET" && arg === "guest") return redirect("/login");
    if (method === "GET" && arg === "callback") return redirect(await callback(url));
    if (method === "GET" && arg === "google") {
      try { return redirect(await startGoogleLogin(url.searchParams.get("lang") ?? undefined)); }
      catch { return redirect("/login?google=unavailable"); }
    }
    if (method === "POST" && arg === "google-native") {
      return json(await googleNativeLogin(await readBody(request)));
    }
    if (method === "GET" && arg === "google-callback") {
      try { return redirect(await finishGoogleLogin(url)); }
      catch { return redirect("/login?google=failed"); }
    }
    if (method === "POST" && arg === "google-register") {
      return json(await registerGoogleAccount(await readBody(request), await currentUser()));
    }
    if (method === "POST" && arg === "delete") {
      const user = await requireUser(request);
      await deleteIdentity(user);
      await flushDeletedFiles();
      return json({ redirect: "/login" });
    }
    if (method === "POST") {
      if (arg === "logout" && request.headers.has("x-ossd-workspace")) await requireUser(request);
      const body=await readBody(request);
      if(arg==="logout"){
        const signed=await currentUser();
        if(signed)await unregister(signed,body.deviceId===undefined?undefined:z.uuid().parse(body.deviceId));
      }
      return json(await authenticate(arg, body, url));
    }
    throw missing();
  }

  const user = await requireUser(request);
  if(section==="me"&&!arg&&method==="GET"){
    const {profile}=await getState(user);
    return json({userId:user.id,guest:user.guest,locale:profile.locale,features:{
      mobileOAuth:!!mobileRedirect()&&googleLoginAvailable(),deviceRegistration:true,sync:true,aiEnabled:profile.aiEnabled,
      googleNative:googleNativeAvailable()
    }});
  }
  if(section==="devices"&&arg)return device(request,user,arg);
  if(section==="applications"||section==="preferences")return settings(request,user,section,arg);
  if(section==="sync"&&!arg&&method==="GET")return delta(user,url);
  const key = request.headers.get("idempotency-key");
  if (section === "uploads") {
    if (method === "POST" && !arg) return json(await upload(user, request), 201);
    if (method === "GET" && arg) return serveFile(user, arg, url.searchParams.get("download") === "1");
    if (method === "DELETE" && arg) return json(await removeFile(user, z.uuid().parse(arg)));
    throw missing();
  }
  if (section === "study" && method === "POST" && arg) {
    const body = await readBody(request);
    const id = createId(user.id, `study.${arg}`, key);
    return json(await writeState(user, `study.${arg}`, data => study(data, arg, body, id)));
  }
  if (section === "profile" && method === "PATCH" && !arg) {
    const body = await readBody(request);
    return json(await writeState(user, "profile.update", data => {checkShared(data.profile,body);return updateProfile(data,body);}));
  }
  if (section === "semester-plan" && method === "POST" && !arg) {
    const body = await readBody(request);
    return json(await writeState(user, "semester-plan.save", state => {
      if(body.draftRevision!==undefined)replaceValue(state.profile,"semester-draft",null,body.draftRevision);
      return saveSemesterPlan(state,body,user.id,key);
    }));
  }
  if (section === "semester-plan" && method === "POST" && arg === "draft") {
    const { semesters,draftRevision } = await readBody(request);
    return json(await writeState(user, "semester-plan.draft", state => {
      if(draftRevision!==undefined)replaceValue(state.profile,"semester-draft",null,draftRevision);
      return saveSemesterDraft(state,semesters);
    }));
  }
  if (section === "courses" && method === "POST" && arg === "import") {
    const { text } = await readBody(request);
    return json(await writeState(user, "courses.import", state => importCompletedCourses(state, text)));
  }
  if (method === "GET") {
    if (section === "graduation" && arg === "rules") return json(await getRules(user));
    const state = await getState(user);
    if (section === "state" && !arg) return json(state);
    if (section === "profile" && !arg) return json(state.profile);
    if (section === "contributions") return json(contributions(state, arg, url));
    if (!Object.hasOwn(schemas, section)) throw missing();
    const items = state[section as Collection];
    if (!arg) return json(items);
    const id = z.uuid().parse(arg);
    return json(owned<{ id: string }>(items, id));
  }
  if (!Object.hasOwn(schemas, section)) throw missing();
  const collection = section as Collection;
  if (method === "DELETE" && arg) {
    const id = z.uuid().parse(arg);
    if (section === "resources") return json(await removeFile(user, id));
    return json(await writeState(user, `${section}.delete`, state => deleteRecord(state, collection, id)));
  }
  const create = method === "POST" && !arg;
  if (!create && !(method === "PATCH" && arg)) throw new HttpError(405, "Method not allowed.");
  const body = await readBody(request);
  const id = create ? createId(user.id, collection, key) : z.uuid().parse(arg);
  const rules = collection === "graduation" ? await getRules(user) : undefined;
  const saved = await writeState(user, `${section}.${create ? "create" : "update"}`, state =>
    saveRecord(state, collection, id, body, create, rules));
  return json(saved, create ? 201 : 200);
}

async function dispatch(request: Request, route: Route) {
  try { return await handle(request, route); }
  catch (error) { if(error instanceof Conflict)return json({error:error.message,latest:error.latest},409);return errorResponse(error); }
}

export { dispatch as GET, dispatch as POST, dispatch as PATCH, dispatch as PUT, dispatch as DELETE };
