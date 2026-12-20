const $ = s => document.querySelector(s);
const el = (tag, attrs={}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k,v] of Object.entries(attrs)) e.setAttribute(k,v);
  e.append(...kids);
  return e;
};
let DATA, TASKS = [], GONE = [], shots = {};   // shots は 番号 → [{id, src / text / pdf}]
const KEY = "yasai-workshop-pass";

async function load(){
  const [list, ed] = await Promise.all([Store.list(), Store.edits()]);
  const hidden = new Set(ed.tasks.filter(t=>t.gone).map(t=>t.n));
  GONE = DATA.tasks.filter(t=>hidden.has(t.n));
  // 前のタスクが消えていたら、さらに前のタスクにつなぐ
  const before = t => { let a = t.after; while(hidden.has(a)) a = DATA.tasks.find(x=>x.n===a).after; return a; };
  TASKS = [...DATA.tasks.filter(t=>!hidden.has(t.n)), ...ed.tasks.filter(t=>!t.gone)]
    .map(t => ({...t, after:before(t), who:t.n in ed.who ? ed.who[t.n] : t.who}));
  shots = {};
  list.forEach(x=>(shots[x.task] ??= []).push({...x.body, id:x.id}));
}

function who(t){
  const s = el("span",{class:"who"}, t.who || "担当は未定");
  s.style.color = DATA.colors[t.who] || "#666";
  return s;
}

function cards(){
  const rows = {1:[],2:[],3:[]};
  for(const t of TASKS){
    const s = shots[t.n];
    const c = el("button",{class:"card"+(s?"":" none"),id:"t"+t.n,type:"button",
        "aria-label":`${t.n} ${t.title}、${t.who||"担当は未定"}、${s?"提出済み":"未提出"}`},
      el("span",{class:"pic"}, !s ? "未提出" : s[0].text ? el("span",{class:"memo"}, s[0].text) : el("img",{src:s[0].src,alt:""})),
      el("span",{class:"meta"}, String(t.n), who(t)),
      el("span",{class:"name"}, t.short || t.title),
      t.mini ? el("span",{class:"mini"}, ...t.mini.split("|").map(x=>el("span",{}, x))) : el("span",{class:"mini long"}, t.title));
    c.onclick = () => go(t.n);
    rows[t.g].push(c);
  }
  // 足したタスクは同じ段の右に並べる。入りきらなければ横に動かす
  // 1段目だけは、前のタスクがある物をその下に置く（スマホでは右どなり）
  const top = TASKS.filter(t=>t.g===1 && !t.after).map(t=>t.n);
  for(const c of rows[1]){
    const t = TASKS.find(t=>"t"+t.n===c.id), i = top.indexOf(t.after||t.n);
    c.style.gridArea = `${t.after?2:1}/${i+1}`; c.style.order = i*2+(t.after?1:0);
    if(t.after) c.classList.add("next");
  }
  for(const [g,base] of [[1,6],[2,4],[3,3]]){
    const n = g===1 ? top.length : rows[g].length;
    $("#g"+g).replaceChildren(...rows[g]);
    $("#k"+g).style.setProperty("--n", n);
    $("#k"+g).classList.toggle("more", n>base);
    $("#k"+g).classList.toggle("few", n<base);
  }
  const done = TASKS.filter(t=>shots[t.n]).length;
  $("#count").replaceChildren(`${TASKS.length}個のうち`, el("b",{},String(done)), "個 提出済み");
}

function shot(t,x,i){
  const img = x.src && el("img",{src:x.src,alt:`${t.short}の提出 ${i+1}`});
  const fig = el("figure",{});
  if(x.text) fig.append(el("p",{class:"text"}, x.text));
  else fig.append(img);
  if(x.pdf){
    const open = el("button",{class:"open",type:"button"}, "PDFを開く");
    open.onclick = async () => {
      const w = window.open("", "_blank");
      open.disabled = true; open.textContent = "読み込んでいます…";
      try{ const u = await Store.pdfUrl(x.id, x.n); w ? w.location = u : location.href = u; open.textContent = "PDFを開く"; }
      catch(e){ if(w) w.close(); open.textContent = "開けませんでした。もう一度押してください"; }
      open.disabled = false;
    };
    fig.append(el("div",{class:"file"}, el("span",{}, x.name + (x.pages ? `（${x.pages}ページ）` : "")), open));
  }else if(!x.text) Store.full(x.id).then(u=>{ if(u) img.src = u; });
  const del = el("button",{class:"del",type:"button"}, "これを消す");
  del.onclick = () => {
    if(!confirm("この提出を消しますか？元には戻せません。")) return;
    send(t, () => Store.remove(x.id, x.n), "消しています…");
  };
  fig.append(del);
  return fig;
}

// 担当を選ぶボタンと、名前を書く欄
function picker(now, pick){
  const names = [...Object.keys(DATA.colors), "全員"], other = now && !names.includes(now) ? now : "";
  const box = el("div",{class:"chips",role:"group","aria-label":"担当"});
  for(const x of [...names, ""]){
    const b = el("button",{type:"button",class:"chip","aria-pressed":String(x===(now||""))}, x || "未定");
    if(DATA.colors[x]) b.style.setProperty("--c", DATA.colors[x]);
    b.onclick = () => { mark(b); input.value = ""; pick(x, true); };
    box.append(b);
  }
  const mark = b => box.querySelectorAll(".chip").forEach(c=>c.setAttribute("aria-pressed", String(c===b)));
  const input = el("input",{class:"field",type:"text",maxlength:"12",placeholder:"ほかの名前を書く","aria-label":"ほかの名前を書く"});
  input.value = other;
  input.oninput = () => { const v = input.value.trim(); mark(v ? null : box.lastChild); pick(v, false); };
  return {box, input};
}

let editing = false;   // 担当を変えている途中か
function whoEdit(t){
  const set = v => {
    if(v === (t.who||"")){ editing = false; detail(t); return; }
    send(t, async () => { await Store.setWho(t.n, v); editing = false; }, "変えています…", "#wmsg", "");
  };
  const {box, input} = picker(t.who, (v,now) => { if(now) set(v); });
  const ok = el("button",{class:"open",type:"button"}, "決める");
  ok.onclick = () => { const v = input.value.trim(); v ? set(v) : input.focus(); };
  return el("div",{class:"whoedit"}, box, el("div",{class:"pair"}, input, ok), el("p",{id:"wmsg",class:"msg",role:"status"}));
}

// タスクを足す画面。閉じても書きかけは残る
const fresh = () => ({title:"", g:0, who:"", about:""});
let draft = fresh();
function addForm(){
  const title = el("input",{class:"field",id:"ntitle",type:"text",maxlength:"40",autocomplete:"off"});
  title.value = draft.title; title.oninput = () => { draft.title = title.value; };
  const when = el("div",{class:"chips",role:"group","aria-label":"いつやるか"});
  DATA.heads.forEach((h,i)=>{
    const b = el("button",{type:"button",class:"chip","aria-pressed":String(draft.g===i+1)}, h);
    b.onclick = () => { draft.g = i+1; [...when.children].forEach(c=>c.setAttribute("aria-pressed", String(c===b))); };
    when.append(b);
  });
  const {box, input} = picker(draft.who, v => { draft.who = v; });
  const about = el("textarea",{class:"field",id:"nabout",rows:"3",maxlength:"1000"});
  about.value = draft.about; about.oninput = () => { draft.about = about.value; };
  const msg = el("p",{class:"msg",role:"status"}), go = el("button",{class:"btn",type:"submit"}, "追加する");
  const f = el("form",{},
    el("label",{class:"keylabel",for:"ntitle"}, "タスクの名前"), title,
    el("p",{class:"keylabel"}, "いつやるか"), when,
    el("p",{class:"keylabel"}, "担当"), box, input,
    el("label",{class:"keylabel",for:"nabout"}, "内容（なくてもよい）"), about,
    go, msg);
  f.onsubmit = async e => {
    e.preventDefault();
    const name = draft.title.trim();
    if(!name){ msg.textContent = "タスクの名前を書いてください。"; title.focus(); return; }
    if(!draft.g){ msg.textContent = "いつやるかを選んでください。"; when.firstChild.focus(); return; }
    if(busy) return;
    busy = true; go.disabled = true; msg.textContent = "追加しています…";
    try{
      const n = await Store.addTask(Math.max(...DATA.tasks.map(t=>t.n), ...TASKS.map(t=>t.n))+1, {g:draft.g, title:name, about:draft.about.trim()}, draft.who);
      draft = fresh();
      try{ await load(); }catch(e){ location.reload(); return; }
      cards(); lines();
      $("#panel").close();
      const c = $("#t"+n);
      if(c){ c.focus({preventScroll:true}); c.scrollIntoView({block:"center",inline:"center"}); }
    }catch(e){ msg.textContent = why(e); }
    busy = false; go.disabled = false;
  };
  const out = [el("h3",{id:"ptitle"}, "タスクを追加"), f];
  if(GONE.length){
    const list = el("div",{class:"chips"}), note = el("p",{class:"msg",role:"status"});
    for(const t of GONE){
      const b = el("button",{class:"chip",type:"button"}, `${t.n}　${t.short}`);
      b.onclick = async () => {
        if(busy) return;
        busy = true; note.textContent = "戻しています…";
        try{ await Store.showTask(t.n); await load(); cards(); lines(); $("#panel").close(); }
        catch(e){ note.textContent = why(e); }
        busy = false;
      };
      list.append(b);
    }
    out.push(el("h4",{class:"back"}, "消したタスクを戻す"), list, note);
  }
  $("#body").replaceChildren(...out);
}

const drafts = {};   // 書きかけの文字

// 画像やPDFは選ぶとすぐ、文字はボタンで提出する
function form(t){
  const note = el("p",{class:"small"}, "見られるのは、パスワードを知っている人だけです。");
  const msg = el("p",{id:"msg",class:"msg",role:"status"});
  const file = el("input",{id:"file",type:"file",accept:"image/*,application/pdf,.pdf",multiple:""});
  file.onchange = () => {
    const fs = [...file.files]; file.value = "";
    if(fs.length) send(t, async say => {
      for(const [i,f] of fs.entries()){ say(`提出しています… ${i+1}/${fs.length}`); await Store.add(t.n, f); }
    }, "提出しています…");
  };
  const text = el("textarea",{id:"text",rows:"3",maxlength:"2000",placeholder:"決まったことや、伝えたいこと"});
  text.value = drafts[t.n] || "";
  text.oninput = () => { drafts[t.n] = text.value; };
  const go = el("button",{class:"btn line",type:"button"}, "文字を提出する");
  go.onclick = () => {
    const v = text.value.trim();
    if(!v){ text.focus(); return; }
    send(t, async () => { await Store.addText(t.n, v); delete drafts[t.n]; }, "提出しています…");
  };
  return [el("label",{class:"btn",for:"file"}, "画像・PDFを選んで提出する"), file, msg,
    el("label",{class:"keylabel",for:"text"}, "文字で提出する"), text, go, note];
}

const why = e => e.message==="403" ? "パスワードが変わったようです。ページを開き直してください。"
  : e.message==="file" ? "このファイルは読み込めませんでした。JPG、PNG、PDFで試してください。"
  : e.message==="big" ? "PDFが大きすぎます。15MBまでにしてください。"
  : "うまくいきませんでした。通信を確かめて、もう一度試してください。";

let busy = false;
async function send(t, work, first, at="#msg", done="できました。"){
  if(busy) return;
  const say = m => { const e=$(at); if(e) e.textContent = m; };
  busy = true; say(first);
  let m;
  try{ await work(say); m = done; }
  catch(e){ m = why(e); }
  try{ await load(); cards(); lines(); }catch(e){}
  busy = false;
  if(location.hash==="#"+t.n){
    const now = TASKS.find(x=>x.n===t.n);
    if(now){ detail(now); say(m); } else $("#panel").close();
  }
}

function detail(t){
  const s = shots[t.n] || [];
  const box = s.length
    ? el("div",{class:"shots"}, ...s.map((x,i)=>shot(t,x,i)))
    : el("div",{class:"empty"}, "まだ提出されていません");
  const change = el("button",{class:"del",type:"button","aria-expanded":String(editing)}, editing ? "やめる" : "変える");
  change.setAttribute("aria-label", editing ? "担当を変えるのをやめる" : "担当を変える");
  change.onclick = () => { editing = !editing; detail(t); };
  const out = [el("p",{class:"top"}, el("b",{},String(t.n)), who(t), change)];
  if(editing) out.push(whoEdit(t));
  out.push(el("h3",{id:"ptitle"}, t.title));
  if(t.about) out.push(el("p",{class:"about"}, t.about));
  if(t.todo) out.push(el("h4",{}, "やること"), el("ul",{}, ...t.todo.map(x=>el("li",{},x))));
  if(t.after) out.push(el("h4",{},"先に終わらせること"), el("p",{class:"out"}, `${t.after}　${TASKS.find(x=>x.n===t.after).title}`));
  if(t.out) out.push(el("h4",{}, "提出する物"), el("p",{class:"out"}, t.out));
  out.push(
    el("h4",{}, s.length ? `提出済み（${s.length}件）` : "未提出"),
    box,
    ...form(t));
  const del = el("button",{class:"open end",type:"button"}, "このタスクを消す");
  del.onclick = () => {
    if(!confirm(!t.added ? "このタスクを流れ図から消しますか？「タスクを追加」の画面から戻せます。"
      : s.length ? `このタスクと、提出された${s.length}件を消しますか？元には戻せません。` : "このタスクを消しますか？元には戻せません。")) return;
    send(t, () => t.added ? Store.removeTask(t.n, s) : Store.hideTask(t.n), "消しています…", "#dmsg", "");
  };
  out.push(del, el("p",{id:"dmsg",class:"msg",role:"status"}));
  $("#body").replaceChildren(...out);
}

const go = h => { location.hash==="#"+h ? route() : location.hash = h; };
function route(){
  const t = TASKS.find(t=>String(t.n)===location.hash.slice(1)), p = $("#panel");
  const add = location.hash==="#new";
  if(!t && !add){ if(p.open) p.close(); return; }
  editing = false;
  add ? addForm() : detail(t);
  if(!p.open) p.showModal();
  p.scrollTop = 0;
}
$("#panel").addEventListener("close",()=>{ if(location.hash) history.replaceState(null,"",location.pathname+location.search); });
$("#panel").addEventListener("click",e=>{ if(e.target===e.currentTarget) e.currentTarget.close(); });
$("#add").onclick = () => go("new");
$(".close").onclick = () => $("#panel").close();
addEventListener("hashchange",route);

// 矢印。カードの位置から計算して引く。
// 各段は横に動くので、段の中の線はカードと一緒に動くように分けて引く
function lines(){
  const small = matchMedia("(max-width:760px)").matches, gap = small?16:26, h = small?7:10, w = small?4.5:6;
  const pen = box => {
    const o = $(box).getBoundingClientRect(), out = [];
    const L = (...p) => out.push(`<path d="M${p.map(q=>q.join(" ")).join("L")}"/>`);
    return {o, L,
      b: id => { const r=$(id).getBoundingClientRect(); return {x:r.left-o.left,y:r.top-o.top,r:r.right-o.left,b:r.bottom-o.top,cx:(r.left+r.right)/2-o.left,cy:(r.top+r.bottom)/2-o.top}; },
      down: (x,y0,y1) => { L([x,y0],[x,y1-h+2]); out.push(`<polygon points="${x},${y1} ${x-w},${y1-h} ${x+w},${y1-h}"/>`); },
      right: (x0,x1,y) => { L([x0,y],[x1-h+2,y]); out.push(`<polygon points="${x1},${y} ${x1-h},${y-w} ${x1-h},${y+w}"/>`); },
      show: id => { $(id).innerHTML = out.join(""); }};
  };
  const of = g => TASKS.filter(t=>t.g===g), chained = t => TASKS.some(x=>x.g===t.g && x.after===t.n);
  const f = pen("#flow"), s1 = f.b("#s1"), s2 = f.b("#s2");

  let p = pen("#k1"), c = t => p.b("#t"+(t.n||t));
  for(const t of of(1)) if(t.after) small ? p.right(c(t.after).r,c(t).x,c(t).cy) : p.down(c(t.after).cx,c(t.after).b,c(t).y);
  const y1 = p.b("#g1").b+gap, ends = of(1).filter(t=>!chained(t)).map(c);
  const span = (a,y) => p.L([Math.min(...a),y],[Math.max(...a),y]);
  ends.forEach(r=>p.L([r.cx,r.b],[r.cx,y1])); if(ends.length) span([p.b("#s1").cx, ...ends.map(r=>r.cx)],y1);
  p.show("#lines1");
  if(ends.length) f.down(s1.cx,p.o.top+y1-f.o.top,s1.y);

  p = pen("#k2");
  const mid = of(2).map(c), y2 = p.b("#g2").y-gap-2, y3 = p.b("#g2").b+gap;
  mid.forEach(r=>{ p.down(r.cx,y2,r.y); p.L([r.cx,r.b],[r.cx,y3]); });
  if(mid.length) for(const y of [y2,y3]) span([p.b("#s1").cx, ...mid.map(r=>r.cx)],y);
  p.show("#lines2");
  if(!mid.length) f.down(s1.cx,s1.b,s2.y);
  else{ f.L([s1.cx,s1.b],[s1.cx,p.o.top+y2-f.o.top]); f.down(s2.cx,p.o.top+y3-f.o.top,s2.y); }

  p = pen("#k3");
  const y4 = p.b("#g3").y-gap-2, first = of(3).filter(t=>!t.after).map(c);
  first.forEach(r=>p.down(r.cx,y4,r.y));
  if(first.length) span([p.b("#s2").cx, ...first.map(r=>r.cx)],y4);
  for(const t of of(3)) if(t.after) p.right(c(t.after).r,c(t).x,c(t).cy);
  p.show("#lines3");
  if(first.length) f.L([s2.cx,s2.b],[s2.cx,p.o.top+y4-f.o.top]);
  f.show("#lines");
}

async function start(pass){
  DATA = await Store.login(pass);
  await load();
  document.title = DATA.title.join("　");
  $("#title").replaceChildren(DATA.title[0], el("span",{},DATA.title[1]));
  ["h1","h2","h3"].forEach((id,i)=>{ $("#"+id).textContent = DATA.heads[i]; });
  $("#s1").textContent = DATA.stones[0];
  $("#s2").replaceChildren(DATA.stones[1]+" ", el("span",{},DATA.stones[2]));
  $("#login").hidden = true; $("#app").hidden = false;
  cards(); lines(); route();
  new ResizeObserver(lines).observe($("#flow"));
  document.fonts.ready.then(lines);
}

// パスワードは最初の1回だけ聞き、この端末に残す
async function tryStart(pass){
  try{ await start(pass); localStorage.setItem(KEY, pass); }
  catch(e){
    if(e.message==="403") localStorage.removeItem(KEY);
    $("#login").hidden = false;
    $("#loginmsg").textContent = e.message==="403" ? "パスワードが違います。"
      : e.message==="404" ? "まだ中身が入っていません。"
      : "通信できませんでした。もう一度試してください。";
  }
}
$("#login").onsubmit = async e => {
  e.preventDefault();
  const k = $("#key").value.trim();
  if(!k) return;
  $("#enter").disabled = true; $("#loginmsg").textContent = "";
  await tryStart(k);
  $("#enter").disabled = false;
};
const saved = localStorage.getItem(KEY);
if(saved) tryStart(saved); else { $("#login").hidden = false; $("#key").focus(); }
