// Bengali block, danda/double danda, and the joiners that control conjunct forms.
const BANGLA = /[\u0980-\u09ff]/;
const RUNS = /(?:[\u0980-\u09ff\u0964\u0965\u200c\u200d]+)|(?:[^\u0980-\u09ff\u0964\u0965\u200c\u200d]+)/g;
const CONSONANT = '[\\u0995-\\u09b9\\u09ce\\u09dc\\u09dd\\u09df\\u09f0\\u09f1]\\u09bc?';
const CLUSTER = `${CONSONANT}(?:\\u09cd[\\u200c\\u200d]?${CONSONANT})*`;
const STARTS_WITH_CLUSTER = new RegExp(`^${CLUSTER}`);
const ENDS_WITH_CLUSTER = new RegExp(`${CLUSTER}[\\u0981-\\u0983\\u09be-\\u09cc\\u09d7]*$`);
const PRE_BASE_VOWEL = /^[\u09bf\u09c7\u09c8]$/;
const REPH = '\u09b0\u09cd';

export function hasBangla(text: string | undefined): boolean {
  return Boolean(text && BANGLA.test(text));
}

export interface ScriptRun {
  text: string;
  bangla: boolean;
}

/** Split text so that each run can be drawn with one font. */
export function splitScriptRuns(text: string): ScriptRun[] {
  return (text.match(RUNS) ?? []).map(run => ({
    text: run,
    bangla: /^[\u0980-\u09ff\u0964\u0965\u200c\u200d]/.test(run),
  }));
}

/** Composed/decomposed letters and optional joiners should not affect search. */
export function searchKey(text: string): string {
  return text.normalize('NFC').replace(/[\u200b-\u200d]/g, '').toLowerCase();
}

/**
 * PDFs store glyphs in the order they are painted. Bangla paints some vowel signs
 * before their consonant and the reph after it, so restore the order people type.
 */
export function glyphsToLogicalText(glyphs: Array<{ text: string; logical: boolean }>): string {
  let out = '';
  let pending = '';
  for (const { text, logical } of glyphs) {
    if (!logical && PRE_BASE_VOWEL.test(text)) {
      out += pending;
      pending = text;
      continue;
    }
    if (!logical && text === REPH) {
      const base = out.match(ENDS_WITH_CLUSTER)?.[0];
      if (base) {
        out = out.slice(0, -base.length) + REPH + base;
        continue;
      }
    }
    const base = pending && text.match(STARTS_WITH_CLUSTER)?.[0];
    if (base) {
      out += base + pending + text.slice(base.length);
    } else {
      out += pending + text;
    }
    pending = '';
  }
  return (out + pending).normalize('NFC');
}
