/**
 * Vincent 選股的使用者手填資料：存在既有的研究筆記（IndexedDB theses，一檔一份）的 vincent 欄位，跟著備份匯出／匯入。
 * 一句話主張、市場可能看錯什麼、催化劑（驗證事件）、認錯條件（推翻條件）與護城河自問直接用研究筆記原有欄位。
 * 這裡的每一欄都只由使用者填寫：系統只給表單與完整性檢查，不代寫、不評分。
 */
import type { ThesisBreaker } from '../../db/db';

export type Answer = '' | 'yes' | 'no' | 'unsure';
export const ANSWER_TEXT: Record<Exclude<Answer, ''>, string> = { yes: '是', no: '否', unsure: '不確定' };
export interface ChecklistAnswers { a: Answer[]; note: string }

export const EDGES = [
  ['info', '資訊差', '我知道別人還沒看到的事實（公開可查，但很少人去查）'],
  ['understanding', '理解差', '大家看到同一件事，我對它怎麼影響現金流的理解不同'],
  ['time', '時間差', '市場看下一季，我看三到五年'],
  ['framework', '框架差', '市場把它歸在舊的類型，我認為生意的本質已經改變'],
] as const;
export type EdgeId = (typeof EDGES)[number][0];

export interface KeyVar {
  name: string;
  /** 目前價格隱含的假設 */
  market: string;
  /** 我的假設 */
  mine: string;
  /** 到什麼程度判斷才改變 */
  trigger: string;
  /** 看哪一個資料驗證 */
  data: string;
  /** 看到什麼就修正 */
  revise: string;
  /** 因果鏈：營運 → 損益 → 投入資本 */
  chain: string;
  /** 可以自動比對的數字（選股欄位；條件成立＝已觸發） */
  auto?: ThesisBreaker;
}
export interface Scenario { name: string; prob: number | null; ret: number | null; note: string }

export interface VincentCase {
  /** 列入追蹤清單 */
  follow: boolean;
  /** 目前價格隱含什麼假設（用自己的話） */
  market: string;
  edge: EdgeId | '';
  /** 定價路徑：如果我對了，哪個財務或估值假設會被改掉 */
  pricing: string;
  vars: KeyVar[];
  scenarios: Scenario[];
  answers: Record<string, ChecklistAnswers>;
}

export const MAX_VARS = 5;
export const MAX_SCENARIOS = 5;

export interface Checklist { id: string; name: string; note: string; questions: string[] }
export const CHECKLISTS: Record<string, Checklist> = {
  optionality: {
    id: 'optionality', name: '新事業算不算選擇權', note: '有新事業或新市場的故事時，先問這五件事。任何一題答「否」，就先不要把它算進價值。',
    questions: ['沒有新事業，本業的現金流撐得住公司嗎？', '新市場用得到公司既有的客戶、通路或技術嗎（不是單純多角化）？', '可以用小金額、短時間先驗證嗎？', '驗證失敗時停得下來、損失有上限嗎？', '公司過去做成過類似的事嗎？'],
  },
  disruption: {
    id: 'disruption', name: '會不會碰到斷裂點', note: '監管、技術、通路、平台規則改變時，生意可能整個換一套。答不出來的題目，就是要去查的地方。',
    questions: ['有沒有一條正在改變、且直接影響這門生意的規則（監管、技術、通路、平台）？', '客戶、供應商或競爭者已經開始改變做法了嗎？', '我說得出改變會出現在財報的哪一行嗎？', '改變之後，價值大致還是留在這家公司手上嗎？', '營收有沒有過度依賴單一平台或單一大客戶？'],
  },
  agency: {
    id: 'agency', name: '管理層和股東是不是同一邊', note: '公開資料看得到的部分上面已經列出數字；其餘要翻年報的關係人交易、背書保證與股權結構。',
    questions: ['看得出實際控制人是誰，投票權和持股比例大致一致嗎？', '沒有大額的關係人交易、資金貸與或背書保證嗎？', '獲利有變成現金（應收、存貨、其他應收沒有異常增加）嗎？', '控制人沒有大量減持、高比例質押或經營競業的私人事業嗎？', '沒有表外承諾或重大的隱藏負債嗎？', '董事會、會計師或其他大股東有能力制衡嗎？'],
  },
  gap: {
    id: 'gap', name: '這個差異值不值得研究', note: '和市場想的不一樣還不夠，要同時符合三件事。',
    questions: ['如果我對了，會實際改變公司的獲利或現金流嗎？', '市場的價格還沒有反映這件事嗎？', '在合理的時間內，有公開資料可以驗證嗎？'],
  },
  decision: {
    id: 'decision', name: '決策品質檢核', note: '結果好壞有運氣成分；事後回來檢查的是當時的過程。',
    questions: ['原始假設合理、寫得下來嗎？', '當時拿得到的資訊都用上了嗎？', '機率估得會不會太有把握？', '部位大小承受得起最差情境嗎？', '和手上其他持股是不是押在同一件事上？', '出現新證據時有跟著修正嗎？'],
  },
};

export const emptyCase = (): VincentCase => ({ follow: false, market: '', edge: '', pricing: '', vars: [], scenarios: [], answers: {} });

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 舊資料或匯入的資料缺欄位時補齊 */
export function normCase(raw: unknown): VincentCase {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Partial<VincentCase>;
  return {
    follow: !!c.follow,
    market: str(c.market),
    edge: EDGES.some(([id]) => id === c.edge) ? (c.edge as EdgeId) : '',
    pricing: str(c.pricing),
    vars: Array.isArray(c.vars) ? c.vars.slice(0, MAX_VARS).map((v) => ({
      name: str(v?.name), market: str(v?.market), mine: str(v?.mine), trigger: str(v?.trigger), data: str(v?.data), revise: str(v?.revise), chain: str(v?.chain),
      ...(v?.auto ? { auto: v.auto } : {}),
    })) : [],
    scenarios: Array.isArray(c.scenarios) ? c.scenarios.slice(0, MAX_SCENARIOS).map((s) => ({ name: str(s?.name), prob: numOrNull(s?.prob), ret: numOrNull(s?.ret), note: str(s?.note) })) : [],
    answers: c.answers && typeof c.answers === 'object' ? c.answers : {},
  };
}

export const emptyVar = (): KeyVar => ({ name: '', market: '', mine: '', trigger: '', data: '', revise: '', chain: '' });

export function answersOf(c: VincentCase, id: string): ChecklistAnswers {
  const n = CHECKLISTS[id]?.questions.length ?? 0;
  const got = c.answers[id];
  return { a: Array.from({ length: n }, (_, i) => got?.a?.[i] ?? ''), note: got?.note ?? '' };
}
export function setAnswer(c: VincentCase, id: string, i: number, value: Answer): VincentCase {
  const cur = answersOf(c, id);
  return { ...c, answers: { ...c.answers, [id]: { ...cur, a: cur.a.map((x, j) => (j === i ? (x === value ? '' : value) : x)) } } };
}
export function setNote(c: VincentCase, id: string, note: string): VincentCase {
  return { ...c, answers: { ...c.answers, [id]: { ...answersOf(c, id), note } } };
}
/** 「已答 3／5・否 1」 */
export function checklistSummary(c: VincentCase, id: string): string {
  const { a } = answersOf(c, id);
  const done = a.filter(Boolean).length;
  if (!done) return `${a.length} 題・還沒有回答`;
  const no = a.filter((x) => x === 'no').length, unsure = a.filter((x) => x === 'unsure').length;
  return [`已答 ${done}／${a.length}`, no ? `否 ${no}` : '', unsure ? `不確定 ${unsure}` : ''].filter(Boolean).join('・');
}

export function caseEmpty(c: VincentCase): boolean {
  return !c.follow && !c.market.trim() && !c.edge && !c.pricing.trim() && !c.vars.length && !c.scenarios.length
    && !Object.values(c.answers).some((x) => x.note?.trim() || x.a?.some(Boolean));
}
