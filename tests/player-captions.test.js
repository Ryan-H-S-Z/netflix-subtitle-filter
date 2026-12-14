"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/player-captions.js");

function measure(...lines) {
  const video = {ownerDocument:{
    createRange() {
      let line;
      return {
        selectNodeContents(node) { line = node; },
        getClientRects() { return line.fragments; }
      };
    },
    querySelectorAll() { return lines; }
  }};
  return globalThis.NetflixPlayerCaptions.measure(video, {top:0,left:0,right:1280,bottom:720});
}

function line(top, bottom, rows = [[top,bottom]]) {
  return {
    textContent:"Text",
    getBoundingClientRect:()=>({left:20,right:400,top,bottom,height:bottom-top}),
    fragments:rows.map(([y,end])=>({width:200,height:end-y,top:y,bottom:end}))
  };
}

test("reserve two rows consistently for inline spans, wrapped text, and separate Netflix lines", () => {
  const expected = {top:510,bottom:590};
  assert.deepEqual(measure(line(550,590)),expected);
  assert.deepEqual(measure(line(550,590,[[550,590],[552,588],[551,586]])),expected);
  assert.deepEqual(measure(line(510,590,[[510,590],[512,548],[552,588]])),expected);
  assert.deepEqual(measure(line(510,550),line(550,590)),expected);
  assert.deepEqual(measure(line(470,590,[[470,510],[510,550],[550,590]])),{top:470,bottom:590});
});

test("discard hidden, out-of-frame and empty containers", () => {
  assert.equal(measure({...line(550,590),checkVisibility:()=>false},line(800,900),{textContent:" "},line(0,720)),null);
});
