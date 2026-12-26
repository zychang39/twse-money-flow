/** Vincent 選股兩個頁面共用：讀指標、使用者手填資料的讀寫、條件列與自問清單。 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { IconChevronDown } from '../../components/Icons';
import { Card, List, Row, Tag } from '../../components/ui';
import { loadVincentScreen } from '../../data/api';
import { getThesis, saveThesis, type Thesis } from '../../db/db';
import { useAsync } from '../../hooks';
import { emptyThesis, normThesis } from '../../lib/thesis';
import { type Answer, ANSWER_TEXT, CHECKLISTS, type VincentCase, answersOf, caseEmpty, checklistSummary, normCase, setAnswer, setNote } from '../../lib/vincent/case';
import { type CheckResult, RESULT_TEXT, checkDetail, decodeRows, reasonsOf } from '../../lib/vincent/screen';
import type { VRow, VScreenFile } from '../../lib/vincent/types';
import { completeness } from '../../lib/thesis';

export const RULE_NOTE = '依規則產生，只排研究順序';

export interface ScreenData { file: VScreenFile; rows: VRow[]; byCode: Map<string, VRow> }
/** on＝false：不下載 */
export function useScreen(on = true) {
  return useAsync(async (): Promise<ScreenData | null> => {
    const file = on ? await loadVincentScreen() : null;
    if (!file) return null;
    const rows = decodeRows(file);
    return { file, rows, byCode: new Map(rows.map((r) => [r.code, r])) };
  }, [on]);
}

// ---------------------------------------------------------------- 手填資料（研究筆記 + vincent 欄位）

const SAVE_MS = 600;
/** 一檔的研究筆記：讀取＋停止輸入 0.6 秒後存檔；沒有任何內容時不建立紀錄。 */
export function useCaseNote(code: string, name: string) {
  const [t, setT] = useState<Thesis | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const state = useRef<{ cur: Thesis | null; exists: boolean; dirty: boolean; timer: number }>({ cur: null, exists: false, dirty: false, timer: 0 });
  useEffect(() => {
    let alive = true;
    state.current = { cur: null, exists: false, dirty: false, timer: 0 };
    setT(null);
    setSavedAt(null);
    getThesis(code).then((found) => {
      if (!alive) return;
      const init = found ? normThesis(found) : emptyThesis(code, name);
      state.current.cur = init;
      state.current.exists = !!found;
      setT(init);
    }).catch(() => { if (alive) { state.current.cur = emptyThesis(code, name); setT(state.current.cur); } });
    return () => { alive = false; };
  }, [code]);

  async function flush() {
    const s = state.current;
    clearTimeout(s.timer);
    if (!s.dirty || !s.cur) return;
    if (!s.exists && completeness(s.cur).empty && caseEmpty(normCase(s.cur.vincent))) return;
    s.dirty = false;
    const saved = await saveThesis(s.cur);
    s.exists = true;
    if (s.cur) s.cur = { ...s.cur, createdAt: saved.createdAt, updatedAt: saved.updatedAt };
    setSavedAt(saved.updatedAt);
  }
  function update(patch: Partial<Thesis>) {
    const s = state.current;
    if (!s.cur) return;
    s.cur = { ...s.cur, ...patch };
    s.dirty = true;
    setT(s.cur);
    clearTimeout(s.timer);
    s.timer = window.setTimeout(() => { void flush(); }, SAVE_MS);
  }
  const vc = normCase(t?.vincent);
  const setCase = (next: VincentCase) => update({ vincent: next });
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') void flush(); };
    document.addEventListener('visibilitychange', onHide);
    return () => { document.removeEventListener('visibilitychange', onHide); void flush(); };
  }, [code]);
  useEffect(() => { if (state.current.cur && name && state.current.cur.name === code && name !== code) update({ name }); }, [name, t?.code]);
  return { t, vc, update, setCase, savedAt };
}
export type CaseNote = ReturnType<typeof useCaseNote>;

// ---------------------------------------------------------------- 條件列


/** 條件清單：名稱＋現值與門檻；點開看說明與沒有數字的原因。通過／沒過不是風險提示，不用琥珀色。 */
export function CheckRows({ results, testid }: { results: CheckResult[]; testid?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <List tags testid={testid}>
      {results.map((r) => {
        const reasons = reasonsOf(r);
        const on = open === r.check.id;
        return (
          <div key={r.check.id} class="vc-item">
            <Row label={r.check.name} sub={r.result === 'missing' || r.result === 'na' ? reasons.join('；') : checkDetail(r)} subWide noChev expanded={on}
              onClick={() => setOpen(on ? null : r.check.id)} testid={`vc-check-${r.check.id}`}
              tag={<Tag tone={r.result === 'pass' ? 'strong' : 'neutral'}>{RESULT_TEXT[r.result]}</Tag>} />
            {on ? (
              <div class="vc-note ui-foot ui-muted">
                {r.check.note ? <p>{r.check.note}</p> : null}
                {r.result === 'missing' || r.result === 'na' ? null : <p>{checkDetail(r)}</p>}
              </div>
            ) : null}
          </div>
        );
      })}
    </List>
  );
}

// ---------------------------------------------------------------- 自問清單

export function ChecklistCard({ id, note }: { id: string; note: CaseNote }) {
  const def = CHECKLISTS[id];
  const [open, setOpen] = useState(false);
  const cur = answersOf(note.vc, id);
  return (
    <Card class="vc-checklist" testid={`vc-list-${id}`}>
      <Row label={def.name} sub={checklistSummary(note.vc, id)} subWide noChev expanded={open} onClick={() => setOpen(!open)}
        tag={<span class="ui-row-toggle" aria-hidden="true"><IconChevronDown /></span>} testid={`vc-list-${id}-head`} />
      {open ? (
        <div class="vc-qs">
          <p class="ui-foot ui-muted">{def.note}</p>
          {def.questions.map((q, i) => (
            <div key={q} class="vc-q">
              <p id={`vc-${id}-${i}`}>{q}</p>
              <div class="chips vc-answers" role="group" aria-labelledby={`vc-${id}-${i}`}>
                {(Object.keys(ANSWER_TEXT) as Exclude<Answer, ''>[]).map((v) => (
                  <button key={v} type="button" class="chip" aria-pressed={cur.a[i] === v} onClick={() => note.setCase(setAnswer(note.vc, id, i, v))}>{ANSWER_TEXT[v]}</button>
                ))}
              </div>
            </div>
          ))}
          <div class="field">
            <label for={`vc-${id}-note`}>依據與備註</label>
            <textarea id={`vc-${id}-note`} class="input" rows={2} value={cur.note} onInput={(e) => note.setCase(setNote(note.vc, id, (e.target as HTMLTextAreaElement).value))} />
          </div>
        </div>
      ) : null}
    </Card>
  );
}
