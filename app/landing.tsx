"use client";

import { useEffect, useRef } from "react";
import "./landing.css";

const story = [
  ["우리는 더 많은 것을 알고 싶어서 글을 읽습니다.", "새로운 관점을 얻고, 몰랐던 것을 배우고, 어제보다 조금 더 성장하기 위해서요."],
  ["그런데 어느 순간, 눈은 글자를 따라가고 있지만 생각은 다른 곳에 머물러 있습니다.", "분명 읽고 있었는데, 무엇을 읽고 있었는지 기억나지 않습니다."],
  ["처음에는, 무엇을 알고 싶어서 이 글을 읽기 시작했더라?"]
];

const articleUrl = "https://www.joongang.co.kr/article/25389953";
const articleTitle = "AI 리더블, 읽힘의 기술";
const previewParagraphs = [
  ["AI가 읽기 쉽게 정보를 정리하면 무엇이 달라질까? ", "어떤 정보가 빠지느냐에 따라 우리의 선택도 달라진다."],
  ["사람의 말에는 ", "미처 표현하지 못한 의도가 숨어 있다."],
  ["그래서 AI에게도 ", "판단을 잠시 미루고 맥락을 살피는 태도가 필요하다."]
];

const steps = [
  ["새로운 주제를 공부하는 분께", "읽고 싶은 글을 가져오세요.", "파일을 고르거나 링크를 붙여 넣으세요.", "글잇에서 원문을 문단별로 읽을 수 있어요."],
  ["앞 내용이 가물가물한 분께", "앞 문단을 확인하고 돌아오세요.", "시계 아이콘을 눌러 앞 문단을 확인하고,", "‘읽던 곳으로 복귀’를 눌러 이어 읽으세요."],
  ["읽은 내용을 내 것으로 만들고 싶은 분께", "중요한 문장에 내 생각을 더하세요.", "기억할 문장에 형광펜을 긋고,", "‘도구’ 탭의 자유 메모에 내 생각을 남기세요."]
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

function Palette(){
  return <div className="gl-palette"><i>✓</i><i/><i/><i/></div>;
}

function ContextDemo(){
  return <div className="gl-context-demo">
    <div className="gl-track">
      <div className="gl-before">
        <div className="gl-controls"><span>이전 문단</span><span>다음 문단</span><b>읽던 곳으로 복귀</b> ···</div>
        <p>{previewParagraphs[1].join("")}</p>
      </div>
      <div className="gl-origin">
        <div className="gl-address">읽던 위치 ▾</div>
        <p>{previewParagraphs[2].join("")}</p>
        <div className="gl-history">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2"/>
          </svg>
        </div>
      </div>
      <div className="gl-returned">복귀 완료</div>
    </div>
  </div>;
}

function ToolsDemo(){
  return <>
    <div className="gl-selection">
      <p>{previewParagraphs[2][0]}<mark>{previewParagraphs[2][1]}</mark></p>
      <div className="gl-popover"><Palette/>지우기</div>
    </div>
    <div className="gl-notes">
      <b>형광펜</b><Palette/>
      <div className="gl-hint">본문에서 문장을 선택해 색을 입히세요.</div>
      <b>자유 메모</b>
      <div className="gl-note"><span>답을 내리기 전에 맥락부터 묻자.</span></div>
      <div className="gl-saved">저장됨</div>
    </div>
  </>;
}

function Phone({step}:{step:number}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const phone = ref.current!;
    const observer = new IntersectionObserver(([item])=>phone.classList.toggle("playing",item.isIntersecting && item.intersectionRatio >= .15), { threshold: [0, .15] });
    observer.observe(phone);
    return ()=>observer.disconnect();
  },[]);
  return <div ref={ref} className={"gl-crop demo"+step} aria-hidden="true">
    <div className="gl-phone">
      <div className="gl-screen">
        <div className="gl-status">9:41 <i/> ▴ ▰</div>
        <div className="gl-brand">글잇 <span>읽기 종료</span></div>
        {step === 0 && <div className="gl-import">
          <strong>읽을 글 가져오기</strong>
          <div className="gl-tabs"><b>URL로 가져오기</b><span>파일 가져오기</span></div>
          <b>URL 원문 가져오기</b><div className="gl-label">공개 아티클 URL</div>
          <div className="gl-input"><span>{articleUrl}</span></div>
          <div className="gl-rights"><i>✓</i> 읽고 사용할 권한이 있는 공개 글입니다.</div>
          <div className="gl-submit">URL 가져오기</div>
        </div>}
        <div className="gl-read">
          <div className="gl-tabs"><span>문서</span><b>읽기</b><span>도구</span></div>
          <div className="gl-source">중앙일보 · 이향은 · 요약 예시</div>
          <strong>{articleTitle}</strong>
          {step===0 ? <p>{previewParagraphs[0].join("")}</p> :
            step===1 ? <ContextDemo/> : <ToolsDemo/>}
        </div>
      </div>
    </div>
  </div>;
}

function Hero(){
  return (
    <section className="gl-hero">
      <div>
        <p>읽은 내용을 내 지식으로 만들고 싶은 분께</p>
        <h2>읽은 만큼,<br/>내 것이 될 수 있도록.</h2>
        <p>놓친 맥락을 되찾고, 이해의 흐름을 이어가는<br/>읽기 도구, 글잇.</p>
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

function Start(){return <a className="gl-start" href="https://huddling-vertical.vercel.app/">시작하기 <span aria-hidden="true">→</span></a>}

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
