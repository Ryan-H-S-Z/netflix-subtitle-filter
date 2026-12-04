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
  text:JSON.stringify({translations:cues.slice().reverse().map(c => ({id:c.id,text:"แปล " + c.text}))})}]}]});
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
test("a truncated full response splits, a complete track longer than 80 cues costs one request",async()=>{
  const long = {...track,rows:Array.from({length:150},(_,i)=>[i*2000,i*2000+1000,"Hello"])};
  let calls=0;
  await files.generate(long,async cues=>{calls++;return modelResult(cues)});
  assert.equal(calls,1);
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
test("extension worker validates the timeline and reuses remote files offline",async()=>{
  const vm = require("node:vm");
  const cache = new Map();
  const urls = [];
  const context = vm.createContext({
    URL,crypto,AbortSignal,TextEncoder,setInterval,clearInterval,chrome:{
      runtime:{id:"extension"},
      storage:{session:{get:async()=>({})},local:{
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
