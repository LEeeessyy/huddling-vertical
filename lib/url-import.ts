import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import ipaddr from "ipaddr.js";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { MAX_PARAGRAPHS, MAX_PARAGRAPH_BYTES, MAX_TXT_BYTES } from "./txt-import";
import { readabilityContent } from "./url-readability";

const MAX_HTML = 2_000_000;
const NAVER_BLOG = 'blog.naver.com';
const NAVER_MOBILE_BLOG = 'm.blog.naver.com';
type Node = DefaultTreeAdapterMap["node"];
const failure = (message: string) => new Error(message);
const noArticle = () => failure('정적 아티클의 본문을 정확히 찾을 수 없습니다. 읽고 사용할 권한이 있는 본문을 직접 붙여넣어 주세요.');

/** The response and decompressed document share the same strict size cap. */
export function decodeHtml(bytes: Buffer, contentType: string, encoding = "identity") {
  if (bytes.length > MAX_HTML) throw failure("페이지 크기가 제한을 초과했습니다.");
  let raw: Buffer;
  try {
    const options = { maxOutputLength: MAX_HTML };
    switch (encoding.trim().toLowerCase()) {
      case "": case "identity": raw = bytes; break;
      case "gzip": raw = gunzipSync(bytes, options); break;
      case "br": raw = brotliDecompressSync(bytes, options); break;
      case "deflate": raw = inflateSync(bytes, options); break;
      default: throw failure("지원하지 않는 응답 압축 형식입니다.");
    }
  } catch (error) {
    if (error instanceof Error && /[가-힣]/.test(error.message)) throw error;
    throw failure("압축된 페이지를 안전하게 해제하지 못했습니다. 페이지 크기 또는 형식을 확인해주세요.");
  }
  const sniff = raw.subarray(0, 8192).toString("latin1");
  const declared = /charset\s*=\s*["']?([a-z0-9._-]+)/i.exec(contentType)?.[1]
    ?? /<meta\b[^>]*charset\s*=\s*["']?([a-z0-9._-]+)/i.exec(sniff)?.[1];
  const bom = raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf;
  const label = (bom ? "utf-8" : declared ?? "utf-8").toLowerCase();
  const charset = /^(?:euc-kr|ks_c_5601-1987|windows-949|cp949|ks_c_5601-1989)$/i.test(label) ? "euc-kr" : label;
  if (!["utf-8", "utf8", "euc-kr", "us-ascii", "ascii", "windows-1252", "iso-8859-1"].includes(charset)) {
    throw failure("지원하지 않는 문자 인코딩입니다.");
  }
  try { return new TextDecoder(charset, { fatal: true }).decode(raw); }
  catch { throw failure("페이지의 문자 인코딩을 읽을 수 없습니다."); }
}
export function validateUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw failure("올바른 공개 URL을 입력해주세요."); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port || value.length > 2048) throw failure("공개 HTTP(S) 주소만 사용할 수 있습니다.");
  url.hash = '';
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host.includes('.') && !host.includes(':') || /(?:^|\.)(localhost|local|internal|home|lan|test|invalid|onion)$/.test(host)) throw failure("사설 주소는 가져올 수 없습니다.");
  if (ipaddr.isValid(host) && !isPublic(host)) throw failure("사설 주소는 가져올 수 없습니다.");
  return url;
}
export function isPublic(address: string): boolean {
  try {
    const ip = ipaddr.parse(address);
    if (ip.range() !== 'unicast') return false;
    if (ip.kind() === 'ipv6') {
      // Restrict to globally routable IPv6 space; exclude special-purpose assignments.
      const v6 = ip as ipaddr.IPv6;
      return v6.match(ipaddr.IPv6.parse('2000::'), 3) && !v6.match(ipaddr.IPv6.parse('2001::'), 23) && !v6.match(ipaddr.IPv6.parse('2001:db8::'), 32) && !v6.match(ipaddr.IPv6.parse('3fff::'), 20);
    }
    const v4 = ip as ipaddr.IPv4;
    return !['192.0.0.0/24','192.88.99.0/24','198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','192.0.2.0/24'].some(x => v4.match(ipaddr.IPv4.parseCIDR(x)));
  } catch { return false; }
}
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => { const timer = setTimeout(() => reject(failure('URL 요청 시간이 초과됐습니다.')), Math.max(ms, 1)); promise.then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); }); });
}
async function getPage(url: URL, deadline: number) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = await within(lookup(host, { all: true, verbatim: true }), deadline - Date.now())
    .catch(error => { if (error instanceof Error && /[가-힣]/.test(error.message)) throw error;
      throw failure("사이트 주소를 찾을 수 없습니다. URL을 확인해주세요."); });
  if (!addresses.length || addresses.some(a => !isPublic(a.address))) throw failure('사설 주소는 가져올 수 없습니다.');
  const pinned = addresses.find(a => a.family === 4) ?? addresses[0];
  return new Promise<{ redirect?: string; html?: string }>((resolve, reject) => {
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method: 'GET', agent: false, family: pinned.family,
      lookup: (_host, _opts, callback) => callback(null, pinned.address, pinned.family),
      headers: { 'Accept': 'text/html,application/xhtml+xml', 'Accept-Encoding': 'gzip, deflate, br, identity', 'User-Agent': 'HuddlingClubReader/1.0' },
    }, res => {
      const status = res.statusCode ?? 0;
      if ([301,302,303,307,308].includes(status) && res.headers.location) { res.destroy(); resolve({redirect: res.headers.location}); return; }
      if (status !== 200) {
        res.destroy();
        const message = [401, 402, 403, 451].includes(status) ? "사이트가 접근을 제한하고 있습니다. 로그인 또는 유료벽을 우회하지 않습니다."
          : status === 404 || status === 410 ? "해당 글을 찾을 수 없습니다. URL을 확인해주세요."
          : status === 429 ? "사이트가 요청을 제한하고 있습니다. 잠시 후 다시 시도해주세요."
          : "사이트에서 정상 응답을 받지 못했습니다. 잠시 후 다시 시도해주세요.";
        reject(failure(message)); return;
      }
      if (!/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(res.headers['content-type'] ?? '')) {
        res.destroy(); reject(failure("HTML 아티클이 아닌 주소입니다. 파일은 PDF·DOCX·TXT 가져오기를 이용해주세요.")); return;
      }
      if (Number(res.headers['content-length']) > MAX_HTML) { res.destroy(); reject(failure('페이지 크기가 제한을 초과했습니다.')); return; }
      const chunks: Buffer[] = []; let size = 0;
      res.on('data', (chunk: Buffer) => { size += chunk.length; if (size > MAX_HTML) { res.destroy(failure('페이지 크기가 제한을 초과했습니다.')); } else chunks.push(chunk); });
      res.on('error', reject);
      res.on('end', () => { try { resolve({html: decodeHtml(Buffer.concat(chunks), res.headers['content-type'] ?? '', res.headers['content-encoding'] ?? 'identity')}); } catch (error) { reject(error); } });
    });
    const timer = setTimeout(() => req.destroy(failure('URL 요청 시간이 초과됐습니다.')), Math.max(1, deadline-Date.now()));
    req.on('close', () => clearTimeout(timer)); req.on('error', reject); req.end();
  });
}
const tags = (node: Node) => 'tagName' in node ? node.tagName : '';
const attrs = (node: Node) => 'attrs' in node ? Object.fromEntries(node.attrs.map(a => [a.name,a.value])) : {};
const children = (node: Node): Node[] => 'childNodes' in node ? node.childNodes : [];
const excluded = new Set(['script','style','noscript','template','nav','footer','header','aside','form','button','iframe','svg','dialog','object','embed','input','select','textarea','canvas','video','audio','menu']);
const noise = /(?:^|[\s_-])(?:ads?|advert(?:isement|ising)?|related|recommendations?|share|social|comments?|cookie|breadcrumb|navigation|sidebar|newsletter|promotion|menu|hidden|sponsored)(?:$|[\s_-])/i;
const bodyHint = /(?:^|[\s_-])(?:article[-_ ]?(?:body|content|text)|post[-_ ]?(?:body|content)|entry[-_ ]?content|news[-_ ]?(?:body|content)|story[-_ ]?(?:body|content)|content[-_ ]?body|articleBody|articleContent|newsContent|postContent|entryContent)(?:$|[\s_-])/i;
const accessText = /(?:subscribe|sign in|log in)\s+to\s+(?:continue|read|unlock)|구독.{0,20}(?:계속 읽|전체 기사)|로그인.{0,12}(?:계속 읽|전체 기사)/i;
const accessMarker = /(?:^|[\s_-])(paywall|subscriber-only|subscription-wall|metered-content|login-wall|signin-wall)(?:$|[\s_-])/i;
const normalize = (value: string) => value.replace(/\s+/g,' ').trim();
const blockTags = new Set(['p','h1','h2','h3','h4','h5','h6','li','blockquote','div','section','article','main','ul','ol','dl','dt','dd','pre','figure','figcaption']);
const proseTags = new Set(['p','h2','h3','h4','h5','h6','li','blockquote','dt','dd','pre','figcaption']);
function concealed(node: Node) {
  const a = attrs(node);
  // Vector places menu preference flags on <html>, not on the work itself.
  const classes = tags(node) === 'html'
    ? (a.class ?? '').split(/\s+/).filter(c => !c.startsWith('vector-feature-')).join(' ')
    : a.class ?? '';
  return noise.test(`${a.id??''} ${classes}`) ||
    'hidden' in a || 'inert' in a || a['aria-hidden']?.toLowerCase()==='true' ||
    /^(?:navigation|banner|contentinfo|complementary|menu|dialog)$/i.test(a.role??'') ||
    /display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)/i.test(a.style??'');
}
function hidden(node: Node) { return excluded.has(tags(node)) || concealed(node); }
function content(node: Node): string {
  if (hidden(node)) return '';
  if ('value' in node && node.nodeName === '#text') return node.value.replace(/\s+/g, ' ');
  if (tags(node)==='br') return '\n';
  return children(node).map(content).join('');
}
function walk(node: Node, fn: (n: Node)=>void) {
  fn(node); for (const child of children(node)) walk(child,fn);
}
function visible(node: Node): boolean {
  return !hidden(node) && (!('parentNode' in node) || !node.parentNode || visible(node.parentNode));
}
// Article headers are body chrome, but can contain the actual article title.
function visibleHeading(node: Node): boolean {
  let current:Node|undefined=node;
  let insideHeader=false, insideArticle=false;
  while(current) {
    const tag=tags(current);
    if(concealed(current) || (excluded.has(tag) && tag!=='header')) return false;
    if(tag==='header') insideHeader=true;
    if(tag==='article'||tag==='main'||explicitRoot(current)) insideArticle=true;
    current='parentNode' in current ? current.parentNode??undefined : undefined;
  }
  return !insideHeader||insideArticle;
}
function checkDeadline(deadline: number) {
  if (Date.now() >= deadline) throw failure('URL 요청 시간이 초과됐습니다.');
}
function validateTree(root: Node, deadline: number) {
  // Bound subsequent recursive scans and candidate evaluation, including
  // malicious deep HTML. The HTTP byte limit applies independently.
  const stack: Array<{node: Node; depth: number}> = [{node:root,depth:0}];
  let count = 0;
  while (stack.length) {
    const {node,depth} = stack.pop()!;
    if (++count>20_000 || depth>100) throw failure('페이지 구조가 너무 복잡합니다.');
    if (count%256===0) checkDeadline(deadline);
    for (const child of children(node)) stack.push({node:child,depth:depth+1});
  }
}
function explicitRoot(n: Node) {
  const a=attrs(n);
  return a.itemprop==='articleBody' || bodyHint.test(`${a.id??''} ${a.class??''}`);
}
function paragraphTexts(raw: string) {
  return raw.split(/\n\s*\n/).map(normalize).filter(Boolean);
}
function collect(root: Node, trusted: boolean) {
  const paragraphs: string[] = [];
  let rootHeading = '';
  let linkChars = 0, pCount=0;
  function append(raw: string, allowShort: boolean) {
    for (const piece of paragraphTexts(raw)) {
      if (allowShort || piece.length>=30 || (trusted && /[.!?。！？…][”’"']?$/.test(piece))) paragraphs.push(piece);
    }
  }
  function visit(n: Node) {
    if (hidden(n)) return;
    const t=tags(n);
    if(t==='p' && normalize(content(n))) pCount++;
    if (t==='h1' && !rootHeading) { rootHeading=normalize(content(n)); return; }
    if (t==='a') { linkChars+=normalize(content(n)).length; return; }
    const nested=children(n).some(c=>blockTags.has(tags(c)) && !hidden(c));
    if (!nested && (proseTags.has(t) || t==='h1' || t==='div')) {
      append(content(n),proseTags.has(t) || t==='h1');
      walk(n, child=>{if (tags(child)==='a' && visible(child)) linkChars+=normalize(content(child)).length;});
      return;
    }
    // For nested blocks, emit visible inline runs and child block paragraphs
    // in their original order (e.g. quotes and nested lists).
    let inline='';
    for(const c of children(n)) {
      if (hidden(c)) continue;
      if (blockTags.has(tags(c))) {append(inline,proseTags.has(t));inline='';visit(c);}
      else {
        inline+=content(c);
        walk(c, child=>{if(tags(child)==='a' && visible(child)) linkChars+=normalize(content(child)).length;});
      }
    }
    append(inline,proseTags.has(t));
  }
  visit(root);
  const bodyLength=paragraphs.reduce((sum,p)=>sum+p.length,0);
  return {paragraphs,heading:rootHeading,bodyLength,linkChars,pCount,
    priority:explicitRoot(root)?2:tags(root)==='article'?1:0,
    score:bodyLength-linkChars*3};
}
function assertParagraphLimits(paragraphs: string[]) {
  const enc=new TextEncoder();
  if (!paragraphs.length || paragraphs.length>MAX_PARAGRAPHS || paragraphs.some(p=>enc.encode(p).length>MAX_PARAGRAPH_BYTES) || enc.encode(JSON.stringify(paragraphs)).length>MAX_TXT_BYTES) throw failure('본문이 없거나 글의 크기 제한을 초과했습니다.');
}

// Only a canonical, static subset of source markup goes into the upstream
// XML-like DOM parser. Attributes, resource URLs, inline handlers, CSS and
// script nodes are never carried over. Numeric ampersand escaping avoids
// accidentally decoding literal character-reference text twice.
const safeTags=new Set([...blockTags,'span','a','strong','em','b','i','u','s','small','sub','sup','code','br']);
function escapeText(value: string) {
  return value.replace(/&/g,'&#38;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function staticMarkup(node: Node): string {
  if (hidden(node)) return '';
  if ('value' in node && node.nodeName==='#text') return escapeText(node.value);
  const t=tags(node);
  if (t==='br') return '<br/>';
  const contents=children(node).map(staticMarkup).join('');
  return safeTags.has(t)?`<${t}>${contents}</${t}>`:contents;
}
function fallbackArticle(scopes: Node[], heading: string, title: string, deadline: number) {
  // A conservative gate: an isolated, contiguous prose scope with a title,
  // multiple substantial paragraphs and very little linked text. A list or
  // navigation shell is not readable merely because it contains many words.
  if (!heading && !title) return null;
  const eligible: Array<{node:Node;source:ReturnType<typeof collect>}>=[];
  for (const node of scopes.slice(0,40)) {
    checkDeadline(deadline);
    const direct=children(node).filter(c=>tags(c)==='p' && !hidden(c));
    const prose=direct.map(p=>normalize(content(p))).filter(p=>p.length>=25 && /[.!?。！？…]/u.test(p));
    const proseLength=prose.reduce((n,p)=>n+p.length,0);
    if (!(prose.length>=3 && proseLength>=90) && !(prose.length>=2 && proseLength>=250)) continue;
    const source=collect(node,true);
    if (source.bodyLength===0 || source.linkChars>source.bodyLength*0.2) continue;
    assertParagraphLimits(source.paragraphs);
    eligible.push({node,source});
  }
  // No confident unique scope: do not combine fragments or silently select
  // one of several equally plausible independent articles.
  if (eligible.length!==1) return null;
  const {node,source}=eligible[0];
  const sourceTitle=source.heading||heading||title;
  const markup=`<html><head><title>${escapeText(sourceTitle)}</title></head><body>${staticMarkup(node)}</body></html>`;
  const result=readabilityContent(markup,deadline);
  checkDeadline(deadline);
  if (!result) return null;
  const output=parse(result);
  validateTree(output,deadline);
  let body:Node|undefined;
  walk(output,n=>{if(tags(n)==='body') body??=n;});
  if(!body) return null;
  const candidate=collect(body,true);
  // Readability is a candidate selector, not a rewriting engine. Reject an
  // output that omits, duplicates, reorders, or changes source text blocks.
  if (candidate.paragraphs.length!==source.paragraphs.length ||
      candidate.paragraphs.some((p,i)=>p!==source.paragraphs[i])) return null;
  if (candidate.paragraphs.some(p=>accessText.test(p))) throw failure('유료벽 또는 로그인 제한이 있는 글은 가져올 수 없습니다.');
  assertParagraphLimits(candidate.paragraphs);
  return {title:sourceTitle.slice(0,150),paragraphs:candidate.paragraphs};
}
// Wikisource surrounds the work with export controls, author boxes and
// licence notices. Only read prose within the actual MediaWiki work area.
function wikisourceWork(doc: Node, deadline: number) {
  const roots: Node[] = [];
  let workTitle = '';
  walk(doc, n => {
    const a = attrs(n);
    if (a.id === 'ws-title' && visible(n)) workTitle ||= normalize(content(n));
    if (a.class?.split(/\s+/).includes('mw-parser-output') && visible(n)) roots.push(n);
  });
  if (roots.length !== 1) return null;
  const paragraphs: string[] = [];
  let linkChars = 0;
  function read(n: Node): string {
    if (hidden(n) || /(?:^|\s)(?:reference|mw-editsection|noprint|ws-noexport)(?:\s|$)/.test(attrs(n).class ?? '')) return '';
    if (n.nodeName === '#text' && 'value' in n) return n.value.replace(/\s+/g, ' ');
    if (tags(n) === 'br') return '\n';
    const text = children(n).map(read).join('');
    if (tags(n) === 'a') linkChars += text.length;
    return text;
  }
  function visit(root: Node) {
    for (const child of children(root)) {
      if (hidden(child)) continue;
      if (tags(child) === 'section') visit(child);
      if (tags(child) !== 'p') continue;
      checkDeadline(deadline);
      paragraphs.push(...read(child).split(/\n\s*\n/).map(normalize).filter(Boolean));
    }
  }
  visit(roots[0]);
  const length = paragraphs.reduce((sum, p) => sum + p.length, 0);
  if (length < 80 || linkChars > length / 2) return null;
  assertParagraphLimits(paragraphs);
  return {workTitle, paragraphs};
}

function readArticleDocument(html: string, deadline: number) {
  if (Buffer.byteLength(html,'utf8')>MAX_HTML) throw failure('페이지 크기가 제한을 초과했습니다.');
  checkDeadline(deadline);
  const doc=parse(html);
  validateTree(doc,deadline);
  let blocked=false;
  walk(doc,n=>{
    const t=tags(n),a=attrs(n);
    // Evaluate access restrictions on original HTML before removing anything.
    if ((t==='meta' && /isAccessibleForFree/i.test(a.itemprop??'') && a.content?.toLowerCase()==='false') ||
        accessMarker.test(`${a.id??''} ${a.class??''}`) ||
        (t==='script' && a.type==='application/ld+json' && /"isAccessibleForFree"\s*:\s*(?:false|"false")/i.test(children(n).map(c=>'value' in c?c.value:'').join('')))) blocked=true;
  });
  if (blocked || accessText.test(normalize(content(doc)))) throw failure('유료벽 또는 로그인 제한이 있는 글은 가져올 수 없습니다.');
  return doc;
}

export function extractArticle(html: string, deadline = Date.now()+12000, hostname = '') {
  const doc = readArticleDocument(html, deadline);
  let title='',heading='';
  const roots:Node[]=[],scopes:Node[]=[];
  walk(doc,n=>{
    const t=tags(n),a=attrs(n);
    if(t==='title') title||=normalize(content(n));
    if(t==='h1' && visibleHeading(n)) heading||=normalize(content(n));
    if(t==='article'||t==='main'||a.role==='main'||explicitRoot(n)) roots.push(n);
    if((t==='div'||t==='section'||t==='article'||t==='main') && visible(n)) scopes.push(n);
  });
  if (/(^|\.)wikisource\.org$/i.test(hostname)) {
    const work = wikisourceWork(doc, deadline);
    if (!work) throw failure('위키문헌의 본문을 구분하지 못했습니다. 본문을 직접 붙여넣어 주세요.');
    return { title: (work.workTitle || heading || title || '위키문헌').slice(0,150), paragraphs: work.paragraphs };
  }
  const candidates=roots.filter(visible).slice(0,40).map(root=>{
    checkDeadline(deadline);
    return collect(root,explicitRoot(root)||tags(root)==='article');
  }).filter(c=>c.bodyLength>0 && c.linkChars<=c.bodyLength*0.5);
  const chosen=candidates.sort((a,b)=>b.priority-a.priority||b.score-a.score)[0];
  // Retain a successful primary extraction. A generic main/app shell with
  // only list labels is not enough; try the guarded prose fallback instead.
  if(chosen && (chosen.priority>0 || chosen.pCount>0 || chosen.paragraphs.some(p=>p.length>=25 && /[.!?。！？…]/u.test(p)))) {
    if (chosen.paragraphs.some(p=>accessText.test(p))) throw failure('유료벽 또는 로그인 제한이 있는 글은 가져올 수 없습니다.');
    assertParagraphLimits(chosen.paragraphs);
    checkDeadline(deadline);
    return {title:(chosen.heading||heading||title||'공개 아티클').slice(0,150),paragraphs:chosen.paragraphs};
  }
  const fallback=fallbackArticle(scopes,heading,title,deadline);
  if(fallback) return fallback;
  throw noArticle();
}

function naverPostPath(url: URL) {
  if (url.hostname !== NAVER_BLOG && url.hostname !== NAVER_MOBILE_BLOG) return null;
  if (url.pathname === '/PostView.naver') {
    const blogs = url.searchParams.getAll('blogId');
    const posts = url.searchParams.getAll('logNo');
    if (blogs.length === 1 && posts.length === 1 && /^[\w-]+$/.test(blogs[0]) && /^[1-9]\d*$/.test(posts[0])) {
      return `/${blogs[0]}/${posts[0]}`;
    }
    return null;
  }
  const path = url.pathname.replace(/\/$/, '');
  return /^\/[\w-]+\/[1-9]\d*$/.test(path) ? path : null;
}

function hasClass(node: Node, name: string) {
  return attrs(node).class?.split(/\s+/).includes(name) ?? false;
}

function naverPostContent(doc: Node) {
  const titles: Node[] = [];
  const bodies: Node[] = [];
  walk(doc, node => {
    if (hasClass(node, 'se-title-text') && visible(node)) titles.push(node);
    if (hasClass(node, 'se-main-container') && visible(node)) bodies.push(node);
  });
  if (titles.length !== 1 || bodies.length !== 1) return null;

  const body = bodies[0];
  const viewer = 'parentNode' in body ? body.parentNode : null;
  if (!viewer || !hasClass(viewer, 'se-viewer')) return null;
  let titleOwner: Node | null = titles[0];
  while (titleOwner && !hasClass(titleOwner, 'se-viewer')) {
    titleOwner = 'parentNode' in titleOwner ? titleOwner.parentNode : null;
  }
  const title = normalize(content(titles[0]));
  return titleOwner === viewer && title ? {title, body} : null;
}

function naverFrameMatches(doc: Node, desktopUrl: URL, postPath: string) {
  const frames: Node[] = [];
  walk(doc, node => {
    const parent = 'parentNode' in node ? node.parentNode : null;
    if (tags(node) === 'iframe' && attrs(node).id === 'mainFrame' && !concealed(node) && parent && visible(parent)) frames.push(node);
  });
  if (frames.length !== 1) return false;

  // The frame identifies the post. Its URL is never used as a fetch target.
  const src = attrs(frames[0]).src;
  if (!src) return false;
  try {
    const frame = new URL(src, desktopUrl);
    return frame.origin === desktopUrl.origin && frame.pathname === '/PostView.naver' && naverPostPath(frame) === postPath;
  } catch {
    return false;
  }
}

function extractNaverMobileArticle(doc: Node, deadline: number) {
  const post = naverPostContent(doc);
  if (!post) throw noArticle();

  const paragraphs: string[] = [];
  // SmartEditor uses these paragraphs for prose, lists, quotes and tables.
  // File controls and link previews use separate markup inside the body.
  walk(post.body, node => {
    if (tags(node) === 'p' && hasClass(node, 'se-text-paragraph') && visible(node)) {
      paragraphs.push(...paragraphTexts(content(node)));
    }
  });
  if (!paragraphs.length) throw noArticle();
  if (paragraphs.some(p => accessText.test(p))) throw failure('유료벽 또는 로그인 제한이 있는 글은 가져올 수 없습니다.');
  assertParagraphLimits(paragraphs);
  checkDeadline(deadline);
  return {title:post.title.slice(0,150),paragraphs};
}
export async function importUrl(value: string) {
  let url = validateUrl(value);
  const deadline = Date.now()+12000;
  for (let hop=0; hop<4; hop++) {
    const postPath = naverPostPath(url);
    const result = await getPage(url,deadline);
    let target = result.redirect;
    if (!target) {
      const html = result.html ?? '';
      if (!postPath) return {...extractArticle(html,deadline,url.hostname),sourceUrl:url.href};

      const doc = readArticleDocument(html,deadline);
      if (url.hostname === NAVER_MOBILE_BLOG) return {...extractNaverMobileArticle(doc,deadline),sourceUrl:url.href};

      // Check the original desktop response first, including access markers.
      if (!naverFrameMatches(doc,url,postPath) && !(url.pathname === '/PostView.naver' && naverPostContent(doc))) throw noArticle();
      target = `https://${NAVER_MOBILE_BLOG}${postPath}`;
    }

    if (hop === 3) throw failure('리다이렉트 제한을 초과했습니다.');
    const next = validateUrl(new URL(target,url).href);
    if (url.protocol === 'https:' && next.protocol === 'http:') throw failure('안전하지 않은 리다이렉트입니다.');
    if (postPath && naverPostPath(next) !== postPath) throw noArticle();
    checkDeadline(deadline);
    url = next;
  }
  throw failure('URL을 가져오지 못했습니다.');
}
