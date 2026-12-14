"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const files = require("../src/track-file.js");
const {handler} = require("../server/service.cjs");
const parser = require("../src/subtitle-parser.js");
const track = {watchId:"123",source:"en",target:"th",rows:[[100,3000,"Hello"],[3100,4000,"Goodbye"]]};
const modelResult = cues => ({status:"completed",output:[{type:"message",content:[{type:"output_text",
  text:JSON.stringify({translations:cues.slice().reverse().map(c => ({id:c.id,source:c.text,text:"แปล " + (c.translation ?? c.text)}))})}]}]});
test("filenames isolate episode, language, timeline and text revisions",async () => {
  const key = await files.filename(track);
  assert.equal(await files.filename({...track,title:"alternate display name"}),key);
  for (const change of [{target:"fr"},{source:"fr"},{watchId:"124"},{rows:[[101,3000,"Hello"]]},{rows:[[100,3000,"Bye"]]}])
    assert.notEqual(await files.filename({...track,...change}),key);
});
test("whole track preserves cue order and repairs only missing IDs",async () => {
  const batches = [];
  const result = await files.generate(track,async cues => {
    batches.push(cues.map(c=>c.id));
    return modelResult(batches.length === 1 ? cues.slice(1) : cues);
  });
  assert.deepEqual(batches,[[1,2],[1]]);
  assert.deepEqual(parser.parseSubtitles(result,"x.vtt").cues.map(c=>[c.start,c.end,c.text]),
    [[0.1,3,"แปล Hello"],[3.1,4,"แปล Goodbye"]]);
});
test("a truncated response splits and long tracks use bounded batches",async()=>{
  const long = {...track,rows:Array.from({length:150},(_,i)=>[i*2000,i*2000+1000,"Hello"])};
  let calls=0;
  await files.generate(long,async cues=>{calls++;return modelResult(cues)});
  assert.equal(calls,2);
  await files.generate(track,async cues=>cues.length===2 ? {status:"incomplete",incomplete_details:{reason:"max_output_tokens"}} : modelResult(cues));
});
test("HTTP miss, unauthorized generation, concurrent deduplication and persisted hit",async t=>{
  const cache=await fs.mkdtemp(path.join(os.tmpdir(),"subtitle-test-"));
  let calls=0;
  const server=http.createServer(await handler({cache,token:"test"},async cues=>{
    calls++; await new Promise(r=>setTimeout(r,50)); return modelResult(cues);
  }));
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  t.after(async()=>{await new Promise(r=>server.close(r));await fs.rm(cache,{recursive:true,force:true})});
  const url="http://127.0.0.1:"+server.address().port+"/netflix-subtitles/v1/"+await files.filename(track);
  assert.equal((await fetch(url)).status,404);
  const post={method:"POST",body:JSON.stringify(track),headers:{authorization:"Bearer test"}};
  assert.equal((await fetch(url,{...post,headers:{}})).status,403);
  const [one,two]=await Promise.all([fetch(url,post),fetch(url,post)]);
  const translated=await one.text();
  assert.match(translated,/WEBVTT/); assert.equal(await two.text(),translated);
  assert.equal(await (await fetch(url)).text(),translated);
  assert.equal(calls,1);
});
test("previous daily cap does not reject batches and a third title streams when a slot opens", async t => {
  const cache = await fs.mkdtemp(path.join(os.tmpdir(), "subtitle-test-"));
  await fs.writeFile(path.join(cache, "usage.json"), JSON.stringify({date:new Date().toISOString().slice(0,10),calls:30}));
  let calls = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const server = http.createServer(await handler({cache, token:"test", dailyCalls:30}, async cues => {
    calls++;
    await gate;
    return modelResult(cues);
  }));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { release(); server.closeAllConnections(); await new Promise(r => server.close(r)); await fs.rm(cache,{recursive:true,force:true}); });
  const responses = [];
  for (const id of ["1","2","3"]) {
    const body = {...track, watchId:id};
    const name = await files.filename(body);
    responses.push(await fetch("http://127.0.0.1:" + server.address().port + "/netflix-subtitles/v1/" + name, {
      method:"POST", headers:{Authorization:"Bearer test", Accept:"application/x-ndjson"}, body:JSON.stringify(body)
    }));
  }
  assert.deepEqual(responses.map(response => response.status), [200,200,200]);
  assert.ok(calls <= 2);
  release();
  for (const response of responses) assert.match(await response.text(), /"vtt":"WEBVTT/);
  assert.equal(calls, 3);
});
test("extension worker validates the timeline and reuses remote files offline",async()=>{
  const vm = require("node:vm");
  const cache = new Map();
  const urls = [];
  const context = vm.createContext({
    URL,crypto,AbortSignal,TextEncoder,setInterval,clearInterval,chrome:{
      runtime:{id:"extension"},
      storage:{sync:{get:async()=>({})},session:{get:async()=>({})},local:{
        get:async key=>({[key]:cache.get(key)}),set:async values=>Object.entries(values).forEach(([k,v])=>cache.set(k,v))
      }}
    },
    fetch:async url=>{urls.push(url);return new Response(files.vtt(track,["A","B"]))}
  });
  for(const name of ["config","subtitle-parser","translation-api","track-file","track-service"])
    vm.runInContext(await fs.readFile(require.resolve("../src/"+name+".js"),"utf8"),context);
  const url="https://www.netflix.com/watch/123";
  const sender={id:"extension",frameId:0,url,tab:{id:1,url}};
  const msg={type:"NCH_TRACK_LOOKUP",track};
  for(let i=0;i<2;i++)assert.deepEqual(structuredClone(await context.NetflixTrackService(msg,sender)),{ok:true,translations:["A","B"]});
  assert.equal(urls.length,1);
  assert.equal((await context.NetflixTrackService({...msg,track:{...track,watchId:"999"}},sender)).error,"permission");
});

test("long tracks run two batches concurrently and preserve timestamps and cue order", async () => {
  const rows = Array.from({length: 250}, (_, i) => [i * 2000, i * 2000 + 1000, "text ".repeat(100)]);
  let active = 0, peak = 0;
  const result = await files.generate({...track, rows}, async cues => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, cues[0].id === 1 ? 15 : 1));
    active--;
    return modelResult(cues.map(cue => ({...cue, translation: String(cue.id)})));
  }, 2);
  assert.equal(peak, 2);
  const parsed = parser.parseSubtitles(result, "track.vtt").cues;
  assert.deepEqual(parsed.map(c => [c.start * 1000, c.end * 1000, c.text]),
    rows.map(([start, end], i) => [start, end, "แปล " + (i + 1)]));
});

test("batch diagnostics distinguish validation failure without recording dialogue", async () => {
  const events = [];
  await assert.rejects(files.generate(track, async () => modelResult([{id: 99, text: "sensitive dialogue"}]), 2,
    (event, fields) => events.push({event, ...fields})), /unexpected_cue_id/);
  assert.deepEqual(events.map(e => e.event), ["batch_start","batch_failed"]);
  assert.equal(events[1].batchId, events[0].batchId);
  assert.equal(events[1].reason, "unexpected_cue_id");
  assert.equal(events[1].stage, "validation");
  assert.doesNotMatch(JSON.stringify(events), /Hello|Goodbye|sensitive dialogue/);
});

test("a new service resumes a failed translation from disk and repairs in small batches", async t => {
  const cache = await fs.mkdtemp(path.join(os.tmpdir(), "subtitle-resume-"));
  t.after(() => fs.rm(cache, { recursive: true, force: true }));
  const rows = Array.from({ length: 100 }, (_, i) => [i * 1000, i * 1000 + 999, "cue " + i]);
  const input = { ...track, rows };
  const name = await files.filename(input);
  async function submit(model) {
    const server = http.createServer(await handler({ cache, token: "test" }, model));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const url = "http://127.0.0.1:" + server.address().port + "/netflix-subtitles/v1/" + name;
      return await (await fetch(url, { method: "POST", body: JSON.stringify(input),
        headers: { authorization: "Bearer test" } })).text();
    } finally { await new Promise(resolve => server.close(resolve)); }
  }
  const sizes = [];
  await assert.rejects(submit(async cues => {
    sizes.push(cues.length);
    if (sizes.length === 1) return modelResult(cues.slice(0, 20));
    if (sizes.length === 2) return modelResult(cues.slice(0, 16));
    if (sizes.length === 3) return modelResult(cues);
    throw Error("api");
  }));
  assert.deepEqual(sizes, [100, 32, 16, 32]);
  const called = [];
  const vtt = await submit(async cues => {
    called.push(...cues.map(cue => cue.id));
    return modelResult(cues);
  });
  assert.deepEqual(called, Array.from({ length: 48 }, (_, i) => i + 53));
  assert.equal(vtt, files.vtt(input, rows.map(row => "แปล " + row[2])));
  await assert.rejects(fs.access(path.join(cache, name + ".partial.json")), { code: "ENOENT" });
});

test("saves valid siblings and requests only blank translations again", async () => {
  const calls = [], snapshots = [];
  await files.generate(track, async cues => {
    calls.push(cues.map(c => c.id));
    const response = modelResult(cues);
    const part = response.output[0].content[0];
    if (calls.length === 1) {
      const data = JSON.parse(part.text);
      data.translations[0].text = " ";
      part.text = JSON.stringify(data);
    }
    return response;
  }, 1, () => {}, {save: rows => snapshots.push([...rows])});
  assert.deepEqual(calls, [[1, 2], [2]]);
  assert.equal(snapshots[0][1], null);
  assert.ok(snapshots[0][0]);
});

test("keeps a shared timestamp and repairs shifted source text even when every ID is present", async () => {
  const input = {...track, rows: [[100, 200, "A"], [100, 200, "B"], [300, 400, "C"]]};
  const calls = [];
  const result = await files.generate(input, async cues => {
    calls.push(cues.map(c => c.id));
    return modelResult(calls.length === 1 ? cues.map(c => ({...c, text: c.id === 2 ? "C" : c.text})) : cues);
  });
  assert.deepEqual(calls, [[1, 2, 3], [2]]);
  assert.equal(result, files.vtt(input, ["แปล A", "แปล B", "แปล C"]));
  assert.match(await files.filename(input), /\.v2\.vtt$/);
});

test("streams the playback window before the rest and shares the final chronological file", async t => {
  const cache = await fs.mkdtemp(path.join(os.tmpdir(), "subtitle-window-"));
  const input = {...track, playheadMs: 900000, rows: [0, 620000, 900000, 1199000, 1400000].map((ms, i) => [ms, ms + 1000, String(i)])};
  const calls = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const server = http.createServer(await handler({cache, token: "test"}, async cues => {
    calls.push(cues.map(c => c.id));
    if (cues[0].id === 2) await gate;
    return modelResult(cues);
  }));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { release(); server.closeAllConnections(); await new Promise(r => server.close(r)); await fs.rm(cache, {recursive:true,force:true}); });
  const name = await files.filename(input);
  assert.equal(name, await files.filename({...input, playheadMs: 0}));
  const url = "http://127.0.0.1:" + server.address().port + "/netflix-subtitles/v1/" + name;
  const post = {method:"POST", headers:{Accept:"application/x-ndjson", Authorization:"Bearer test"}, body:JSON.stringify(input)};
  const first = await fetch(url, post);
  const reader = first.body.getReader();
  let received = "";
  try {
    while (!received.includes("\n")) received += Buffer.from((await reader.read()).value).toString();
    assert.deepEqual(JSON.parse(received.trim()).entries.map(e=>e[0]), [3, 4]);
    assert.equal((await fetch(url)).status, 404);
    const second = await fetch(url, post);
    release();
    const events = (await second.text()).trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(events[0].entries.map(e=>e[0]), [3, 4]);
    const vtt = files.vtt(input, input.rows.map(row => "แปล " + row[2]));
    assert.equal(events.at(-1).vtt, vtt);
    assert.equal(await (await fetch(url)).text(), vtt);
    assert.deepEqual(calls, [[3,4],[2],[1,5]]);
  } finally { release(); await reader.cancel(); }
});

test("worker decodes split UTF-8 progress frames before caching the complete VTT",async()=>{
  const vm = require("node:vm");
  const cache = new Map();
  let stream, release;
  const first = new Promise(resolve => { release = resolve; });
  const context = vm.createContext({
    URL, crypto, AbortSignal, TextEncoder, TextDecoder, setInterval, clearInterval,
    chrome:{runtime:{id:"ext"},storage:{
      sync:{get:async()=>({})},session:{get:async()=>({subtitleServiceToken:"test"})},
      local:{get:async()=>({}),set:async values=>Object.entries(values).forEach(([k,v])=>cache.set(k,v))}
    }},
    fetch:async (url, options)=>{
      assert.equal(options.headers.Accept, "application/x-ndjson");
      return new Response(new ReadableStream({start(controller){stream=controller;}}),
        {headers:{"Content-Type":"application/x-ndjson"}});
    }
  });
  for (const name of ["config","subtitle-parser","translation-api","track-file","track-service"])
    vm.runInContext(await fs.readFile(require.resolve("../src/"+name+".js"),"utf8"),context);
  const url="https://www.netflix.com/watch/123";
  const sender={id:"ext",frameId:0,url,tab:{id:1,url}};
  const result=context.NetflixTrackService({type:"NCH_TRACK_GENERATE",track,payer:"service"},sender,release);
  while (!stream) await new Promise(resolve=>setImmediate(resolve));
  const data=Buffer.from(JSON.stringify({entries:[[1,"你好"]]})+"\n");
  const offset=data.indexOf(Buffer.from("你"))+1;
  stream.enqueue(data.subarray(0,offset));
  stream.enqueue(data.subarray(offset));
  assert.deepEqual(structuredClone(await first),[[1,"你好"]]);
  assert.equal(cache.size,0);
  stream.enqueue(Buffer.from(JSON.stringify({vtt:files.vtt(track,["你好","再见"])})+"\n"));
  stream.close();
  assert.deepEqual(structuredClone(await result),{ok:true,translations:["你好","再见"]});
  assert.equal(cache.size,1);
});

test("admin film quotas isolate tokens, persist and count a watch ID once per user", async t => {
  const cache = await fs.mkdtemp(path.join(os.tmpdir(),"subtitle-limits-"));
  const config = {cache,token:"shared",adminToken:"admin"};
  const server = http.createServer(await handler(config,async cues => modelResult(cues)));
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(r=>server.close(r)); await fs.rm(cache,{recursive:true,force:true}); });
  const base = "http://127.0.0.1:"+server.address().port+"/netflix-subtitles/";
  const admin = (token,data) => fetch(base+"admin/settings",{method:data?"POST":"GET",headers:{authorization:"Bearer "+token},body:data && JSON.stringify(data)});
  assert.equal((await admin("shared")).status,403);
  await admin("admin",{action:"settings",defaultLimit:1,concurrency:3});
  const {token} = await (await admin("admin",{action:"create",name:"viewer",limit:2})).json();
  async function generate(token,watchId,target) {
    const body = {...track,watchId,target};
    return fetch(base+"v1/"+await files.filename(body),{method:"POST",headers:{authorization:"Bearer "+token},body:JSON.stringify(body)});
  }
  for (const target of ["ja","th"]) assert.match(await (await generate("shared","101",target)).text(),/WEBVTT/);
  assert.equal((await generate("shared","102","th")).status,429);
  assert.match(await (await generate(token,"102","th")).text(),/WEBVTT/);
  assert.match(await (await generate("shared","102","th")).text(),/WEBVTT/);
  const settings = await (await admin("admin")).json();
  assert.deepEqual(settings.users.map(u=>u.used),[1,1]);
  assert.equal(JSON.stringify(settings).includes(token),false);
  const restored = await require("../server/admin.cjs").openAdmin(config,()=>{});
  assert.equal(restored.concurrency(),3);
  await assert.rejects(restored.reserve("default","103"),/daily_limit/);
});

test("OpenCC preserves multiline timing and caches without a model key or film quota", async t => {
  const cache = await fs.mkdtemp(path.join(os.tmpdir(), "subtitle-opencc-"));
  const server = http.createServer(await handler({cache, token:"viewer", adminToken:"admin"}));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(cache, {recursive:true, force:true});
  });
  const body = {...track, source:"zh-hant", target:"zh-hans",
    rows:[[125,2300,"歡迎來到臺灣！\n這裡有一隻貓。"],[2500,3789,"電影開始了。"]]};
  const base = "http://127.0.0.1:" + server.address().port + "/netflix-subtitles/";
  const url = base + "v1/" + await files.filename(body);
  const response = await fetch(url, {method:"POST",headers:{authorization:"Bearer viewer"},body:JSON.stringify(body)});
  const expected = files.vtt(body, ["欢迎来到台湾！\n这里有一只猫。","电影开始了。"]);
  assert.equal(await response.text(), expected);
  assert.equal(await (await fetch(url)).text(), expected);
  const settings = await fetch(base+"admin/settings", {headers:{authorization:"Bearer admin"}});
  assert.equal((await settings.json()).users[0].used, 0);
  await assert.rejects(fs.access(path.join(cache,"usage.json")), {code:"ENOENT"});
});

test("a personal API key cannot divert a Traditional Chinese conversion to OpenAI", async () => {
  const vm = require("node:vm");
  const context = vm.createContext({
    URL, crypto, AbortSignal, TextEncoder, setInterval, clearInterval,
    chrome:{runtime:{id:"extension"},storage:{
      sync:{get:async()=>({})},session:{get:async()=>({openaiTranslationKey:"personal",subtitleServiceToken:"viewer"})},
      local:{get:async()=>({})}
    }},
    fetch:async()=>new Response(null,{status:404})
  });
  for (const name of ["config","subtitle-parser","translation-api","track-file","track-service"]) {
    vm.runInContext(await fs.readFile(require.resolve("../src/"+name+".js"),"utf8"),context);
  }
  const url = "https://www.netflix.com/watch/123";
  const sender = {id:"extension",frameId:0,url,tab:{id:1,url}};
  const result = await context.NetflixTrackService({type:"NCH_TRACK_LOOKUP",
    track:{...track,source:"zh-TW",target:"zh-hans"}},sender);
  assert.equal(result.payer,"service");
});

test("catalog filtering persists, checks tokens and isolates regions and users", async t => {
  const cache = await fs.mkdtemp(path.join(os.tmpdir(),"subtitle-tags-"));
  const config = {cache, token:"default-user", adminToken:"admin"};
  const server = http.createServer(await handler(config));
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(cache,{recursive:true,force:true});
  });
  const base = "http://127.0.0.1:"+server.address().port+"/netflix-subtitles/";
  const post = (data, token="default-user", endpoint="v1/catalog") => fetch(base+endpoint,{
    method:"POST", headers:{authorization:"Bearer "+token},body:JSON.stringify(data)
  });
  const scope = "TH-abc-123";
  const query = {action:"query", scope, groups:[["en"],["zh-hant","zh-hans"]],
    cards:["12345","54321"].map(id=>({id,title:""}))};
  assert.equal((await post(query,"wrong")).status,403);
  for (const code of ["en","zh-hant","zh-hans"]) {
    const res = await post({action:"store",scope,code,builtAt:Date.now(),ids:code==="en"?["12345"]:["12345","54321"],titles:[]});
    assert.equal(res.status,200);
  }
  server.removeAllListeners("request");
  server.on("request",await handler(config));
  const result = await (await post(query)).json();
  assert.deepEqual(result.results.map(r=>r.state),["match","no-match"]);
  assert.deepEqual(result.results[0].matchedLanguages,["en","zh-hant","zh-hans"]);
  assert.equal((await (await post({...query,scope:"US-abc-123"})).json()).missing,true);
  const {token} = await (await post({action:"create",name:"other",limit:null},"admin","admin/settings")).json();
  assert.equal((await (await post(query,token)).json()).missing,true);
});

test("worker switches block disabled submissions and cancel personal key requests mid-batch", async () => {
  const vm = require("node:vm");
  let change, requestSignal, began;
  const start = new Promise(resolve => { began = resolve; });
  const settings = {aiTranslationEnabled:false, chineseConversionEnabled:false};
  const context = vm.createContext({
    URL,crypto,AbortController,AbortSignal,TextEncoder,TextDecoder,setTimeout,clearTimeout,setInterval,clearInterval,
    chrome:{runtime:{id:"extension"},permissions:{contains:async()=>true},storage:{
      sync:{get:async()=>settings},onChanged:{addListener(fn){change = fn;}},
      session:{get:async()=>({openaiTranslationKey:"test",subtitleServiceToken:"test"})},
      local:{get:async()=>({})}
    }},
    fetch:async (url,{signal})=>{
      requestSignal = signal;
      began();
      return new Promise((resolve,reject) => signal.addEventListener("abort",()=>reject(signal.reason)));
    }
  });
  for (const name of ["config","subtitle-parser","translation-api","track-file","track-service"]) {
    vm.runInContext(await fs.readFile(require.resolve("../src/"+name+".js"),"utf8"),context);
  }
  const url = "https://www.netflix.com/watch/123";
  const sender = {id:"extension",frameId:0,url,tab:{id:1,url}};
  const request = {type:"NCH_TRACK_GENERATE",track,payer:"personal"};
  assert.equal((await context.NetflixTrackService(request,sender)).error,"cancelled");
  settings.aiTranslationEnabled = true;
  assert.equal((await context.NetflixTrackService({...request,track:{...track,source:"zh-hant",target:"zh-hans"}},sender)).error,"cancelled");
  assert.equal(requestSignal,undefined);
  const task = context.NetflixTrackService(request,sender);
  await start;
  change({chineseConversionEnabled:{newValue:false}},"sync");
  assert.equal(requestSignal.aborted,false);
  change({aiTranslationEnabled:{newValue:false}},"sync");
  assert.equal(requestSignal.aborted,true);
  assert.equal((await task).error,"cancelled");
});
