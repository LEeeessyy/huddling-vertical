"use client";

import { useEffect, useRef } from "react";
import "./landing.css";

const story = [
  ["도서관은 반납된 책을 48시간 동안 별도 서가에 둔다.", "다음 독자가 예약한 책을 찾으러 올 때까지 기다리는 시간이다."],
  ["예전에는 반납된 책이 곧장 원래 자리로 돌아갔다.", "예약한 사람보다 먼저 온 방문객이 그 책을 빌려 가기도 했다."],
  ["이제는 정해진 시간이 지나야 누구나 책을 빌릴 수 있다.", "그런데 몇 시간 뒤부터 빌릴 수 있다고 했더라?"]
];
const steps = [
  ["긴 자료를 읽는 분께", "읽을 글 가져오기", "파일을 고르거나 링크를 붙여 넣으세요.", "글잇에서 원문을 문단별로 읽을 수 있어요."],
  ["앞 내용이 가물가물한 분께", "필요한 앞 문단 찾기", "‘앞선 맥락 확인’을 누르면 읽던 곳이 표시돼요.", "앞 문단을 넘겨 보며 놓친 내용을 찾아보세요."],
  ["다시 읽을 곳을 잃어버리는 분께", "읽던 자리로 돌아오기", "확인이 끝나면 ‘읽던 곳으로 복귀’를 누르세요.", "멈췄던 문단에서 바로 이어 읽을 수 있어요."]
];

function Story() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = ref.current!;
    const paper = root.querySelector("article")!;
    const lines = Array.from(paper.querySelectorAll("span"));
    let frame = 0, last = -1;
    function paint() {
      frame = 0;
      const box = root.getBoundingClientRect();
      if (box.height <= innerHeight) return;
      const p = Math.min(1, Math.max(0, -box.top / (box.height-innerHeight)));
      root.style.setProperty("--progress", String(p));
      root.classList.toggle("conclusion", p > .85);
      const current = Math.min(lines.length-1, Math.floor(p/.85*lines.length));
      if (last === current) return;
      last = current;
      lines.forEach((line, i) => {
        const d = current-i;
        line.style.opacity = String(d < 0 ? .22 : Math.max(.03,1-d*.22));
        line.style.filter = d > 0 ? "blur("+Math.min(6,d*.8)+"px)" : "";
        line.classList.toggle("present", d === 0);
      });
      const active = lines[current];
      paper.style.transform = "translateY(-"+(active.offsetTop+active.offsetHeight/2)+"px)";
    }
    function schedule(){ if (!frame) frame = requestAnimationFrame(paint); }
    const observer = new ResizeObserver(()=>{last=-1; schedule();});
    observer.observe(root);
    observer.observe(paper);
    window.addEventListener("scroll",schedule);
    paint();
    return ()=>{observer.disconnect(); cancelAnimationFrame(frame); window.removeEventListener("scroll",schedule);};
  },[]);
  return <section ref={ref} className="gl-story">
    <div id="intro-end" />
    <div className="gl-stick">
      <header><h1>글잇</h1><a className="gl-skip" href="#intro-end">건너뛰기 ↓</a><a className="gl-more" href="#features">기능 소개 ↓</a></header>
      <article>{story.map(group=><p key={group[0]}>{group.map(line=><span key={line}>{line} </span>)}</p>)}</article>
      <div className="gl-down">스크롤하며 읽어 보세요　↓</div>
      <Hero/>
    </div>
  </section>;
}

function Phone({step}:{step:number}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const phone = ref.current!;
    const observer = new IntersectionObserver(([item])=>phone.classList.toggle("playing",item.isIntersecting));
    observer.observe(phone);
    return ()=>observer.disconnect();
  },[]);
  return <div ref={ref} className={"gl-crop demo"+step} aria-hidden="true">
    <div className="gl-phone">
      <div className="gl-screen">
        <div className="gl-status">9:41 <i/> ▴ ▰</div>
        <strong>글잇</strong>
        <div className="gl-import">
          <strong>읽을 글 가져오기</strong>
          <div className="gl-tabs"><span>URL로 가져오기</span><b>파일 가져오기</b></div>
          <p>PDF　　DOCX　　TXT</p>
          <div className="gl-input">도서관의 시간.pdf</div>
          <div className="gl-submit">읽기 시작하기</div>
        </div>
        <div className="gl-read">
          <div className="gl-tabs"><span>문서</span><b>읽기</b><span>도구</span></div>
          <div className="gl-window"><div className="gl-scroll">
            <strong>도서관의 시간</strong>
            {story.map((group,i)=><div className="gl-par" key={i}>
              <p>{group.join(" ")}</p>
              <small>{i===0 && step>0 ? "읽던 곳으로 복귀" : "앞선 맥락 확인"}</small>
            </div>)}
          </div></div>
        </div>
      </div>
    </div>
  </div>;
}

function Hero(){
  return (
    <section className="gl-hero">
      <div>
        <p>긴 글을 읽다 자꾸 앞쪽으로 돌아가는 분께</p>
        <h2>놓친 문단을 찾고,<br/>읽던 곳으로 돌아오세요.</h2>
        <p>글잇은 읽던 자리를 기억해 주는<br/>긴 글 읽기 도구예요.</p>
        <Start/>
      </div>
      <svg viewBox="0 0 420 320" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 245 Q102 211 172 249 Q302 310 358 218 Q396 147 329 155 C274 161 333 236 401 115" strokeDasharray="4 10"/>
        <path d="M389 122l14-11 1 17M105 210q-14 54-55 53l-3-11m104-42q4 57 40 70l6-14" strokeWidth="5"/>
        <path fill="white" d="M72 61l145 20-22 157-158-22z"/>
        <path fill="currentColor" d="M72 61l-5 23-10-9zM173 76l28 3-7 50-12-15-16 11z"/>
        <path d="M87 99l55 8M83 114l45 6M75 182l96 13M72 196l72 9M57 150q-56 5-30 47m181-27q30 13 47-49l9 6"/>
        <path d="M134 145l-1 8m23-6-1 8" strokeWidth="7"/>
        <path d="M273 61l84-25 14 44-86 26z" fill="white"/>
        <path d="M292 72l49-15m-46 26 31-10M242 52l-10-18m23 14-1-26m-29 46-17-6"/>
      </svg>
    </section>
  );
}

function Start(){return <a className="gl-start" href="/?start=1">시작하기 <span aria-hidden="true">→</span></a>}

export default function Landing(){
  const landing = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = landing.current!;
    if (!("IntersectionObserver" in window)) return;

    // Replay only after a section has fully left the viewport.
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) entry.target.classList.remove("gl-visible");
        else if (entry.intersectionRatio >= .18) entry.target.classList.add("gl-visible");
      }
    }, { threshold: [0, .18] });

    root.querySelectorAll(".gl-row, footer").forEach(section => observer.observe(section));
    root.classList.add("gl-ready");
    return () => {
      observer.disconnect();
      root.classList.remove("gl-ready");
    };
  }, []);

  return <main ref={landing} className="gl" lang="ko">
    <Story/>
    <div id="features">{steps.map(([label,title,a,b],i)=><section className="gl-row" key={title}>
      <div><p>{label}</p><h2>{title}</h2><p>{a}<br/>{b}</p></div>
      <Phone step={i}/>
    </section>)}</div>
    <footer><h2>이제 내 글로 읽어 보세요.</h2><Start/></footer>
  </main>
}
