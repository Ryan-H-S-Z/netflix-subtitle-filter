"use strict";
const el = id => document.getElementById(id);
let credential = "";
async function request(input) {
  const response = await fetch("/netflix-subtitles/admin/settings", {
    method:input ? "POST" : "GET", headers:{Authorization:"Bearer "+credential, "Content-Type":"application/json"},
    body:input ? JSON.stringify(input) : undefined
  });
  if (!response.ok) throw Error(response.status === 403 ? "管理员令牌无效。" : "操作失败，请核对输入并重试。");
  return response.json();
}
function render(data) {
  el("daily").value = data.defaultLimit;
  el("parallel").value = data.concurrency;
  el("users").replaceChildren();
  for (const user of data.users) {
    const form = document.createElement("form");
    form.className = "user";
    const name = document.createElement("span");
    name.textContent = user.name + " · 今日已用 " + user.used + " 部";
    const input = document.createElement("input");
    Object.assign(input,{type:"number", min:"0", value:user.limit ?? "", placeholder:"跟随默认"});
    input.setAttribute("aria-label",user.name+" 每日影片数");
    const button = document.createElement("button");
    button.textContent = "保存配额";
    form.append(name,input,button);
    el("users").append(form);
    bind(form, () => ({action:"user",id:user.id,limit:input.value === "" ? null : input.valueAsNumber}));
  }
}
function bind(form, payload) {
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      const data = await request(payload());
      render(data);
      el("settings").hidden = false;
      el("login").hidden = true;
      el("secret").value = "";
      el("status").textContent = form.id === "login" ? "" : "已保存";
      if (data.token) {
        el("issued").hidden = false;
        el("token").value = data.token;
        form.reset();
      }
    } catch (error) { el("status").textContent = error.message; }
    finally { button.disabled = false; }
  });
}
bind(el("login"), () => { credential = el("secret").value.trim(); });
bind(el("global"), () => ({action:"settings",defaultLimit:el("daily").valueAsNumber,concurrency:el("parallel").valueAsNumber}));
bind(el("create"), () => ({action:"create",name:el("username").value,limit:el("limit").value === "" ? null : el("limit").valueAsNumber}));
