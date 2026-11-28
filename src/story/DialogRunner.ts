import { Story } from 'inkjs';
// JSON-компиляция rivals.ink (npm run ink). ?raw — строкой: компилятор пишет BOM,
// который JSON-плагин Vite и сам Story не переваривают.
import rivalsInkJson from './rivals.ink.json?raw';
import { logger } from '../debug/Logger';

export type InkValue = string | number | boolean;
export type InkVars = Record<string, InkValue>;

export interface DialogLine {
  text: string;
  /** Из тега #speaker:<id>; без тега — 'narrator'. */
  speaker: string;
}

/** Отображение диалога (реализует DialogUI). */
export interface DialogView {
  open(): void;
  /** Показать реплику; wait=true — дождаться «дальше», false — сразу (за ней идут варианты ответа). */
  showLine(line: DialogLine, wait: boolean): Promise<void>;
  /** Показать варианты и вернуть индекс выбранного. */
  choose(options: string[]): Promise<number>;
  close(): void;
}

export interface DialogOptions {
  /** knot в rivals.ink */
  knot: string;
  /** Значения, копируемые из CareerState в переменные Ink перед запуском. */
  inputs: InkVars;
  /** Имена переменных, которые нужно вернуть после диалога. */
  outputs: string[];
  /** Внешние функции Ink (EXTERNAL), реализованные в TS. */
  externals?: Record<string, (...args: InkValue[]) => InkValue>;
}

const STORY_JSON = rivalsInkJson.replace(/^﻿/, '');

function parseSpeaker(tags: string[] | null): string {
  for (const t of tags ?? []) {
    const m = /^\s*speaker\s*:\s*(\S+)/.exec(t);
    if (m) return m[1];
  }
  return 'narrator';
}

/**
 * Проигрывает один knot Ink. Для каждого запуска создаётся свежий Story:
 * переменные заполняются из CareerState, поэтому состояние истории не нужно хранить отдельно.
 */
export async function runDialog(view: DialogView, opts: DialogOptions): Promise<InkVars> {
  const story = new Story(STORY_JSON);
  story.allowExternalFunctionFallbacks = true;
  for (const [name, fn] of Object.entries(opts.externals ?? {})) {
    story.BindExternalFunction(name, (...args: InkValue[]) => fn(...args), true);
  }
  for (const [name, value] of Object.entries(opts.inputs)) {
    story.variablesState.$(name, value);
  }
  story.ChoosePathString(opts.knot);

  view.open();
  try {
    for (;;) {
      // Реплику показываем, когда известно, что идёт за ней: последняя перед выбором не ждёт «дальше».
      let pending: DialogLine | null = null;
      while (story.canContinue) {
        const text = (story.Continue() ?? '').trim();
        if (!text) continue;
        if (pending) await view.showLine(pending, true);
        pending = { text, speaker: parseSpeaker(story.currentTags) };
      }
      const choices = story.currentChoices;
      if (pending) await view.showLine(pending, choices.length === 0);
      if (choices.length === 0) break;
      const idx = await view.choose(choices.map((c) => c.text));
      logger.event('dialog.choice', { knot: opts.knot, index: idx, text: choices[idx]?.text });
      story.ChooseChoiceIndex(idx);
    }
  } finally {
    view.close();
  }

  const out: InkVars = {};
  for (const name of opts.outputs) {
    const v = story.variablesState.$(name);
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[name] = v;
  }
  logger.event('dialog.end', { knot: opts.knot, inputs: opts.inputs, outputs: out });
  return out;
}
