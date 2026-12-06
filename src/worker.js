const CHO="ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ",JUNG="ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ",
JONG=" ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ";
const SP={ㅘ:"ㅗㅏ",ㅙ:"ㅗㅐ",ㅚ:"ㅗㅣ",ㅝ:"ㅜㅓ",ㅞ:"ㅜㅔ",ㅟ:"ㅜㅣ",ㅢ:"ㅡㅣ",ㄳ:"ㄱㅅ",ㄵ:"ㄴㅈ",ㄶ:"ㄴㅎ",ㄺ:"ㄹㄱ",ㄻ:"ㄹㅁ",ㄼ:"ㄹㅂ",ㄽ:"ㄹㅅ",ㄾ:"ㄹㅌ",ㄿ:"ㄹㅍ",ㅀ:"ㄹㅎ",ㅄ:"ㅂㅅ"};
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
  const r=await fetch("https://api.anthropic.com/v1/messages",{method:"POST",
    headers:{"x-api-key":env.ANTHROPIC_API_KEY,"anthropic-version":"2023-06-01","content-type":"application/json"},
    body:JSON.stringify({model:"claude-sonnet-5-5",max_tokens:800,messages:[{role:"user",
      content:`한국어 단어 맞히기 게임의 제시어 후보 40개를 제안해줘. 조건: 표준국어대사전에 실린 일반 명사, 2~5음절, 고유명사·비속어·외래 약어 제외, 너무 어렵거나 생소한 단어 제외. 아래는 이미 사용·거부·대기 중이라 제외할 단어: ${[...seen].slice(-300).join(", ")||"(없음)"}\n쉼표로 구분한 단어만 출력해.`}]})});
  const t=(await r.json()).content?.[0]?.text||"";let n=0;
  for(const w of t.split(/[,\n]/).map(x=>x.trim())){
    if(!/^[가-힣]+$/.test(w)||seen.has(w)||jamo(w).length!==12)continue; // 정확히 12칸만
    await env.DB.prepare("INSERT OR IGNORE INTO words(word) VALUES(?)").bind(w).run();seen.add(w);n++}
  return n}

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
        return J(results)}
      if(p==="/api/admin/approve"){
        const m=(await env.DB.prepare("SELECT MAX(scheduled_date) m FROM words").first()).m;
        const d=b.date||(m&&addDay(m)>today()?addDay(m):today());
        await env.DB.prepare("UPDATE words SET status='approved',scheduled_date=? WHERE id=?").bind(d,b.id).run();
        return J({date:d})}
      if(p==="/api/admin/reject"){
        await env.DB.prepare("UPDATE words SET status='rejected',reject_reason=? WHERE id=?").bind(b.reason||null,b.id).run();
        return J({ok:1})}
      if(p==="/api/admin/generate")return J({added:await generate(env)})}
    return J({error:"not found"},404)}};
