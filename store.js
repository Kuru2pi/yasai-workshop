// 中身の保存先（Firebase の Firestore）。
// 中身はすべて yasai/パスワード/ の下にあり、パスワードを知らないと読むことも書くこともできない。
// 下の値はウェブ用の公開設定で、パスワードではない。
const Store = (() => {
  const PROJECT = "plan-canvas-b9134", API_KEY = "AIzaSyCuDvNc6fUEYqQOd0_9r9V9N9gZnuD1khU";
  const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
  const API = `https://firestore.googleapis.com/v1/${ROOT}`;
  const JPG = "data:image/jpeg;base64,";
  // PDF は大きいので、分けて保存する
  const PART = 880000, MAX_PDF = 15*1024*1024;
  const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/";
  const str = v => ({stringValue:v});
  const cache = {};
  let pass = "";

  async function get(path, query=""){
    const r = await fetch(`${API}/yasai/${encodeURIComponent(pass)}/${path}?key=${API_KEY}${query}`, {cache:"no-store"});
    if(!r.ok) throw new Error(String(r.status));
    return r.json();
  }
  async function commit(writes){
    const r = await fetch(`${API}:commit?key=${API_KEY}`, {method:"POST", body:JSON.stringify({writes})});
    if(!r.ok) throw new Error(String(r.status));
  }
  const name = path => `${ROOT}/yasai/${pass}/${path}`;
  const put = (path, fields) => ({update:{name:name(path), fields}});
  const del = path => ({delete:name(path)});
  // コレクションの中身を全部読む
  async function all(path){
    let out = [], page = "";
    do{
      const j = await get(path, "&pageSize=100" + (page && "&pageToken="+encodeURIComponent(page)));
      out.push(...(j.documents||[])); page = j.nextPageToken || "";
    }while(page);
    return out;
  }
  const last = d => d.name.split("/").pop();
  const shot = (id, task, thumb) => put(`shots/${id}`, {task:{integerValue:String(task)}, thumb:str(thumb)});

  async function firstPage(buf){
    const lib = await import(PDFJS+"build/pdf.min.mjs");
    lib.GlobalWorkerOptions.workerSrc = PDFJS+"build/pdf.worker.min.mjs";
    try{
      const doc = await lib.getDocument({data:buf, cMapUrl:PDFJS+"cmaps/", cMapPacked:true, standardFontDataUrl:PDFJS+"standard_fonts/"}).promise;
      const page = await doc.getPage(1), v = page.getViewport({scale:1});
      const view = page.getViewport({scale:1000/Math.max(v.width,v.height)});
      const c = document.createElement("canvas"); c.width = view.width; c.height = view.height;
      await page.render({canvasContext:c.getContext("2d"), viewport:view, intent:"print"}).promise;
      const pages = doc.numPages; doc.destroy();
      return {c, pages};
    }catch(e){ throw new Error("file"); }
  }
  const base64 = file => new Promise((ok,ng) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(",")+1)); r.onerror = () => ng(new Error("file"));
    r.readAsDataURL(file);
  });
  // thumb には、画像ならそのまま、PDFと文字なら中身を書いたJSONが入る
  function parse(t){
    if(t.startsWith(JPG)) return {src:t};
    try{
      const j = JSON.parse(t);
      if(j.k==="text" && typeof j.text==="string") return {text:j.text};
      if(j.k==="pdf" && typeof j.src==="string" && j.src.startsWith(JPG) && Number.isInteger(j.n) && j.n>0 && j.n<40)
        return {pdf:true, src:j.src, n:j.n, name:String(j.name), pages:+j.pages||0};
    }catch(e){}
    return null;
  }
  // 長い辺を max に縮めて、limit 文字に収まる JPG にする
  function shrink(img, max, limit){
    const W = img.naturalWidth||img.width, H = img.naturalHeight||img.height;
    for(let m=max, q=.85; m>200; m*=.85, q=Math.max(.6,q-.06)){
      const z = Math.min(1, m/Math.max(W,H));
      const c = document.createElement("canvas");
      c.width = Math.max(1,Math.round(W*z)); c.height = Math.max(1,Math.round(H*z));
      const x = c.getContext("2d");
      x.fillStyle = "#fff"; x.fillRect(0,0,c.width,c.height); x.drawImage(img,0,0,c.width,c.height);
      const u = c.toDataURL("image/jpeg", q);
      if(u.startsWith(JPG) && u.length < limit) return u;
    }
    throw new Error("file");
  }
  async function open(file){
    const u = URL.createObjectURL(file), img = new Image();
    try{ img.src = u; await img.decode(); return img; }
    catch(e){ throw new Error("file"); }
    finally{ URL.revokeObjectURL(u); }
  }

  return {
    // パスワードを使って、タスクの中身を読む。違えば "403"、準備前なら "404" の失敗になる
    async login(p){
      if(/[\/]|^\.{1,2}$|^__.*__$/.test(p)) throw new Error("403");
      pass = p;
      return JSON.parse((await get("info/main")).fields.json.stringValue);
    },
    async list(){
      return (await all("shots")).map(d=>({id:last(d), task:+d.fields.task.integerValue, at:d.createTime, body:parse(d.fields.thumb.stringValue)}))
        .filter(x=>x.body).sort((a,b)=>a.at<b.at?-1:1);
    },
    // サイトで変えた担当（who/番号）と、足したタスク（tasks/番号）。
    // info/main とは別に置くので、中身を入れ直しても消えない
    async edits(){
      const [w, t] = await Promise.all([all("who"), all("tasks")]);
      return {
        who: Object.fromEntries(w.map(d=>[last(d), d.fields.who.stringValue])),
        tasks: t.map(d=>({...JSON.parse(d.fields.json.stringValue), n:+last(d), added:true})).sort((a,b)=>a.n-b.n),
      };
    },
    async setWho(n, who){ await commit([put(`who/${n}`, {who:str(who)})]); },
    // 番号 n から順に、空いている番号で足す。同時に足されても上書きしない
    async addTask(n, task, who){
      for(let i=0;;i++,n++){
        try{
          await commit([{...put(`tasks/${n}`, {json:str(JSON.stringify(task))}), currentDocument:{exists:false}}, put(`who/${n}`, {who:str(who)})]);
          return n;
        }catch(e){ if(!/^4(00|09)$/.test(e.message) || i>=8) throw e; }
      }
    },
    // 最初からあるタスクは、印をつけて隠すだけ。印を消せば戻る
    async hideTask(n){ await commit([put(`tasks/${n}`, {json:str('{"gone":true}')})]); },
    async showTask(n){ await commit([del(`tasks/${n}`)]); },
    async removeTask(n, list){
      for(const x of list) await this.remove(x.id, x.n);
      await commit([del(`tasks/${n}`), del(`who/${n}`)]);
    },
    async full(id){
      if(cache[id]) return cache[id];
      try{
        const u = (await get(`full/${id}`)).fields.data.stringValue;
        return u.startsWith(JPG) ? cache[id] = u : null;
      }catch(e){ return null; }
    },
    async pdfUrl(id, n){
      const parts = await Promise.all(Array.from({length:n}, async (_,i) => (await get(`full/${id}_${i}`)).fields.data.stringValue));
      const bin = atob(parts.join("")), u = new Uint8Array(bin.length);
      for(let i=0;i<bin.length;i++) u[i] = bin.charCodeAt(i);
      return URL.createObjectURL(new Blob([u], {type:"application/pdf"}));
    },
    async addText(task, text){
      await commit([shot(crypto.randomUUID(), task, JSON.stringify({k:"text",text}))]);
    },
    async add(task, file){
      const id = crypto.randomUUID();
      if(file.type==="application/pdf" || /\.pdf$/i.test(file.name)){
        if(file.size > MAX_PDF) throw new Error("big");
        const {c, pages} = await firstPage(await file.arrayBuffer());
        const b = await base64(file), n = Math.ceil(b.length/PART);
        for(let i=0;i<n;i++) await commit([put(`full/${id}_${i}`, {data:str(b.slice(i*PART,(i+1)*PART))})]);
        await commit([shot(id, task, JSON.stringify({k:"pdf", name:file.name.slice(0,80), n, pages, src:shrink(c,1000,58000)}))]);
      }else{
        const img = await open(file);
        await commit([shot(id, task, shrink(img,480,60000)), put(`full/${id}`, {data:str(shrink(img,1600,900000))})]);
      }
    },
    async remove(id, n=0){
      await commit([del(`shots/${id}`), del(`full/${id}`), ...Array.from({length:n}, (_,i)=>del(`full/${id}_${i}`))]);
    },
  };
})();
