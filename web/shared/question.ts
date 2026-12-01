// Does the Ctrl K text read like a question or a description (worth an AI answer), or like search words?
// Only decides where "AI에게 묻기" sits; nothing is sent until the user picks it.
const ENDING = /(\?|？|까|나요|니|냐|지|죠|요|야|래|더라|었나|았나|뭐|뭐야|어디|언제|누구|왜|어떻게|얼마|몇|방법|이유|차이)$/;
const ASKING = /^(뭐|무엇|왜|어떻게|언제|어디|누가|누구|얼마|몇|어느|어떤|what|why|how|when|where|who|which)(\s|$)/i;

export function looksLikeQuestion(text: string): boolean {
  const t = text.normalize("NFC").trim().replace(/[.!~…]+$/, "");
  if (!t) return false;
  if (/[?？]$/.test(t) || ASKING.test(t)) return true;
  const words = t.split(/\s+/);
  if (words.length >= 4) return true;
  return words.length >= 2 && ENDING.test(t);
}
