const CHO="ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ",JUNG="ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ",
JONG=" ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ";
const SP={ㄲ:"ㄱㄱ",ㄸ:"ㄷㄷ",ㅃ:"ㅂㅂ",ㅆ:"ㅅㅅ",ㅉ:"ㅈㅈ",ㅐ:"ㅏㅣ",ㅒ:"ㅑㅣ",ㅔ:"ㅓㅣ",ㅖ:"ㅕㅣ",ㅘ:"ㅗㅏ",ㅙ:"ㅗㅏㅣ",ㅚ:"ㅗㅣ",ㅝ:"ㅜㅓ",ㅞ:"ㅜㅓㅣ",ㅟ:"ㅜㅣ",ㅢ:"ㅡㅣ",ㄳ:"ㄱㅅ",ㄵ:"ㄴㅈ",ㄶ:"ㄴㅎ",ㄺ:"ㄹㄱ",ㄻ:"ㄹㅁ",ㄼ:"ㄹㅂ",ㄽ:"ㄹㅅ",ㄾ:"ㄹㅌ",ㄿ:"ㄹㅍ",ㅀ:"ㄹㅎ",ㅄ:"ㅂㅅ"};
const jamo=s=>[...s].flatMap(c=>{const n=c.charCodeAt(0)-44032;
  if(n<0||n>11171)return SP[c]?[...SP[c]]:[c];
  return [CHO[n/588|0],JUNG[(n%588)/28|0],JONG[n%28]].filter(x=>x!==" ").flatMap(x=>SP[x]?[...SP[x]]:[x])});
const judge=(g,a)=>{const r=Array(g.length).fill("absent"),left={};
  a.forEach((c,i)=>{if(g[i]===c)r[i]="correct";else left[c]=(left[c]||0)+1});
  g.forEach((c,i)=>{if(r[i]!=="correct"&&left[c]>0){r[i]="present";left[c]--}});return r};
const J=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{"content-type":"application/json"}});
const today=()=>new Date(Date.now()+9*36e5).toISOString().slice(0,10);
const addDay=d=>new Date(Date.parse(d)+864e5).toISOString().slice(0,10);

// AI 제안: 이미 쓰인/거부/대기 중인 단어는 코드로 다시 걸러낸다 (프롬프트만 믿지 않음)
async function generate(env){
  const {results}=await env.DB.prepare("SELECT word FROM words ORDER BY id").all();
  const seen=new Set(results.map(r=>r.word));
  const model=env.GEMINI_MODEL||"gemini-3.5-flash-lite";
  const prompt=`한국어 단어 맞히기 게임의 제시어 후보 80개를 제안해줘. 조건: 표준국어대사전에 실린 일반 명사, 또는 한자 사자성어(예: 일석이조)만 가능. 고유명사·동사·형용사·부사·비속어·외래 약어는 제외. 글자 수는 3~5글자, 너무 어렵거나 생소한 단어는 제외. 아래는 이미 사용·거부·대기 중이라 제외할 단어: ${[...seen].slice(-300).join(", ")||"(없음)"}\n쉼표로 구분한 단어만 출력해.`;
  const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{method:"POST",
    headers:{"x-goog-api-key":env.GEMINI_API_KEY,"content-type":"application/json"},
    body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{maxOutputTokens:2000}})});
  const j=await r.json();
  if(!r.ok)throw new Error(j.error?.message||("API "+r.status));
  const t=j.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("")||"";
  const ok=[];
  for(const w of t.split(/[,\n]/).map(x=>x.trim())){
    if(!/^[가-힣]+$/.test(w)||seen.has(w)||jamo(w).length!==12)continue; // 정확히 12칸만
    seen.add(w);ok.push(w)}
  if(!ok.length)throw new Error("12칸을 통과한 후보가 없어요. 한 번 더 눌러보세요.");
  const pick=ok.slice(0,30);
  await env.DB.batch(pick.map(w=>env.DB.prepare("INSERT OR IGNORE INTO words(word) VALUES(?)").bind(w)));
  return pick.length}

export default{
  async scheduled(_,env){
    const c=await env.DB.prepare("SELECT COUNT(*) n FROM words WHERE status='pending'").first();
    if(c.n<5)await generate(env)},
  async fetch(req,env){
    const p=new URL(req.url).pathname;
    if(p==="/api/today")return J({len:12,tries:6,date:today()});
    if(p==="/api/guess"&&req.method==="POST"){
      const {guess,last}=await req.json();
      const row=await env.DB.prepare("SELECT word FROM words WHERE scheduled_date=? AND status='approved'").bind(today()).first();
      if(!row)return J({error:"오늘의 제시어가 아직 준비되지 않았어요"},503);
      const g=jamo(guess||""),a=jamo(row.word);
      if(g.length!==a.length)return J({error:"12칸을 채워주세요"},400);
      const res=judge(g,a),win=res.every(x=>x==="correct");
      return J({res,answer:win||last?row.word:undefined})}
    if(p.startsWith("/api/admin/")){
      if(req.headers.get("authorization")!=="Bearer "+env.ADMIN_TOKEN)return J({error:"unauthorized"},401);
      const b=req.method==="POST"?await req.json().catch(()=>({})):{};
      if(p==="/api/admin/words"){
        const {results}=await env.DB.prepare("SELECT id,word,status,scheduled_date FROM words WHERE status='pending' OR (status='approved' AND scheduled_date>=?) ORDER BY scheduled_date,id").bind(today()).all();
        return J(results.map(r=>({...r,len:jamo(r.word).length})))}
      if(p==="/api/admin/approve"){
        const w=await env.DB.prepare("SELECT word FROM words WHERE id=?").bind(b.id).first();
        if(!w||jamo(w.word).length!==12)return J({error:"현재 규칙으로 12칸이 아니라 승인할 수 없어요"},400);
        const m=(await env.DB.prepare("SELECT MAX(scheduled_date) m FROM words").first()).m;
        const d=b.date||(m&&addDay(m)>today()?addDay(m):today());
        await env.DB.prepare("UPDATE words SET status='approved',scheduled_date=? WHERE id=?").bind(d,b.id).run();
        return J({date:d})}
      if(p==="/api/admin/reject"){
        await env.DB.prepare("UPDATE words SET status='rejected',reject_reason=? WHERE id=?").bind(b.reason||null,b.id).run();
        return J({ok:1})}
      if(p==="/api/admin/generate"){try{return J({added:await generate(env)})}catch(e){return J({error:String(e.message||e)},500)}}}
    return J({error:"not found"},404)}};
