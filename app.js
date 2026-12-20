const $ = s => document.querySelector(s);
const el = (tag, attrs={}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k,v] of Object.entries(attrs)) e.setAttribute(k,v);
  e.append(...kids);
  return e;
};
let DATA, TASKS = [], shots = {};   // shots は 番号 → [{id, src / text / pdf}]
const KEY = "yasai-workshop-pass";

async function load(){
  const list = await Store.list();
  shots = {};
  list.forEach(x=>(shots[x.task] ??= []).push({...x.body, id:x.id}));
}

function who(t){
  const s = el("span",{class:"who"}, t.who || "担当は未定");
  s.style.color = DATA.colors[t.who] || "#666";
  return s;
}

function cards(){
  for(const t of TASKS){
    const s = shots[t.n];
    const c = el("button",{class:"card"+(s?"":" none"),id:"t"+t.n,type:"button",
        "aria-label":`${t.n} ${t.title}、${t.who||"担当は未定"}、${s?"提出済み":"未提出"}`},
      el("span",{class:"pic"}, !s ? "未提出" : s[0].text ? el("span",{class:"memo"}, s[0].text) : el("img",{src:s[0].src,alt:""})),
      el("span",{class:"meta"}, String(t.n), who(t)),
      el("span",{class:"name"}, t.short),
      el("span",{class:"mini"}, ...t.mini.split("|").map(x=>el("span",{}, x))));
    c.onclick = () => { location.hash = t.n; };
    const old = $("#t"+t.n);
    old ? old.replaceWith(c) : $("#g"+t.g).append(c);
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

const drafts = {};   // 書きかけの文字

// 画像やPDFは選ぶとすぐ、文字はボタンで提出する
function form(t){
  const note = el("p",{class:"small"}, "見られるのは、パスワードを知っている人だけです。");
  const msg = el("p",{id:"msg",role:"status"});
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

let busy = false;
async function send(t, work, first){
  if(busy) return;
  const say = m => { const e=$("#msg"); if(e) e.textContent = m; };
  busy = true; say(first);
  let m;
  try{ await work(say); m = "できました。"; }
  catch(e){
    m = e.message==="403" ? "パスワードが変わったようです。ページを開き直してください。"
      : e.message==="file" ? "このファイルは読み込めませんでした。JPG、PNG、PDFで試してください。"
      : e.message==="big" ? "PDFが大きすぎます。15MBまでにしてください。"
      : "うまくいきませんでした。通信を確かめて、もう一度試してください。";
  }
  try{ await load(); cards(); lines(); }catch(e){}
  busy = false;
  if(location.hash==="#"+t.n){ detail(t); say(m); }
}

function detail(t){
  const s = shots[t.n] || [];
  const box = s.length
    ? el("div",{class:"shots"}, ...s.map((x,i)=>shot(t,x,i)))
    : el("div",{class:"empty"}, "まだ提出されていません");
  const out = [
    el("p",{class:"top"}, el("b",{},String(t.n)), who(t)),
    el("h3",{id:"ptitle"}, t.title),
    el("p",{class:"about"}, t.about),
    el("h4",{}, "やること"), el("ul",{}, ...t.todo.map(x=>el("li",{},x))),
  ];
  if(t.after) out.push(el("h4",{},"先に終わらせること"), el("p",{class:"out"}, `${t.after}　${TASKS[t.after-1].title}`));
  out.push(
    el("h4",{}, "提出する物"), el("p",{class:"out"}, t.out),
    el("h4",{}, s.length ? `提出済み（${s.length}件）` : "未提出"),
    box,
    ...form(t));
  $("#body").replaceChildren(...out);
}

function route(){
  const t = TASKS.find(t=>String(t.n)===location.hash.slice(1)), p = $("#panel");
  if(!t){ if(p.open) p.close(); return; }
  detail(t);
  if(!p.open) p.showModal();
  p.scrollTop = 0;
}
$("#panel").addEventListener("close",()=>{ if(location.hash) history.replaceState(null,"",location.pathname+location.search); });
$("#panel").addEventListener("click",e=>{ if(e.target===e.currentTarget) e.currentTarget.close(); });
$(".close").onclick = () => $("#panel").close();
addEventListener("hashchange",route);

// 矢印。カードの位置から計算して引く。
function lines(){
  let o = $("#track").getBoundingClientRect(), out = [];
  const small = matchMedia("(max-width:760px)").matches, gap = small?16:26, h = small?7:10, w = small?4.5:6;
  const b = id => { const r=$(id).getBoundingClientRect(); return {x:r.left-o.left,y:r.top-o.top,r:r.right-o.left,b:r.bottom-o.top,cx:(r.left+r.right)/2-o.left,cy:(r.top+r.bottom)/2-o.top}; };
  const L = (...p) => out.push(`<path d="M${p.map(q=>q.join(" ")).join("L")}"/>`);
  const down = (x,y0,y1) => { L([x,y0],[x,y1-h+2]); out.push(`<polygon points="${x},${y1} ${x-w},${y1-h} ${x+w},${y1-h}"/>`); };
  const right = (x0,x1,y) => { L([x0,y],[x1-h+2,y]); out.push(`<polygon points="${x1},${y} ${x1-h},${y-w} ${x1-h},${y+w}"/>`); };
  const c=n=>b("#t"+n);
  // 1段目は横に動くので、線も一緒に動くように分けて引く
  for(const [a,z] of [[5,7],[6,8]]) small ? right(c(a).r,c(z).x,c(a).cy) : down(c(a).cx,c(a).b,c(z).y);
  const y1=b("#g1").b+gap;
  [1,2,3,4,7,8].forEach(n=>L([c(n).cx,c(n).b],[c(n).cx,y1]));
  L([c(1).cx,y1],[c(8).cx,y1]);
  $("#lines1").innerHTML = out.join("");
  const bus = o.top + y1;
  o = $("#flow").getBoundingClientRect(); out = [];
  const s1=b("#s1"), s2=b("#s2");
  down(s1.cx,bus-o.top,s1.y);
  const y2=c(9).y-gap-2, y3=c(9).b+gap;
  L([s1.cx,s1.b],[s1.cx,y2]); L([c(9).cx,y2],[c(12).cx,y2]); L([c(9).cx,y3],[c(12).cx,y3]);
  [9,10,11,12].forEach(n=>{ down(c(n).cx,y2,c(n).y); L([c(n).cx,c(n).b],[c(n).cx,y3]); });
  down(s2.cx,y3,s2.y);
  const y4=c(13).y-gap-2;
  L([s2.cx,s2.b],[s2.cx,y4],[c(13).cx,y4]); down(c(13).cx,y4,c(13).y);
  right(c(13).r,c(14).x,c(13).cy); right(c(14).r,c(15).x,c(14).cy);
  $("#lines").innerHTML = out.join("");
}

async function start(pass){
  DATA = await Store.login(pass);
  TASKS = DATA.tasks;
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
