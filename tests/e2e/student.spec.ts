import {test,expect} from "@playwright/test";
import {once} from "node:events";
import {createServer} from "node:http";
import {enterAsGuest} from "./guest";

test("AI study tools preview grades, save feedback, review cards and generate captions",async({page})=>{
  const server=createServer(async(req,res)=>{
    let body="";
    for await(const chunk of req)body+=chunk;
    const result=body.includes("course rows")?{courses:[{code:"ENG4U",name:"English",grade:95,credits:1}]}:
      body.includes("study cards")?{cards:[{front:"Velocity",back:"Speed with direction"}]}:
      body.includes("spoken segment")?{summary:"Kinematics",points:["Displacement"],subtitles:[{en:"Speed",zh:"速度"}]}:
      {rubric:"Evidence",steps:["Choose a quote"],feedback:"Check the source"};
    const content=JSON.stringify(result);
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    res.end("data: "+JSON.stringify({choices:[{delta:{content}}]})+"\n\ndata: [DONE]\n\n");
  });
  server.listen(Number(process.env.OSSD_E2E_PORT||3218)+1,"127.0.0.1");
  await once(server,"listening");
  const send=()=>page.getByRole("button",{name:"Send text to AI"}).click();
  try{
    await enterAsGuest(page);
    expect((await page.request.post("/api/student?action=report",{data:{text:"ENG4U"}})).status()).toBe(403);
    await page.request.patch("/api/profile",{data:{aiEnabled:true,aiDocuments:true}});
    await page.goto("/student?tool=report");
    await expect(page.locator(".frame[aria-busy=false]")).toBeVisible();
    await expect(page.locator('input[type="file"]')).toBeEnabled();
    await page.locator('input[type="file"]').setInputFiles({name:"sample.txt",mimeType:"text/plain",buffer:Buffer.from("ENG4U 95 1")});
    await expect(page.getByLabel("Source text")).toHaveValue("ENG4U 95 1");
    await send();
    await expect(page.getByText(/ENG4U · 95/)).toBeVisible();
    expect((await (await page.request.get("/api/state")).json()).courses).toHaveLength(0);
    await page.getByRole("button",{name:"Confirm import"}).click();
    await expect(page.getByText("Imported 1")).toBeVisible();
    await page.goto("/student?tool=cards");
    await page.getByLabel("Source text").fill("Velocity is speed with direction.");
    await send();
    await page.getByText("Add to deck").click();
    await page.locator(".study-card").click();
    await expect(page.locator(".study-card")).toContainText("Speed with direction");
    await page.getByText(/Remembered/).click();
    await expect(page.getByText(/Next review/)).toBeVisible();
    await page.goto("/student?tool=homework");
    await page.getByLabel("Instructions and rubric").fill("Provide evidence.");
    await send();
    await page.getByText("Save to notes").click();
    await expect(page.getByText("Saved",{exact:true})).toBeVisible();
    await page.keyboard.press("Control+k");
    await page.getByRole("searchbox").fill("Choose a quote");
    await expect(page.locator(".search-list")).toContainText("Assignment coach");
    await page.goto("/student?tool=lecture");
    await page.evaluate(()=>{
      const audio=new AudioContext();
      const target=audio.createMediaStreamDestination();
      const oscillator=audio.createOscillator();
      oscillator.connect(target);oscillator.start();
      Object.defineProperty(navigator.mediaDevices,"getUserMedia",{value:async()=>target.stream});
      Object.defineProperty(window,"SpeechRecognition",{value:class{
        onresult?:(e:unknown)=>void;
        start(){this.onresult?.({resultIndex:0,results:[{isFinal:true,0:{transcript:"Speed"}}]});}
        stop(){}
      }});
    });
    await page.getByText("Record lecture",{exact:true}).click();
    await page.getByRole("button",{name:"Confirm",exact:true}).click();
    await expect(page.getByLabel("Source text")).toHaveValue(/Speed/);
    await page.getByText("Stop recording").click();
    await expect(page.getByText(/Download audio/)).toBeVisible();
    await send();
    await expect(page.getByLabel("Lecture notes",{exact:true})).toHaveValue(/速度/);
  }finally{server.close();server.closeAllConnections();}
});

test("family scope and revocation, portfolio, rotation and offline timer",async({page,browser,context},info)=>{
  await enterAsGuest(page);
  await page.goto("/student?tool=family");
  await page.getByLabel("Study progress").check();
  await page.getByText("Authorize read-only access").click();
  const input=page.getByLabel("Family link");
  await expect(input).toBeVisible();
  const link=await input.inputValue();
  const direct=await page.request.post("/api/family",{data:{action:"read",token:new URL(link).hash.slice(1)}});
  expect(direct.status()).toBe(200);
  const parent=await browser.newPage();

  await parent.goto(link);
  await expect(parent.getByText("Study / 学习")).toBeVisible();
  await expect(parent.getByText("Grades / 成绩")).toHaveCount(0);
  await page.getByText("Revoke access").click();
  await expect(input).toHaveCount(0);
  await parent.reload();
  await expect(parent.getByText(/Link unavailable/)).toBeVisible();
  await parent.close();
  await page.goto("/student?tool=schedule");
  await page.locator('input[name="course"]').fill("Physics");
  await page.locator('input[name="start"]').fill("09:00");
  await page.locator('input[name="end"]').fill("10:00");
  await page.getByText("Add lesson").click();
  await expect(page.getByText(/Day 1 · 09:00/)).toBeVisible();
  await page.goto("/student?tool=portfolio");
  await page.getByLabel("Title",{exact:true}).fill("Science club");
  await page.getByText("Add experience").click();
  await expect(page.locator(".resume")).toContainText("Science club");
  await page.setViewportSize({width:360,height:800});
  for(const tool of ["achievements","scholarships","mobile"]){
    await page.goto("/student?tool="+tool);
    await expect(page.locator(".student h1")).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
  }
  await page.screenshot({path:info.outputPath("mobile.png")});
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await context.setOffline(true);
  await page.goto("/dashboard");
  await expect(page.locator("output")).toHaveText("00:00");
  await page.getByText(/Start/).click();
  await expect(page.locator("output")).not.toHaveText("00:00");
});
