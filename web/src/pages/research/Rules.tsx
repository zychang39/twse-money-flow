/**
 * 研究流程 › 規則與門檻（2026-12）：規格裡的「實作預設門檻」都可以調，調整要寫理由並留紀錄（時間、改前改後、理由）。
 * 方法論的總則：規則先定、看到結果不回頭改。診斷卡上會顯示它用的是第幾版規則。
 */
import { useState } from 'preact/hooks';
import { Sheet } from '../../components/Sheet';
import { Button, List, Row } from '../../components/ui';
import { updateResearch } from '../../db/research';
import { fmtNum, md } from '../../lib/format';
import { RULE_ITEMS, type ResearchState, type RuleItem, changeRule, ruleValue } from '../../lib/research/state';

export function RulesRow({ research }: { research: ResearchState }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<RuleItem | null>(null);
  const [value, setValue] = useState('');
  const [why, setWhy] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const start = (it: RuleItem) => { setEdit(it); setValue(String(ruleValue(research.rules, it))); setWhy(''); setErr(null); };
  const save = async () => {
    if (!edit) return;
    const e = await updateResearch((s) => changeRule(s, edit, Number(value), why, new Date().toISOString()));
    setErr(e);
    if (!e) setEdit(null);
  };
  const label = (key: string) => RULE_ITEMS.find((x) => x.key === key)?.label ?? key;
  return (
    <>
      <List chev>
        <Row label="規則與門檻" sub={`第 ${research.ruleLog.length + 1} 版・改動要寫理由並留紀錄`} onClick={() => setOpen(true)} testid="rules-open" />
      </List>
      <Sheet open={open} onClose={() => { setOpen(false); setEdit(null); }} title="規則與門檻" detent="full"
        back={edit ? { label: '規則與門檻', onBack: () => setEdit(null) } : undefined}>
        {edit ? (
          <div data-testid="rule-edit">
            <p class="ds-line">{edit.label}（用在 {edit.where}）。規則先定、看到結果不回頭改；要改就留下紀錄。</p>
            <label class="field"><span>新的數字（{edit.unit === '點' ? '百分點' : edit.unit}）</span>
              <input class="input" type="number" inputMode="decimal" value={value} onInput={(e) => setValue((e.target as HTMLInputElement).value)} data-testid="rule-value" data-autofocus />
            </label>
            <label class="field"><span>理由（必填）</span>
              <input class="input" type="text" value={why} onInput={(e) => setWhy((e.target as HTMLInputElement).value)} data-testid="rule-why" />
            </label>
            {err ? <p class="ds-line" data-testid="rule-err">{err}</p> : null}
            <Button variant="fill" block onClick={() => void save()} testid="rule-save">改這個數字並留紀錄</Button>
          </div>
        ) : (
          <div data-testid="rules-sheet">
            <p class="ds-line">這些是實作預設的門檻，不是方法論規定的數字。目前第 {research.ruleLog.length + 1} 版。</p>
            <List chev testid="rule-rows">
              {RULE_ITEMS.map((it) => (
                <Row key={it.key} label={it.label} sub={it.where} value={`${fmtNum(ruleValue(research.rules, it), it.unit === '分' ? 1 : 0)} ${it.unit === '點' ? '個百分點' : it.unit}`} onClick={() => start(it)} testid={`rule-${it.key}`} />
              ))}
            </List>
            {research.ruleLog.length ? (
              <>
                <p class="wind-pile-h ui-foot"><strong>改動紀錄</strong></p>
                <List testid="rule-log">
                  {[...research.ruleLog].reverse().map((x) => {
                    const it = RULE_ITEMS.find((r) => r.key === x.key);
                    const show = (v: number) => (it && it.unit !== '分' ? fmtNum(v * 100, 1) : fmtNum(v, 1));
                    return <Row key={x.at} label={label(x.key)} subWide sub={`${md(x.at.slice(0, 10))}・${show(x.from)} → ${show(x.to)}・${x.why}`} />;
                  })}
                </List>
              </>
            ) : <p class="ds-line">還沒有改過。</p>}
          </div>
        )}
      </Sheet>
    </>
  );
}
