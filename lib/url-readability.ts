import Readability from "../vendor/mozilla-readability/Readability.cjs";
import JSDOMParser from "../vendor/mozilla-readability/JSDOMParser.cjs";

// The Mozilla parser accepts only well-formed markup. Callers pass an
// allowlisted, XML-compatible serialization of one visible source scope.
// No fetch, scripts, browser resources, or JSON-LD are enabled here.
export function readabilityContent(markup: string, deadline: number): string | null {
  if (Date.now() >= deadline || Buffer.byteLength(markup, "utf8") > 200_000) return null;
  try {
    const document = new JSDOMParser().parse(markup, "https://example.invalid/");
    const result = new Readability(document, {
      charThreshold: 80,
      maxElemsToParse: 3000,
      disableJSONLD: true,
    }).parse();
    if (Date.now() >= deadline || !result?.content || Buffer.byteLength(result.content, "utf8") > 200_000) return null;
    return result.content;
  } catch {
    // An unsupported DOM or insufficient candidate must fail closed.
    return null;
  }
}
