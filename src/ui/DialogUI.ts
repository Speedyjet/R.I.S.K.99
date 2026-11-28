import type { DialogLine, DialogView } from '../story/DialogRunner';

/** Имена говорящих для тегов #speaker:<id> в rivals.ink. */
const SPEAKERS: Record<string, string> = {
  dana: 'Дана «Сварка» Корвин',
  narrator: '',
};

/**
 * Окно диалога поверх экрана.
 * Дальше: клик, Enter, Space. Выбор: клик или цифры 1–9.
 */
export class DialogUI implements DialogView {
  private readonly root: HTMLDivElement;
  private readonly speakerEl: HTMLDivElement;
  private readonly textEl: HTMLDivElement;
  private readonly choicesEl: HTMLDivElement;
  private readonly hintEl: HTMLDivElement;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'dialog-root';
    this.root.innerHTML = `
      <div class="dialog-box">
        <div class="dialog-speaker"></div>
        <div class="dialog-text"></div>
        <div class="dialog-choices"></div>
        <div class="dialog-hint"></div>
      </div>`;
    this.speakerEl = this.root.querySelector('.dialog-speaker')!;
    this.textEl = this.root.querySelector('.dialog-text')!;
    this.choicesEl = this.root.querySelector('.dialog-choices')!;
    this.hintEl = this.root.querySelector('.dialog-hint')!;
    parent.appendChild(this.root);
    this.root.style.display = 'none';
  }

  open(): void {
    this.root.style.display = 'flex';
  }

  close(): void {
    this.root.style.display = 'none';
    this.setKeyHandler(null);
  }

  showLine(line: DialogLine, wait: boolean): Promise<void> {
    const name = SPEAKERS[line.speaker] ?? line.speaker;
    this.speakerEl.textContent = name;
    this.textEl.textContent = line.text;
    this.textEl.classList.toggle('narration', line.speaker === 'narrator');
    this.choicesEl.innerHTML = '';
    this.hintEl.textContent = 'Enter / клик — дальше';
    if (!wait) return Promise.resolve();
    return new Promise((resolve) => {
      const done = (): void => {
        this.root.removeEventListener('click', onClick);
        this.setKeyHandler(null);
        resolve();
      };
      const onClick = (): void => done();
      // Отложенная подписка, чтобы клик, закрывший прошлую реплику, не пролистал эту.
      setTimeout(() => this.root.addEventListener('click', onClick), 0);
      this.setKeyHandler((e) => {
        if (e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter') {
          e.preventDefault();
          done();
        }
      });
    });
  }

  choose(options: string[]): Promise<number> {
    this.choicesEl.innerHTML = '';
    this.hintEl.textContent = 'Выбери ответ: клик или клавиши 1–' + options.length;
    return new Promise((resolve) => {
      const pick = (i: number): void => {
        this.setKeyHandler(null);
        this.choicesEl.innerHTML = '';
        resolve(i);
      };
      options.forEach((text, i) => {
        const b = document.createElement('button');
        b.className = 'dialog-choice';
        b.textContent = `${i + 1}. ${text}`;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          pick(i);
        });
        this.choicesEl.appendChild(b);
      });
      this.setKeyHandler((e) => {
        const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
        if (m && Number(m[1]) <= options.length) {
          e.preventDefault();
          pick(Number(m[1]) - 1);
        }
      });
    });
  }

  private setKeyHandler(h: ((e: KeyboardEvent) => void) | null): void {
    if (this.keyHandler) window.removeEventListener('keydown', this.keyHandler);
    this.keyHandler = h;
    if (h) window.addEventListener('keydown', h);
  }
}
